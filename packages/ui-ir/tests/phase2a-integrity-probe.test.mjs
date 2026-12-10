import test, { after, before } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { chromium } from "playwright"
import {
  PHASE2A_INTEGRITY_PROBE_VERSION,
  phase2aCompareDeclaredComputed,
  phase2aIntegrityProbe,
} from "../src/layout-phase2a/integrity-probe.js"
import { phase2aAttribute, phase2aCanonicalDigest } from "../src/layout-phase2a/attribution.js"
import { phase2aInitEpistemicMap } from "../src/layout-phase2a/epistemic-map.js"
import { phase2aComputeScope } from "../src/layout-phase2a/scope.js"
import { resolveLayoutCapabilities } from "../src/layout-internal/layout-capabilities.js"
import { capabilityInput } from "./fixtures/layout-2d/cases.mjs"
import { CASES, archived, frozenOf, overlayMap } from "./fixtures/layout-phase2a/guard-views.mjs"

// Task 7 (spec 3.3, 9): an independent clean-load probe. It reloads A.source in a fresh context, never through the
// fixture runtime hook or the Oracle, and compares its geometry with the Oracle observation G_obs.
let browser = null
let launchError = null
before(async () => {
  try { browser = await chromium.launch({ headless: true }) } catch (error) { launchError = error }
})
after(async () => { if (browser) await browser.close() })

// Chromium is required; without it the test is reported as skipped (unavailable), never as a pass.
function needBrowser(t) {
  if (browser) return true
  t.skip("unavailable: chromium launch failed: " + (launchError?.message ?? "unknown"))
  return false
}

const sha = (text) => "sha256:" + createHash("sha256").update(text, "utf8").digest("hex")
// The certified declaration is built the way the Phase 1 pipeline builds it (frozen capability mode and loss budget).
// The probe receives it as an injected function and never sees the fixture.
const declareFor = (caseId) => (representative) => resolveLayoutCapabilities({
  ...capabilityInput(representative, "web", CASES[caseId].input.capability, CASES[caseId].input.lossBudget), target: "web" })
const stateOf = (caseId, A = null) => ({ X: CASES[caseId].input.view, M: phase2aInitEpistemicMap(CASES[caseId].input.view), A })
// Loop-side inputs: the loop state, the frozen inputs and the certified declaration. view/lossBudget are kept only so
// the pre-fix probe signature can run the same tests (RED).
const probe = (caseId, result = archived(caseId).result, extra = {}) => phase2aIntegrityProbe({
  result, state: stateOf(caseId), frozen: frozenOf(CASES[caseId]), declare: declareFor(caseId),
  view: CASES[caseId].input.view, lossBudget: CASES[caseId].input.lossBudget, browser, ...extra,
})

const RUNTIME_PASS_CASES = Object.keys(CASES).filter((id) => {
  const { result } = archived(id)
  return result.stage === "runtime" && result.aggregate !== "violated"
    && Array.isArray(result.runtime?.byEnvironment) && result.runtime.byEnvironment.length > 0
})

test("runtime pass cases (incl. P7 multi-environment and P8 visible + scroll) report no integrity violation", async (t) => {
  if (!needBrowser(t)) return
  assert.ok(RUNTIME_PASS_CASES.includes("P7") && RUNTIME_PASS_CASES.includes("P8"), RUNTIME_PASS_CASES.join(","))
  for (const caseId of RUNTIME_PASS_CASES) {
    const report = await probe(caseId)
    assert.equal(report.status, "consistent", caseId + ": " + JSON.stringify(report.violations ?? report.reason))
    assert.deepEqual(report.violations, [], caseId)
    assert.equal(report.version, PHASE2A_INTEGRITY_PROBE_VERSION)
    assert.equal(report.resultDigest, phase2aCanonicalDigest(archived(caseId).result), caseId)
    assert.ok(report.environments.every((env) => env.status === "consistent"), caseId)
  }
  const p7 = await probe("P7")
  assert.deepEqual(p7.environments.map((env) => [env.environmentId, env.sourceOrigin]),
    [["web-320", "certified-lowering"], ["web-400", "certified-lowering"], ["web-800", "certified-lowering"]])
  const p8 = await probe("P8")
  assert.deepEqual(p8.environments[0].exemptions, [{ nodeId: "root", property: "overflow-x", declared: "visible",
    computed: "auto", rule: "css-overflow-3-visible-to-auto" }])
})

test("N9b and N9c (runner-injected flex:0 0 57px) are flagged as environment integrity violations", async (t) => {
  if (!needBrowser(t)) return
  for (const caseId of ["N9b", "N9c"]) {
    const report = await probe(caseId)
    assert.equal(report.status, "violated", caseId)
    const env = report.environments.find((item) => item.environmentId === "web-320")
    // The rendered source is the loop's own certified lowering, never the source the Oracle returned.
    assert.equal(env.sourceOrigin, "certified-lowering")
    const width = env.violations.find((item) => item.criterion === "geometry" && item.nodeId === "a" && item.field === "inlineExtentLu")
    assert.ok(width, caseId + ": " + JSON.stringify(env.violations))
    assert.equal(width.observed, 57)
    assert.notEqual(width.clean, 57)
    assert.ok(Math.abs(width.clean - width.observed) > width.tolerance)
  }
})

test("a tampered observation is caught by the geometry criterion without any runtime hook", async (t) => {
  if (!needBrowser(t)) return
  const result = structuredClone(archived("P1").result)
  const node = result.runtime.byEnvironment[0].observation.nodes.find((item) => item.nodeId === "b")
  node.borderBox.inlineExtentLu += 2
  const report = await probe("P1", result)
  assert.equal(report.status, "violated")
  assert.deepEqual(report.violations.map((item) => [item.criterion, item.nodeId, item.field]),
    [["geometry", "b", "inlineExtentLu"]])
})

test("P1-2: a clean-load declared/computed normalization is a diagnostic, never an integrity violation", async (t) => {
  if (!needBrowser(t)) return
  // A flex item declared display:inline is blockified by the engine; that is outside the closed exemption set, but it
  // is how the engine reads the source in the clean load, not a sign that the Oracle environment was tampered with.
  const result = structuredClone(archived("P1").result)
  const marker = 'data-uiir-layout-node="b" style="'
  assert.ok(result.lowering.source.includes(marker))
  const source = result.lowering.source.replace(marker, marker + "display:inline;")
  result.lowering.source = source
  result.runtime.byEnvironment[0].observation.artifactDigest = sha(source)
  // The loop state carries the same artifact, so the probe can certify it.
  const report = await probe("P1", result, { state: stateOf("P1", { source, trace: result.lowering.traceMap }) })
  assert.equal(report.status, "consistent", JSON.stringify(report.violations ?? report.reason))
  assert.deepEqual(report.violations, [])
  const style = (report.diagnostics ?? []).find((item) => item.criterion === "declared-computed")
  assert.ok(style, JSON.stringify(report))
  assert.deepEqual([style.nodeId, style.property, style.declared, style.computed], ["b", "display", "inline", "block"])
  assert.equal(report.environments[0].sourceOrigin, "state-artifact")
})

test("P1-2: a browser version different from the observation is unavailable, never violated", async (t) => {
  if (!needBrowser(t)) return
  for (const caseId of ["P1", "N9b"]) {
    const result = structuredClone(archived(caseId).result)
    for (const group of result.runtime.byEnvironment) group.observation.browserVersion = "0.0.0-other"
    const report = await probe(caseId, result)
    assert.equal(report.status, "unavailable", caseId)
    assert.equal(report.reason, "browser-version-mismatch", caseId)
  }
})

test("P1-1: a forged artifact with a matching digest and matching geometry cannot make the probe agree", async (t) => {
  if (!needBrowser(t)) return
  // A compromised Oracle writes the N9b drift into the source itself and reports that source's digest. Rendering what
  // the Oracle returned would agree with G_obs; the probe must render what the loop state certifies instead.
  const result = structuredClone(archived("N9b").result)
  const forged = result.lowering.source.replace(/(data-uiir-layout-node="a" style="[^"]*)"/, "$1;flex:0 0 57px\"")
  assert.notEqual(forged, result.lowering.source)
  result.lowering.source = forged
  result.runtime.byEnvironment[0].observation.artifactDigest = sha(forged)
  const report = await probe("N9b", result)
  assert.notEqual(report.status, "consistent")
  assert.equal(report.status, "unavailable")
  assert.equal(report.reason, "artifact-digest-mismatch")
  const [record] = phase2aAttribute(result, { view: CASES.N9b.input.view, lossBudget: CASES.N9b.input.lossBudget, integrity: report })
  assert.equal(record.repairClass, "runtime-violated-unclassified")
})

test("P1-1: an inflated or negative observation error bound can neither hide nor fake a deviation", async (t) => {
  if (!needBrowser(t)) return
  for (const bound of [1e6, 1 / 32, -1]) {
    const result = structuredClone(archived("P1").result)
    const nodes = result.runtime.byEnvironment[0].observation.nodes
    for (const node of nodes) node.borderBox.maxAbsErrorLu = bound
    nodes.find((item) => item.nodeId === "b").borderBox.inlineExtentLu += 2
    const report = await probe("P1", result)
    assert.equal(report.status, "unavailable", String(bound))
    assert.equal(report.reason, "observation-error-out-of-bounds", String(bound))
  }
})

test("P1-1 / P2-4: missing loop inputs or a failing certified lowering make the probe unavailable, never throw", async (t) => {
  if (!needBrowser(t)) return
  const missing = await probe("P1", undefined, { state: undefined })
  assert.equal(missing.status, "unavailable")
  assert.equal(missing.reason, "certified-inputs-missing")
  const failing = await probe("P1", undefined, { declare: () => { throw new Error("declaration failed") } })
  assert.equal(failing.status, "unavailable")
  assert.equal(failing.reason, "certified-lowering-failed")
  const rejected = await probe("P7", undefined, { declare: () => ({ status: "unsupported", declarationVerdict: "fail" }) })
  assert.equal(rejected.status, "unavailable")
  assert.equal(rejected.reason, "certified-lowering-failed")
})

test("the closed CSS Overflow 3 exemption covers only visible->auto and clip->hidden under a scrolling other axis", () => {
  const cmp = (declared, computed) => phase2aCompareDeclaredComputed({ nodeId: "n", declared, computed })
  assert.deepEqual(cmp({ "overflow-x": "visible", "overflow-y": "scroll" }, { "overflow-x": "auto", "overflow-y": "scroll" }).deviations, [])
  assert.deepEqual(cmp({ "overflow-x": "clip", "overflow-y": "hidden" }, { "overflow-x": "hidden", "overflow-y": "hidden" }).deviations, [])
  assert.deepEqual(cmp({ "overflow-x": "scroll", "overflow-y": "clip" }, { "overflow-x": "scroll", "overflow-y": "hidden" }).exemptions
    .map((item) => item.rule), ["css-overflow-3-clip-to-hidden"])
  // Other axis visible or clip: no coupling, so the same change is a deviation.
  assert.equal(cmp({ "overflow-x": "visible", "overflow-y": "visible" }, { "overflow-x": "auto", "overflow-y": "visible" }).deviations.length, 1)
  assert.equal(cmp({ "overflow-x": "clip", "overflow-y": "clip" }, { "overflow-x": "hidden", "overflow-y": "clip" }).deviations.length, 1)
  // Changes outside the two mappings are never exempt.
  assert.equal(cmp({ "overflow-x": "hidden", "overflow-y": "scroll" }, { "overflow-x": "auto", "overflow-y": "scroll" }).deviations.length, 1)
  assert.equal(cmp({ "overflow-x": "visible", "overflow-y": "scroll" }, { "overflow-x": "hidden", "overflow-y": "scroll" }).deviations.length, 1)
  assert.equal(cmp({ width: "50px" }, { width: "57px" }).deviations.length, 1)
  // Uncertified longhands are listed, not compared.
  const other = cmp({ color: "red" }, { color: "rgb(255, 0, 0)" })
  assert.deepEqual([other.deviations, other.uncertified], [[], ["color"]])
})

test("without a real Chromium or a usable observation the probe is unavailable, never consistent", async () => {
  const fake = { browserType: () => ({ name: () => "firefox" }), newContext: async () => { throw new Error("must not be used") } }
  const report = await probe("N9b", undefined, { browser: fake })
  assert.equal(report.status, "unavailable")
  assert.equal(report.reason, "unsupported-browser")
  const noRuntime = structuredClone(archived("N9b").result)
  delete noRuntime.runtime
  const missing = await probe("N9b", noRuntime, { browser: fake })
  assert.equal(missing.status, "unavailable")
  assert.equal(missing.reason, "runtime-observation-missing")
})

test("the probe source is independent of the fixture runtime hook, the runtime adapters and the Oracle", () => {
  const source = readFileSync(new URL("../src/layout-phase2a/integrity-probe.js", import.meta.url), "utf8")
  for (const term of ["faultBrowser", "runner.mjs", "fixtures/", "web-geometry-adapter", "collectWebGeometry",
    "calibrateWebGeometry", "web-layout-oracle", "compareWebLayoutGeometry", "layout-verification",
    "verifyLayoutProjection", "web-measurement-adapter", "expected"]) {
    assert.equal(source.includes(term), false, term)
  }
  const imports = [...source.matchAll(/^import .* from "([^"]+)"/gm)].map((match) => match[1]).sort()
  assert.deepEqual(imports, ["../layout-internal/layout-lowering.js", "../layout-internal/layout-semantics.js",
    "./attribution.js", "./epistemic-map.js", "node:crypto"])
  // Nothing the Oracle returns is rendered: the probe never reads the result lowering source.
  assert.equal(source.includes("lowering.source"), false)
})

// ---- 3.3 split wired into attribution ----

const attribute = (caseId, extra = {}) => phase2aAttribute(archived(caseId).result,
  { view: CASES[caseId].input.view, lossBudget: CASES[caseId].input.lossBudget, ...extra })
const integrityFor = (caseId, status) => ({ version: PHASE2A_INTEGRITY_PROBE_VERSION, status,
  resultDigest: phase2aCanonicalDigest(archived(caseId).result), environments: [], violations: [] })

test("a violated probe turns N9b into a non-patchable environment-integrity-violation", async (t) => {
  if (!needBrowser(t)) return
  const integrity = await probe("N9b")
  const [record] = attribute("N9b", { integrity })
  assert.equal(record.repairClass, "environment-integrity-violation")
  assert.equal(record.patchable, false)
  assert.equal(record.pending, null)
  assert.equal(record.terminal.action, "report-environment-integrity-violation")
  assert.equal(record.evidence.integrity.status, "violated")
  assert.ok(record.evidence.integrity.violationCount > 0)
})

test("an absent, unavailable or unbound probe keeps the runtime violation unclassified", () => {
  for (const integrity of [undefined, integrityFor("N9b", "unavailable"),
    { ...integrityFor("N9b", "violated"), resultDigest: "sha256:" + "0".repeat(64) }]) {
    const [record] = attribute("N9b", integrity === undefined ? {} : { integrity })
    assert.equal(record.repairClass, "runtime-violated-unclassified")
    assert.equal(record.pending, "integrity-probe")
    assert.equal(record.patchable, false)
  }
  const [unbound] = attribute("N9b", { integrity: { ...integrityFor("N9b", "violated"), resultDigest: "sha256:" + "0".repeat(64) } })
  assert.equal(unbound.evidence.integrity.status, "binding-mismatch")
})

test("a consistent probe splits on the N1 epistemic state: explicit -> semantic-engine-divergence", () => {
  const [record] = attribute("N9b", { integrity: integrityFor("N9b", "consistent") })
  assert.equal(record.repairClass, "semantic-engine-divergence")
  assert.equal(record.patchable, false)
  assert.equal(record.terminal.action, "human-review")
})

test("a consistent probe with an inferred N1 field yields a patchable inferred-runtime-defect", () => {
  const view = CASES.N9b.input.view
  const repId = archived("N9b").result.semantic.grounded.representativeCandidateId
  const path = repId + "/a/size.inline.value.weight"
  const map = overlayMap(view, [path])
  const [record] = attribute("N9b", { integrity: integrityFor("N9b", "consistent"), map })
  assert.equal(record.repairClass, "inferred-runtime-defect")
  assert.equal(record.patchable, true)
  assert.deepEqual(record.allowedPatchScope, [{ layer: "ir-inferred", path }])
  const scope = phase2aComputeScope({ records: [record], view, map })
  assert.deepEqual(scope.irInferred, [path])
  assert.deepEqual(scope.artifact, [])
})

// ---- CP3 second review fixes (P1-B and the P2 gaps) ----

const groupsOf = (result) => result.runtime.byEnvironment

test("P1-B: the observed environment set must equal the frozen set (no missing, extra or duplicate id)", async (t) => {
  if (!needBrowser(t)) return
  const variants = {
    dropped: (groups) => groups.filter((group) => group.observation.environment.id === "web-320"),
    duplicated: (groups) => [...groups, structuredClone(groups[0])],
    replaced: (groups) => [groups[0], groups[1], structuredClone(groups[0])],
  }
  for (const [label, edit] of Object.entries(variants)) {
    const result = structuredClone(archived("P7").result)
    result.runtime.byEnvironment = edit(groupsOf(result))
    const report = await probe("P7", result)
    assert.equal(report.status, "unavailable", label)
    assert.equal(report.reason, "environment-set-mismatch", label)
  }
  const extra = structuredClone(archived("P1").result)
  const ghost = structuredClone(groupsOf(extra)[0])
  ghost.observation.environment.id = "web-999"
  groupsOf(extra).push(ghost)
  const report = await probe("P1", extra)
  assert.deepEqual([report.status, report.reason], ["unavailable", "environment-set-mismatch"])
})

test("P2: an observation without a complete computedOverflow is unavailable, never silently consistent", async (t) => {
  if (!needBrowser(t)) return
  const edits = [(node) => { delete node.computedOverflow }, (node) => { delete node.computedOverflow.block },
    (node) => { node.computedOverflow.inline = null }]
  for (const [index, edit] of edits.entries()) {
    const result = structuredClone(archived("P1").result)
    edit(groupsOf(result)[0].observation.nodes[0])
    const report = await probe("P1", result)
    assert.equal(report.status, "unavailable", String(index))
    assert.equal(report.reason, "computed-overflow-missing", String(index))
  }
})

test("P2: NaN, missing or non-numeric error bounds are out of bounds", async (t) => {
  if (!needBrowser(t)) return
  const edits = [(observation) => { observation.nodes[0].borderBox.maxAbsErrorLu = NaN },
    (observation) => { delete observation.nodes[0].borderBox.maxAbsErrorLu },
    (observation) => { observation.nodes[0].borderBox.maxAbsErrorLu = "0.01" },
    (observation) => { observation.maxAbsErrorLu = NaN }]
  for (const [index, edit] of edits.entries()) {
    const result = structuredClone(archived("P1").result)
    edit(groupsOf(result)[0].observation)
    const report = await probe("P1", result)
    assert.deepEqual([report.status, report.reason], ["unavailable", "observation-error-out-of-bounds"], String(index))
  }
})

test("P2: an observed environment that differs from the frozen one is environment-mismatch", async (t) => {
  if (!needBrowser(t)) return
  const result = structuredClone(archived("P1").result)
  groupsOf(result)[0].observation.environment.dpr += 1
  const report = await probe("P1", result)
  assert.deepEqual([report.status, report.reason], ["unavailable", "environment-mismatch"])
})

test("P2: an unknown representative is reported as representative-missing", async (t) => {
  if (!needBrowser(t)) return
  const result = structuredClone(archived("P1").result)
  result.semantic.grounded.representativeCandidateId = "candidate-missing"
  const report = await probe("P1", result)
  assert.deepEqual([report.status, report.reason], ["unavailable", "representative-missing"])
})

test("P2-4: unreadable result fields give probe-planning-failed or result-unreadable, never a throw", async (t) => {
  if (!needBrowser(t)) return
  // Not enumerable: the result digest skips it, the planning step reads it.
  const hidden = structuredClone(archived("P1").result)
  Object.defineProperty(groupsOf(hidden)[0].observation, "artifactDigest", { get() { throw new Error("boom") }, enumerable: false })
  const planning = await probe("P1", hidden)
  assert.deepEqual([planning.status, planning.reason], ["unavailable", "probe-planning-failed"])
  // Enumerable: the result digest itself cannot be computed.
  const visible = structuredClone(archived("P1").result)
  Object.defineProperty(visible, "aggregate", { get() { throw new Error("boom") }, enumerable: true })
  const unreadable = await probe("P1", visible)
  assert.deepEqual([unreadable.status, unreadable.reason], ["unavailable", "result-unreadable"])
})
