import test, { before, after } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { chromium } from "playwright"
import { createLayoutView, deriveLayoutObligations, evaluateLayoutCandidate } from "../src/layout-internal/layout-semantics.js"
import { lowerLayoutArtifact } from "../src/layout-internal/layout-lowering.js"
import { auditLayoutArtifact } from "../src/layout-internal/layout-artifact-audit.js"
import { verifyLayoutProjection } from "../src/layout-internal/layout-verification.js"

const base = new URL("../src/layout-internal/", import.meta.url)
const frozenNames = ["layout-semantics.js", "layout-measurements.js", "layout-lowering.js", "layout-artifact-audit.js", "layout-capabilities.js", "layout-verification.js"]
const digest = value => createHash("sha256").update(value).digest("hex")
const frozenHashes = frozenNames.map(name => digest(readFileSync(new URL(name, base))))
const explicit = value => ({ state: "explicit", value })
const fixed = valueLu => ({ kind: "fixed", valueLu })
const fraction = extra => ({ kind: "fraction", weight: 1, ...extra })
const typography = { id: "mono", fontFamily: "monospace", fontSizeLu: 16, lineHeightLu: 20, fontWeight: 400, letterSpacingLu: 0, whiteSpace: "normal", overflowWrap: "anywhere" }
const environment = { id: "chromium-test", target: "web", adapterVersion: "web-layout-probe-v1", targetUnit: "css-px", pixelsPerLu: 1, scaleSource: "css-px-identity", dpr: 1, viewportLu: { inline: 400, block: 300 }, typographyProfile: { id: "mono", digest: "sha256:mono-system", locale: "en-US", textScaleDigest: "sha256:identity" } }
let browser
let modules
let profile
before(async () => { browser = await chromium.launch({ headless: true }) })
after(async () => {
  await browser?.close()
  assert.deepEqual(frozenNames.map(name => digest(readFileSync(new URL(name, base)))), frozenHashes, "Frozen layout modules must remain unchanged")
})
async function api() {
  for (const name of ["web-measurement-adapter.js", "web-geometry-adapter.js", "web-layout-oracle.js"]) {
    assert.ok(existsSync(new URL(name, base)), `Task 6 adapter is not implemented: ${name}`)
  }
  modules ??= Object.assign({}, ...await Promise.all(["web-measurement-adapter.js", "web-geometry-adapter.js", "web-layout-oracle.js"].map(name => import(new URL(name, base)))))
  return modules
}
function leaf(nodeId, inline = fixed(20), block = fixed(20), text) {
  return { nodeId, parentId: "root", primitive: explicit({ kind: "Leaf" }), children: [], size: { inline: explicit(inline), block: explicit(block) }, ...(text === undefined ? {} : { content: explicit({ kind: "text", text, typography }) }) }
}
function candidate(children = [leaf("a"), leaf("b")], options = {}) {
  const root = { nodeId: "root", parentId: null, primitive: explicit(options.primitive ?? { kind: "Linear", axis: "inline", alignment: "start" }), children: children.map(n => n.nodeId), size: { inline: explicit(options.inline ?? fixed(100)), block: explicit(options.block ?? fixed(40)) }, padding: explicit({ inline: 0, block: 0 }), gap: explicit(options.gap ?? 0), overflow: { inline: explicit(options.overflowInline ?? "visible"), block: explicit(options.overflowBlock ?? "visible") } }
  if (root.primitive.value.kind === "Overlay") { delete root.gap; delete root.padding }
  return { candidateId: "case", nodes: [root, ...children], constraints: options.constraints ?? [], ...(options.responsive ? { responsive: options.responsive } : {}) }
}
function view(c, env = environment) { return createLayoutView({ environments: [env], candidates: [c] }) }
function capabilityInput(c, degraded = false) {
  const obligations = [...new Set(deriveLayoutObligations(view(c), c.candidateId, environment).map(o => o.kind))]
  const entry = { target: "web", adapterVersion: "restricted-v1", primitive: c.nodes[0].primitive.value.kind, parameterSet: [], environmentCondition: "test", status: degraded ? "degraded" : "supported", loweringRule: degraded ? "restricted-layout-no-gap-v1" : "restricted-layout-v1", obligations }
  if (degraded) Object.assign(entry, { degradedObligations: obligations.filter(k => k !== "gap"), losses: [{ id: "gap-loss", field: "gap", amount: c.nodes[0].gap.value }] })
  return { ...entry, contract: { version: "uiir.layout-capability.v1", entries: [entry] }, lossBudget: degraded ? { "gap-loss": c.nodes[0].gap.value } : {} }
}
async function setup(c, { degraded = false, queries = [], calibration = true, env = environment } = {}) {
  const m = await api()
  const v = view(c, env)
  const measurementPacks = await m.probeLayoutMeasurements(v, { browser, requests: queries, maxAbsErrorLu: 1 / 64 })
  const { resolveLayoutCapability } = await import("../src/layout-internal/layout-capabilities.js")
  const declaration = resolveLayoutCapability(capabilityInput(c, degraded))
  const input = { representative: c, declaration, target: "web", environment: env, lossBudget: capabilityInput(c, degraded).lossBudget }
  const lowering = lowerLayoutArtifact(input)
  assert.equal(lowering.status, "pass", JSON.stringify(lowering))
  assert.equal(auditLayoutArtifact({ ...input, lowering }).status, "pass")
  profile ??= await m.calibrateWebGeometry(environment, { browser, maxAbsErrorLu: 1 / 64, maxToleranceLuByRelation: Object.fromEntries(["size-policy","size-bounds","ordered","gap","alignment","anchor","layer-order","track-equality","cell-assignment","grid-row-sizing","containment","overflow","scroll-viewport","content-extent","responsive-selection","aspect-ratio","overlap"].map(k => [k, ["containment","overflow","scroll-viewport","content-extent"].includes(k) ? 3 : 0.5])) })
  const artifact = auditLayoutArtifact({ ...input, lowering })
  const full = { ...input, lowering, artifact, measurementPacks }
  const observation = await m.collectWebGeometry(full, { environment: env, browser, maxAbsErrorLu: 1 / 64 })
  return { m, ...full, observation, calibrationProfile: calibration ? profile : null }
}
function verdict(s, overrides = {}) { return s.m.compareWebLayoutGeometry({ ...s, ...overrides }) }
function assertStatus(s, status) {
  const result = verdict(s)
  assert.equal(result.status, status, JSON.stringify({status:result.status,reason:result.reason,failed:result.assertions?.filter(a=>a.status!=="pass")}));
  return result
}

test("P2 real browser: net violation freezing agrees with Chromium 80/20", async () => {
  const c = candidate([leaf("a", fraction({ minLu: 60 })), leaf("b", fraction({ maxLu: 20 }))])
  const s = await setup(c)
  const semantic = evaluateLayoutCandidate(c, environment, s.measurementPacks[0])
  assert.deepEqual([semantic.signature.allocations.a.inline, semantic.signature.allocations.b.inline], [80, 20])
  assert.equal(s.observation.status, "available")
  const actual = [s.observation.nodes.find(n => n.nodeId === "a").borderBox.inlineExtentLu, s.observation.nodes.find(n => n.nodeId === "b").borderBox.inlineExtentLu]
  assert.deepEqual(actual, [80, 20])
  assertStatus(s, "pass")
  console.log(JSON.stringify({ evidence: "P2-net-sign-water-fill", semantic: [80, 20], actual, browser: s.observation.browserVersion }))
})

test("probe uses declared finite/unbounded queries, canonical keys, digests, and frozen packs", async () => {
  const m = await api()
  const c = candidate([leaf("a", { kind: "hug" }, { kind: "hug" }, "Hello world")])
  const queries = [{ environmentId: environment.id, nodeId: "a", availableInline: { kind: "finite", valueLu: 100 } }, { environmentId: environment.id, nodeId: "a", availableInline: { kind: "unbounded" } }]
  const packs = await m.probeLayoutMeasurements(view(c), { browser, requests: queries, maxAbsErrorLu: 1 / 64 })
  const pack = packs[0]
  assert.equal(pack.source.kind, "probe")
  assert.equal(pack.version, "uiir.layout.measurements.v1")
  assert.ok(Object.isFrozen(pack.samples[0].metrics))
  assert.deepEqual(pack.samples.map(s => s.availableInlineKey), ["lu6:100000000", "unbounded"])
  assert.match(pack.samples[0].contentDigest, /^sha256:/)
  for (const metric of Object.values(pack.samples[0].metrics)) {
    if (metric.status !== "unavailable") assert.ok(Number.isFinite(metric.maxAbsErrorLu) && metric.maxAbsErrorLu >= 0)
  }
  assert.equal(pack.samples[0].metrics.baseline.status, "unavailable")
  assert.equal(pack.geometry, undefined)
  await assert.doesNotReject(m.probeLayoutMeasurements(view(c), { browser, requests: [...queries, queries[0]], maxAbsErrorLu: 1 / 64 }))
  await assert.rejects(m.probeLayoutMeasurements(view(c), { browser, requests: [{ ...queries[0], environmentId: "undeclared" }], maxAbsErrorLu: 1 / 64 }), /environment/i)
})

test("real Hug text positive and verifier integration use pre-lowering measurement seam", async () => {
  const c = candidate([leaf("a", { kind: "hug" }, { kind: "hug" }, "Hello")])
  const queries = [{ environmentId: environment.id, nodeId: "a", availableInline: { kind: "finite", valueLu: 100 } }]
  const m = await api()
  const initial = await m.probeLayoutMeasurements(view(c), { browser, requests: queries, maxAbsErrorLu: 1 / 64 })
  queries.push({ environmentId: environment.id, nodeId: "a", availableInline: { kind: "finite", valueLu: initial[0].samples[0].metrics.measuredInline.valueLu } })
  const s = await setup(c, { queries })
  assertStatus(s, "pass")
  const order = []
  const adapters = {
    probeMeasurements: v => s.m.probeLayoutMeasurements(v, { browser, requests: queries, maxAbsErrorLu: 1 / 64 }),
    capabilityInput: () => capabilityInput(c),
    lower: input => { order.push("lower"); return lowerLayoutArtifact({ ...input, environment }) },
    audit: input => auditLayoutArtifact({ ...input, environment }),
    ...s.m.createWebGeometryAdapter({ browser, environment, calibrationProfile: profile, maxAbsErrorLu: 1 / 64 }),
  }
  const probe = adapters.probeMeasurements
  adapters.probeMeasurements = async v => { order.push("probe"); return probe(v) }
  const result = await verifyLayoutProjection(view(c), adapters, { target: "web" })
  assert.equal(result.aggregate, "pass", JSON.stringify(result.runtime))
  assert.deepEqual(order, ["probe", "lower"])
})

test("G_e re-audits exact source and trace, freezes snapshots, and binds environment", async () => {
  const s = await setup(candidate())
  assert.ok(Object.isFrozen(s.observation.environment) && Object.isFrozen(s.observation.nodes.find(n => n.nodeId === "a").borderBox))
  assert.match(s.observation.artifactDigest, /^sha256:/)
  assert.match(s.observation.traceManifestDigest, /^sha256:/)
  const changed = { ...s.lowering, source: s.lowering.source.replace("width:20px", "width:21px") }
  assert.equal((await s.m.collectWebGeometry({ representative: s.representative, declaration: s.declaration, lowering: changed, target: "web", environment, auditPassed: true }, { browser, environment, maxAbsErrorLu: 1 / 64 })).status, "unavailable")
  const trace = structuredClone(s.lowering)
  trace.traceMap[1].nodeId = "fake"
  assert.equal((await s.m.collectWebGeometry({ representative: s.representative, declaration: s.declaration, lowering: trace, target: "web", environment }, { browser, environment, maxAbsErrorLu: 1 / 64 })).status, "unavailable")
  assert.equal(verdict(s, { environment: { ...environment, dpr: 2 } }).status, "inconclusive")
  assert.equal(verdict(s, { lowering: changed }).status, "inconclusive")
})

test("P8 real axis scroll permits extent overflow and CSS visible/scroll coupling", async () => {
  const c = candidate([leaf("a", fixed(100), fixed(120))], { primitive: { kind: "Box" }, overflowBlock: "scroll", constraints: [{ kind: "scroll-extent", nodeId: "root", axis: "block" }] })
  delete c.nodes[0].gap
  const s = await setup(c)
  const root = s.observation.nodes.find(n => n.nodeId === "root")
  assert.equal(root.computedOverflow.inline, "auto")
  assert.equal(root.computedOverflow.block, "scroll")
  assert.equal(root.scroll.block.contentExtentLu, 120)
  assert.equal(root.scroll.block.viewportExtentLu, root.scroll.block.viewportExtentLu)
  assert.ok(root.scroll.block.viewportExtentLu < 120)
  assertStatus(s, "pass")
})

test("P4 Overlay allows overlap with same-context same-witness hit-tested layer order", async () => {
  const a = leaf("a", fixed(70), fixed(30))
  const b = leaf("b", fixed(20), fixed(20))
  a.anchor = { targetId: "root", edge: "inline-start", insets: { inline: 0, block: 0 } }
  b.anchor = { targetId: "root", edge: "inline-start", insets: { inline: 10, block: 0 } }
  const c = candidate([a, b], { primitive: { kind: "Overlay", layerOrder: ["a", "b"] } })
  const s = await setup(c)
  assertStatus(s, "pass")
  const left = s.observation.nodes.find(n => n.nodeId === "a").paintOrder
  const right = s.observation.nodes.find(n => n.nodeId === "b").paintOrder
  assert.equal(left.status, "available")
  assert.equal(left.stackingContextId, right.stackingContextId)
  assert.equal(left.overlapWitness.id, right.overlapWitness.id)
  assert.ok(left.rank < right.rank)
  const forbidden = structuredClone(c)
  forbidden.constraints.push({ id: "forbid", kind: "overlap", value: { nodeIds: ["a", "b"], allowed: false } })
  assertStatus(await setup(forbidden), "violated")
  const observation = structuredClone(s.observation) // Oracle-only mutation, never browser evidence.
  observation.nodes.find(n => n.nodeId === "a").paintOrder = { status: "unavailable", reason: "occluded-witness" }
  assert.equal(verdict(s, { observation }).status, "inconclusive")
})

test("P5 grid hug uses real tracks, distinct fixed cell widths and measured row heights", async () => {
  const c = candidate([leaf("a", fixed(20), fixed(20)), leaf("b", fixed(35), fixed(30)), leaf("c", fixed(15), fixed(10))], { primitive: { kind: "UniformGrid", columns: 2, rowSizing: "hug-rows" }, inline: fixed(120), block: { kind: "hug" }, gap: 4 })
  const s = await setup(c)
  assert.deepEqual(s.observation.nodes.find(n => n.nodeId === "root").gridTracks.inline, [58, 58])
  assert.deepEqual(s.observation.nodes.find(n => n.nodeId === "root").gridTracks.block, [30, 10])
  assertStatus(s, "pass")
})

test("P6 equal grid rows use track targets without assigning fixed cell height to tracks", async () => {
  const c = candidate([leaf("a", fixed(20), fixed(10)), leaf("b", fixed(30), fixed(20)), leaf("c", fixed(15), fixed(15))], { primitive: { kind: "UniformGrid", columns: 2, rowSizing: "equal-rows" }, inline: fixed(120), block: fixed(80), gap: 4 })
  assertStatus(await setup(c), "pass")
})

test("approved no-gap degradation re-grounds fraction allocations: N9a", async () => {
  const c = candidate([leaf("a", fraction()), leaf("b", fraction())], { gap: 10 })
  const s = await setup(c, { degraded: true })
  assert.equal(evaluateLayoutCandidate(c, environment, s.measurementPacks[0]).signature.allocations.a.inline, 45)
  const result = assertStatus(s, "degraded-verified")
  assert.equal(result.effective.signature.allocations.a.inline, 50)
  assert.equal(result.originalObligations.find(o => o.kind === "gap").valueLu, 10)
  assert.equal(result.losses[0].field, "gap")
})

test("N9b/N9c controlled browser width drift keeps node and field attribution", async () => {
  for(const degraded of [false,true]) {
    const c=candidate([leaf("a",fraction()),leaf("b",fraction())],{gap:degraded?10:0})
    const s=await setup(c,{degraded});assertStatus(s,degraded?"degraded-verified":"pass")
    const source=s.lowering.source
    const runtimeBrowser=new Proxy(browser,{get(target,key) {
      if(key!=="newContext") return typeof target[key]==="function"?target[key].bind(target):target[key]
      return async options=> {const context=await target.newContext(options);const newPage=context.newPage.bind(context)
        context.newPage=async()=>{const page=await newPage();const setContent=page.setContent.bind(page)
          page.setContent=async(...args)=>{await setContent(...args);await page.locator('[data-uiir-layout-node="a"]').evaluate(el=>el.style.flex="0 0 57px")}
          return page};return context}
    }})
    const observation=await s.m.collectWebGeometry({representative:c,target:"web",environment,declaration:s.declaration,lowering:s.lowering,lossBudget:s.lossBudget},{browser:runtimeBrowser,maxAbsErrorLu:1/64})
    assert.equal(observation.status,"available")
    assert.equal(observation.nodes.find(n=>n.nodeId==="a").borderBox.inlineExtentLu,57)
    assert.equal(s.lowering.source,source,"Runtime fault injection never rewrites the audited source")
    const result=verdict(s,{observation});assert.equal(result.status,"violated")
    assert.ok(result.assertions.some(a=>a.status==="violated"&&a.nodeId==="a"&&a.field==="size.inline"))
  }
})

test("Appendix C equality and strict/non-strict intervals include exact boundaries", async () => {
  const m = await api()
  for (const r of [-1, 0, 1]) assert.equal(m.judgeLayoutRelation(r, 1, "equal"), "pass")
  assert.equal(m.judgeLayoutRelation(1.000001, 1, "equal"), "violated")
  assert.equal(m.judgeLayoutRelation(1, 1, "strict"), "inconclusive")
  assert.equal(m.judgeLayoutRelation(-1, 1, "strict"), "violated")
  assert.equal(m.judgeLayoutRelation(1.000001, 1, "strict"), "pass")
  assert.equal(m.judgeLayoutRelation(1, 1, "non-strict"), "pass")
  assert.equal(m.judgeLayoutRelation(-1, 1, "non-strict"), "inconclusive")
  assert.equal(m.judgeLayoutRelation(-1.000001, 1, "non-strict"), "violated")
})

test("tight min/max, fill, gap0 edge dedup stays relation-local", async () => {
  const s = await setup(candidate([leaf("a", { kind: "fill" }), leaf("b", fixed(0))]))
  assertStatus(s, "pass")
  const m = await setup(candidate([leaf("a", fraction({ minLu: 50, maxLu: 50 })), leaf("b", fraction())]))
  assertStatus(m, "pass")
  const observation = structuredClone(s.observation) // Oracle-only fault injection.
  observation.nodes.find(n => n.nodeId === "b").borderBox.inlineStartLu = -5
  const result = verdict(s, { observation })
  assert.equal(result.status, "violated")
  assert.ok(result.assertions.some(a => a.status === "violated" && ["ordered", "gap", "overlap"].includes(a.kind)))
})

test("N10b unavailable observations and unknown obligations never become pass", async () => {
  const s = await setup(candidate())
  assert.equal(verdict(s, { observation: null }).status, "unavailable")
  const observation = structuredClone(s.observation)
  observation.nodes = observation.nodes.filter(n => n.nodeId !== "a")
  assert.equal(verdict(s, { observation }).status, "inconclusive")
  const result = s.m.compareWebLayoutGeometry({ ...s, additionalObligations: [{ kind: "future-unknown", nodeId: "a" }] })
  assert.equal(result.status, "inconclusive")
})

test("independent calibration is pinned, relation-specific, capped and binding-checked", async () => {
  const s = await setup(candidate())
  assert.equal(profile.source.kind, "independent-calibration")
  assert.ok(profile.binding.browserVersion && profile.binding.adapterBuild && profile.binding.environmentDigest)
  assert.ok(Object.isFrozen(profile.relations))
  assert.equal(verdict(s, { calibrationProfile: null }).status, "inconclusive")
  const calibrationProfile = structuredClone(profile)
  calibrationProfile.binding.browserVersion = "wrong-build"
  assert.equal(verdict(s, { calibrationProfile }).status, "inconclusive")
  const inflated = structuredClone(profile)
  inflated.relations["size-policy"].residualEnvelopeLu = 1000
  assert.equal(verdict(s, { calibrationProfile: inflated }).status, "inconclusive")
})

test("Responsive selects declared variant IDs only, including breakpoint boundary", async () => {
  const responsive = { variants: [{ id: "narrow", minInlineLu: 0, maxInlineLu: 400 }, { id: "wide", minInlineLu: 400, maxInlineLu: 800, inclusiveMax: true }] }
  const c = candidate([leaf("a")], { responsive })
  const s = await setup(c)
  assert.equal(s.observation.variantId, "wide")
  assertStatus(s, "pass")
})

test("zero-gap Grid boundary overlap is discharged by track and cell equations", async () => {
  const c = candidate([leaf("a", fixed(60), fixed(20)), leaf("b", fixed(60), fixed(20))], { primitive: { kind: "UniformGrid", columns: 2, rowSizing: "equal-rows" }, inline: fixed(120), block: fixed(20), gap: 0 })
  assertStatus(await setup(c), "pass")
})

test("explicit no-overflow fill edges use their own tight equations", async () => {
  const c = candidate([leaf("a", {kind:"fill"}, fixed(40))], {constraints:[{id:"inside",kind:"no-overflow",nodeId:"root"}]})
  const s = await setup(c)
  const result = assertStatus(s, "pass")
  assert.ok(result.assertions.some(a=>a.boundaryCoveredBy?.startsWith("contain:a:")))
})

test("calibration cap exhaustion remains inconclusive without widening the preset maximum", async () => {
  const s=await setup(candidate())
  const observation=structuredClone(s.observation)
  observation.nodes.find(n=>n.nodeId==="a").borderBox.maxAbsErrorLu=10
  const result=verdict(s,{observation})
  assert.equal(result.status,"inconclusive")
  assert.ok(result.assertions.some(a=>a.reason==="maximum-tolerance-exceeded"))
})

test("P5 text Hug cells share measured language and keep per-cell sizes distinct from row tracks", async () => {
  const c=candidate([leaf("a",{kind:"hug"},{kind:"hug"},"Hello world in a grid"),leaf("b",{kind:"hug"},{kind:"hug"},"Short"),leaf("c",{kind:"hug"},{kind:"hug"},"End")],{primitive:{kind:"UniformGrid",columns:2,rowSizing:"hug-rows"},inline:fixed(120),block:{kind:"hug"},gap:4})
  const queries=c.nodes.slice(1).map(n=>({environmentId:environment.id,nodeId:n.nodeId,availableInline:{kind:"finite",valueLu:58}}))
  const s=await setup(c,{queries})
  const result=assertStatus(s,"pass")
  assert.ok(s.observation.nodes.find(n=>n.nodeId==="a").borderBox.blockExtentLu>s.observation.nodes.find(n=>n.nodeId==="b").borderBox.blockExtentLu)
  assert.ok(result.assertions.some(a=>a.kind==="grid-row-sizing"&&a.status==="pass"))
})

test("M_e keeps declared environment packs separate and rejects missing query/error contracts", async () => {
  const m=await api();const c=candidate([leaf("a",{kind:"hug"},{kind:"hug"},"Hello")])
  const e2={...environment,id:"second-env",viewportLu:{inline:600,block:400},dpr:2}
  const v=createLayoutView({environments:[environment,e2],candidates:[c]})
  const requests=v.environments.map(e=>({environmentId:e.id,nodeId:"a",availableInline:{kind:"finite",valueLu:100}}))
  const packs=await m.probeLayoutMeasurements(v,{browser,requests,maxAbsErrorLu:1/64})
  assert.equal(packs.length,2);assert.deepEqual(packs.map(p=>p.environment.id),[environment.id,"second-env"])
  await assert.rejects(m.probeLayoutMeasurements(v,{browser,requests}),/maxAbsErrorLu/)
  await assert.rejects(m.probeLayoutMeasurements(v,{browser,requests:[],maxAbsErrorLu:1/64}),/explicit availableInline/)
})

test("malformed duplicate/missing observations fail closed rather than throwing", async () => {
  const s=await setup(candidate())
  for (const change of [o=>{o.nodes.push(structuredClone(o.nodes[1]))},o=>{o.nodes[1]=null},o=>{delete o.nodes[1].borderBox}]) {
    const observation=structuredClone(s.observation);change(observation)
    assert.equal(verdict(s,{observation}).status,"inconclusive")
  }
})

test("G_e binds independent declared DPR rather than pixelsPerLu and refuses missing DPR", async () => {
  const env={...environment,id:"dpr-two",dpr:2,pixelsPerLu:1}
  const c=candidate();const m=await api()
  const {resolveLayoutCapability}=await import("../src/layout-internal/layout-capabilities.js")
  const declaration=resolveLayoutCapability(capabilityInput(c))
  const input={representative:c,target:"web",environment:env,declaration}
  const lowering=lowerLayoutArtifact(input)
  const observation=await m.collectWebGeometry({...input,lowering},{browser,maxAbsErrorLu:1/64})
  assert.equal(observation.status,"available",JSON.stringify(observation))
  assert.equal(observation.browserEnvironment.observedDpr,2)
  assert.equal(observation.browserEnvironment.declaredDpr,2)
  const missing={...env};delete missing.dpr
  assert.equal((await m.collectWebGeometry({...input,environment:missing,lowering},{browser,maxAbsErrorLu:1/64})).status,"inconclusive")
})

test("fractional DPR records bounded browser representation differences in both adapters", async () => {
  const m=await api();const env={...environment,id:"fractional-dpr",dpr:1.1}
  const c=candidate([leaf("a",{kind:"hug"},{kind:"hug"},"Hello")])
  const v=createLayoutView({environments:[env],candidates:[c]})
  const requests=[{environmentId:env.id,nodeId:"a",availableInline:{kind:"finite",valueLu:100}}]
  const packs=await m.probeLayoutMeasurements(v,{browser,requests,maxAbsErrorLu:1/64})
  const measured=packs[0].source.browserEnvironment
  assert.equal(measured.declaredDpr,1.1)
  assert.equal(measured.observedDpr,Math.fround(1.1))
  assert.ok(measured.maxAbsDprRepresentationError>0)
  const fixedCandidate=candidate()
  const {resolveLayoutCapability}=await import("../src/layout-internal/layout-capabilities.js")
  const declaration=resolveLayoutCapability(capabilityInput(fixedCandidate))
  const input={representative:fixedCandidate,target:"web",environment:env,declaration}
  const lowering=lowerLayoutArtifact(input)
  const observation=await m.collectWebGeometry({...input,lowering},{browser,maxAbsErrorLu:1/64})
  assert.equal(observation.status,"available",JSON.stringify(observation))
  assert.deepEqual(observation.browserEnvironment,measured)
})

test("Anchor to a sibling cannot discharge the parent no-overflow containment relation", async () => {
  const a=leaf("a",fixed(10),fixed(10));const b=leaf("b",fixed(10),fixed(10))
  b.anchor={targetId:"root",edge:"inline-start",insets:{inline:0,block:0}}
  const c=candidate([a,b],{primitive:{kind:"Overlay",layerOrder:["a","b"]},constraints:[{id:"parent-no-overflow",kind:"no-overflow",nodeId:"root"},{id:"sibling-anchor",kind:"anchor",nodeId:"a",targetId:"b",edge:"inline-start",insets:{inline:0,block:0}}]})
  const s=await setup(c);assert.equal(s.observation.status,"available")
  const observation=structuredClone(s.observation) // Oracle-only boundary fault injection; browser artifact remains audited and unchanged.
  observation.nodes.find(n=>n.nodeId==="root").contentBox.inlineStartLu+=0.2
  const result=verdict(s,{observation})
  assert.equal(result.status,"inconclusive")
  assert.ok(result.assertions.some(item=>item.kind==="anchor"&&item.status==="pass"))
  assert.ok(result.assertions.some(item=>item.kind==="overflow"&&item.nodeId==="a"&&item.field==="containment.inline.start"&&item.status==="inconclusive"&&!item.boundaryCoveredBy))
  observation.nodes.find(n=>n.nodeId==="root").contentBox.inlineStartLu+=5
  assert.equal(verdict(s,{observation}).status,"violated")
})

test("anonymous node-local constraints and explicit Responsive allowed variants stay checkable", async () => {
  const c=candidate([leaf("a",{kind:"fill"},fixed(40))],{responsive:{variants:[{id:"wide",minInlineLu:0,maxInlineLu:800}]},constraints:[{kind:"responsive-selection",variants:["wide"]}]})
  c.nodes[0].constraints=[{kind:"no-overflow"}]
  const s=await setup(c);assertStatus(s,"pass")
  const observation=structuredClone(s.observation) // Oracle-only missing observation injection.
  delete observation.nodes.find(n=>n.nodeId==="root").variantId
  assert.equal(verdict(s,{observation}).status,"inconclusive")
})

test("nonempty probe packs require browser build and environment provenance", async () => {
  const c=candidate([leaf("a",fixed(100),{kind:"hug"},"Hello")],{primitive:{kind:"Linear",axis:"block",alignment:"start"}})
  const queries=[{environmentId:environment.id,nodeId:"a",availableInline:{kind:"finite",valueLu:100}}]
  const s=await setup(c,{queries});assertStatus(s,"pass")
  for (const key of ["browserVersion","browserEnvironment"]) {
    const measurementPacks=structuredClone(s.measurementPacks)
    delete measurementPacks[0].source[key]
    assert.equal(verdict(s,{measurementPacks}).status,"inconclusive")
  }
})

test("measurement bounds remain local to each hug metric and grid row", async () => {
  const c = candidate(Array.from({length:12},(_,i)=>leaf("text-"+i,fixed(20),{kind:"hug"},"X")),
    {primitive:{kind:"UniformGrid",columns:4,rowSizing:"hug-rows"},inline:fixed(120),block:{kind:"hug"},gap:0})
  const queries=c.nodes.slice(1).map(n=>({environmentId:environment.id,nodeId:n.nodeId,availableInline:{kind:"finite",valueLu:30}}))
  const s=await setup(c,{queries});assertStatus(s,"pass")
  const measurementPacks=structuredClone(s.measurementPacks)
  for(const sample of measurementPacks[0].samples) {
    sample.metrics.minContentInline.maxAbsErrorLu=100
    sample.metrics.maxContentInline.maxAbsErrorLu=100
    sample.metrics.measuredInline.maxAbsErrorLu=100
    sample.metrics.blockExtent.maxAbsErrorLu=0.02
  }
  const result=verdict(s,{measurementPacks})
  assert.equal(result.status,"pass",JSON.stringify(result.assertions.filter(a=>a.status!=="pass")))
  assert.ok(result.assertions.filter(a=>a.kind==="size-policy"&&a.field==="size.inline").every(a=>a.epsilonLu<0.1))
})

test("single-axis clip preserves axis-specific viewport evidence", async () => {
  for(const axis of ["inline","block"]) {
    const options=axis==="inline"?{overflowInline:"clip"}:{overflowBlock:"clip"}
    const c=candidate([leaf("a",fixed(120),fixed(60))],{primitive:{kind:"Box"},...options})
    delete c.nodes[0].gap
    const s=await setup(c);assert.equal(s.observation.status,"available")
    const root=s.observation.nodes.find(n=>n.nodeId==="root")
    assert.equal(root.clipBox.status,"unavailable")
    assert.ok(root.clipAxes[axis].status==="available")
    assertStatus(s,"pass")
  }
})
