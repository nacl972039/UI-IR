import test from "node:test"
import assert from "node:assert/strict"
import * as textLowering from "../src/layout-internal/layout-lowering.js"
import { lowerLayoutArtifact } from "../src/layout-internal/layout-lowering.js"
import { auditLayoutArtifact } from "../src/layout-internal/layout-artifact-audit.js"
import { createLayoutView, deriveLayoutObligations } from "../src/layout-internal/layout-semantics.js"
import { verifyLayoutProjection } from "../src/layout-internal/layout-verification.js"
import { resolveLayoutCapability, resolveLayoutCapabilities } from "../src/layout-internal/layout-capabilities.js"

const targets = ["web", "compose", "swiftui", "flutter"]
const field = (value) => ({ state: "explicit", value })
const fixed = (valueLu) => field({ kind: "fixed", valueLu })
const overflow = (value = "visible") => ({ inline: field(value), block: field(value) })
function declaration(target, extra = {}) {
  return { status: "supported", declarationVerdict: "pass", target,
    loweringRule: "restricted-layout-v1", obligations: ["size-policy", "ordered", "gap", "alignment"],
    degradedObligations: null, losses: [], ...extra }
}
function leaf(nodeId, parentId, width = 40, height = 20) {
  return { nodeId, parentId, primitive: field({ kind: "Leaf" }), children: [],
    size: { inline: fixed(width), block: fixed(height) } }
}
function linear(weighted = false, axis = "inline") {
  const second = leaf("second", "root", 72, 24)
  if (weighted) second.size[axis] = field({ kind: "fraction", weight: 2 })
  return { candidateId: "candidate-a", constraints: [], nodes: [
    { nodeId: "root", primitive: field({ kind: "Linear", axis, alignment: "center" }),
      children: ["first", "second"], size: { inline: fixed(320), block: fixed(160) },
      gap: field(8), padding: field({ inline: 4, block: 6 }), overflow: overflow("clip") },
    leaf("first", "root"), second,
  ] }
}
function box() {
  const input = linear()
  input.nodes[0].primitive = field({ kind: "Box" })
  input.nodes[0].children = ["first"]
  input.nodes.pop()
  delete input.nodes[0].gap
  return input
}
function overlay() {
  const input = linear()
  input.nodes[0].primitive = field({ kind: "Overlay", layerOrder: ["first", "second"] })
  delete input.nodes[0].gap
  delete input.nodes[0].padding
  input.nodes[2].anchor = { targetId: "root", edge: "inline-start", insets: { inline: 5, block: 7 } }
  return input
}
function grid(equal = false) {
  const input = linear()
  input.nodes[0].primitive = field({ kind: "UniformGrid", columns: 2, rowSizing: equal ? "equal-rows" : "hug-rows" })
  input.nodes[0].children.push("third")
  input.nodes.push(leaf("third", "root", 30, 18))
  return input
}
function defaultDeclaration(input, target) {
  return input.responsive !== undefined || input.nodes.some(n => ["Box","Overlay","UniformGrid"].includes(n.primitive?.value?.kind))
    ? typedDeclaration(input, target) : declaration(target)
}
function lower(representative, target, extra = {}) {
  return lowerLayoutArtifact({ representative, target, declaration: defaultDeclaration(representative, target), ...extra })
}
function audit(representative, target, lowering, extra = {}) {
  return auditLayoutArtifact({ representative, target, declaration: defaultDeclaration(representative, target), lowering, ...extra })
}
function success(input, target, extra = {}) {
  const lowering = lower(input, target, extra)
  assert.equal(lowering.status, "pass", target + ": " + JSON.stringify(lowering))
  assert.equal(audit(input, target, lowering, extra).status, "pass", target + ": " + JSON.stringify(audit(input, target, lowering, extra)))
  return lowering
}
function rejectMutation(input, target, mutate, extra = {}) {
  const lowering = success(input, target, extra)
  const source = mutate(lowering.source)
  assert.notEqual(source, lowering.source, target + ": mutation must change actual source")
  const result = audit(input, target, { ...lowering, source }, extra)
  assert.equal(result.status, "violated", target + ": " + JSON.stringify(result))
}

for (const target of targets) {
  test(target + ": deterministic actual target syntax for all primitives", () => {
    for (const input of [linear(), linear(false, "block"), box(), overlay(), grid(), grid(true)]) {
      const before = structuredClone(input)
      const lowering = success(input, target)
      assert.deepEqual(lowering, lower(input, target))
      assert.deepEqual(input, before)
      assert.equal(lowering.traceMap.length, input.nodes.length)
      assert.equal(new Set(lowering.traceMap.map((item) => item.nodeId)).size, input.nodes.length)
    }
  })
  test(target + ": rejects actual gap/size/padding/alignment mutations with unchanged markers/sidecar", () => {
    const pairs = {
      web: [["gap:8px", "gap:9px"], ["width:40px", "width:41px"], ["padding:3px 2px", "padding:4px 2px"], ["align-items:center", "align-items:end"]],
      compose: [["spacedBy(8.dp)", "spacedBy(9.dp)"], [".width(40.dp)", ".width(41.dp)"], ["vertical = 3.dp", "vertical = 4.dp"], ["Alignment.CenterVertically", "Alignment.Bottom"]],
      swiftui: [["spacing: 8", "spacing: 9"], ["width: 40", "width: 41"], [".vertical, 3", ".vertical, 4"], ["alignment: .center", "alignment: .bottom"]],
      flutter: [["spacing: 8", "spacing: 9"], ["width: 40", "width: 41"], ["vertical: 3", "vertical: 4"], ["CrossAxisAlignment.center", "CrossAxisAlignment.end"]],
    }
    for (const [oldText, replacement] of pairs[target]) rejectMutation(linear(), target, (source) => source.replace(oldText, replacement))
  })
  test(target + ": exact-once markers and hierarchy/order are independently checked", () => {
    const marker = target === "web" ? 'data-uiir-layout-node="first"' : "// uiir-layout-node:first"
    rejectMutation(linear(), target, (source) => source.replace(marker, ""))
    rejectMutation(linear(), target, (source) => source.replace(marker, marker + marker))
    const sameSize = linear()
    sameSize.nodes[2].size = structuredClone(sameSize.nodes[1].size)
    rejectMutation(sameSize, target, (source) => source.replaceAll("first", "__temp__").replaceAll("second", "first").replaceAll("__temp__", "second"))
    const wrongParent = box()
    const lowering = success(wrongParent, target)
    const expected = structuredClone(wrongParent)
    expected.nodes[1].parentId = "absent"
    assert.equal(audit(expected, target, lowering).status, "violated")
  })
  test(target + ": consumes all source and rejects extra syntax/attributes/modifiers", () => {
    const additions = {
      web: (s) => s.replace("<div", '<div onclick="bad()"'),
      compose: (s) => s.replace("Modifier", "Modifier.rotate(90f)"),
      swiftui: (s) => s + "\n.rotationEffect(.degrees(90))",
      flutter: (s) => s.replace("Row(", "UiirFakeLayout("),
    }
    rejectMutation(linear(), target, additions[target])
    rejectMutation(linear(), target, (s) => s + "\nUnexpected()")
    rejectMutation(linear(), target, (s) => "// ignored extra\n" + s)
  })
  test(target + ": equal-row and hug-row policies have actual-source mutations", () => {
    for (const equal of [false, true]) {
      const pair = {
        web: equal ? ["grid-template-rows:repeat(2,minmax(0,1fr))", "grid-auto-rows:max-content"] : ["grid-auto-rows:max-content", "grid-template-rows:repeat(2,minmax(0,1fr))"],
        compose: [".height(" + (equal ? 73 : 24) + ".dp)", ".height(70.dp)"],
        swiftui: ["height: " + (equal ? 73 : 24) + ", alignment: .topLeading)", "height: 70, alignment: .topLeading)"],
        flutter: ["SizedBox(height: " + (equal ? 73 : 24) + ", child: Align", "SizedBox(height: 70, child: Align"],
      }[target]
      rejectMutation(grid(equal), target, (source) => source.replace(...pair))
    }
  })
  test(target + ": source-only reparenting, detached markers and same-size layers fail", () => {
    const input = linear()
    input.nodes[1].primitive = field({ kind: "Box" })
    input.nodes[1].padding = field({ inline: 0, block: 0 })
    input.nodes[1].overflow = overflow()
    const moved = structuredClone(input)
    moved.nodes[0].children = ["first"]
    moved.nodes[1].children = ["second"]
    moved.nodes[2].parentId = "first"
    const changedSource = lower(moved, target)
    assert.equal(changedSource.status, "pass")
    rejectMutation(input, target, () => changedSource.source)
    const detached = target === "web" ? '<!-- data-uiir-layout-node="first" -->' : "// uiir-layout-node:first"
    rejectMutation(linear(), target, (source) => source + "\n" + detached)
    if (target === "web") rejectMutation(linear(), target, (source) => source.replace(/<div data-uiir-layout-node="first"[^>]*><\/div>/, '<!-- data-uiir-layout-node="first" -->'))
    const layers = overlay()
    layers.nodes[2].size = structuredClone(layers.nodes[1].size)
    delete layers.nodes[2].anchor
    rejectMutation(layers, target, (source) => source.replaceAll("first", "__temp__").replaceAll("second", "first").replaceAll("__temp__", "second"))
  })
  test(target + ": actual grid tracks/row policy and anchors/layers cannot be metadata echoes", () => {
    const tracks = {
      web: ["repeat(2,minmax(0,1fr))", "repeat(2,1fr)"],
      compose: ["Modifier.weight(1f)", "Modifier.weight(2f)"],
      swiftui: [".frame(width: 154,", ".frame(width: 155,"],
      flutter: ["Expanded(flex: 1", "Expanded(flex: 2"],
    }
    rejectMutation(grid(), target, (s) => s.replace(...tracks[target]))
    const anchors = {
      web: ["left:5px", "left:6px"],
      compose: [".offset(x = 5.dp", ".offset(x = 6.dp"],
      swiftui: [".offset(x: 5", ".offset(x: 6"],
      flutter: ["left: 5", "left: 6"],
    }
    rejectMutation(overlay(), target, (s) => s.replace(...anchors[target]))
  })
}
test("remaining-space weights use actual flex/weight mapping; SwiftUI weights fail closed", () => {
  for (const target of ["web", "compose", "flutter"]) {
    const pairs = { web: ["flex:2 1 0px", "flex:3 1 0px"], compose: [".weight(2f)", ".weight(3f)"], flutter: ["Expanded(flex: 2", "Expanded(flex: 3"] }
    rejectMutation(linear(true), target, (s) => s.replace(...pairs[target]))
  }
  assert.equal(lower(linear(true), "swiftui").status, "unsupported")
})
test("unsupported forms cannot be authorized by a fabricated supported declaration", () => {
  for (const target of targets) {
    const boundedFraction = linear(true)
    boundedFraction.nodes[2].size.inline.value.minLu = 100
    assert.equal(lower(boundedFraction, target).status, "unsupported")
    const scroll = box()
    scroll.nodes[0].overflow.inline = field("scroll")
    if (target === "web") success(scroll, target)
    else assert.equal(lower(scroll, target).status, "unsupported")
    const unknown = linear()
    unknown.nodes[0].primitive.value.unknownFeature = true
    assert.equal(lower(unknown, target).status, "unsupported")
    const stale = success(linear(), target)
    assert.equal(audit(unknown, target, stale).status, "violated")
  }
})
test("Responsive requires bound environment and explicit interval/selected-variant path mapping", () => {
  const input = linear()
  input.responsive = { variants: [
    { id: "compact", minInlineLu: 0, maxInlineLu: 400 },
    { id: "wide", minInlineLu: 400, maxInlineLu: 900, inclusiveMax: true },
  ] }
  for (const target of targets) {
    assert.equal(lower(input, target).status, "unsupported")
    const extra = { environment: { id: "e", viewportLu: { inline: 400, block: 640 } } }
    const lowering = success(input, target, extra)
    assert.equal(lowering.variantId, "wide")
    assert.equal(audit(input, target, { ...lowering, variantId: "compact" }, extra).status, "violated")
    rejectMutation(input, target, (s) => s.replace("wide", "compact"), extra)
    const bad = structuredClone(input)
    bad.responsive.variants[1].minInlineLu = 300
    assert.equal(lower(bad, target, extra).status, "unsupported")
    bad.responsive.variants[1].minInlineLu = 500
    assert.equal(lower(bad, target, extra).status, "unsupported")
    bad.responsive.variants[1].nodes = []
    assert.equal(lower(bad, target, extra).status, "unsupported")
  }
})
test("gap-drop degradation checks actual O_degraded, exact losses, and independently bound cumulative budget", () => {
  const input = linear()
  const capability = { status: "degraded", declarationVerdict: "pass", loweringRule: "restricted-layout-no-gap-v1",
    obligations: ["size-policy", "ordered", "gap", "alignment"], degradedObligations: ["size-policy", "ordered", "alignment"],
    losses: [{ id: "gap-drop", field: "gap", amount: 8, allowed: true }] }
  for (const target of targets) {
    const extra = { declaration: { ...capability, target }, lossBudget: { "gap-drop": 8 } }
    assert.equal(lower(input, target, { declaration: extra.declaration }).status, "unsupported")
    const lowering = success(input, target, extra)
    assert.equal(lowering.losses[0].amount, 8)
    const gap = { web: ["gap:0px", "gap:1px"], compose: ["spacedBy(0.dp)", "spacedBy(1.dp)"], swiftui: ["spacing: 0", "spacing: 1"], flutter: ["spacing: 0", "spacing: 1"] }
    rejectMutation(input, target, (s) => s.replace(...gap[target]), extra)
    assert.equal(audit(input, target, lowering, { ...extra, lossBudget: { "gap-drop": 7 } }).status, "violated")
    assert.equal(audit(input, target, { ...lowering, losses: [] }, extra).status, "violated")
    assert.equal(audit(input, target, { ...lowering, degradedObligations: [] }, extra).status, "violated")
    assert.equal(audit(input, target, { ...lowering, obligations: [] }, extra).status, "violated")
    assert.equal(audit(input, target, { ...lowering, losses: [{ ...lowering.losses[0], amount: 7 }] }, extra).status, "violated")
    assert.equal(audit(input, target, lowering, { ...extra, lossBudget: {} }).status, "violated")
    assert.equal(audit(input, target, lowering, { ...extra, declaration: { ...extra.declaration, losses: [] } }).status, "violated")
    assert.equal(lower(input, target, { ...extra, declaration: { ...extra.declaration, degradedObligations: [] } }).status, "unsupported")
    assert.equal(lower(input, target, { ...extra, declaration: { ...extra.declaration, losses: [] } }).status, "unsupported")
  }
})
test("sidecar is non-authoritative and cannot forgive source mutations", () => {
  const input = linear()
  for (const target of targets) {
    const lowering = success(input, target)
    assert.equal(audit(input, target, { ...lowering, traceMap: [] }).status, "pass")
    rejectMutation(input, target, (s) => s.replaceAll("first", "forged"))
  }
})
test("real adapters integrate with frozen orchestrator; Native stops at static pass", async () => {
  const input = linear()
  const view = createLayoutView({ environments: [{ id: "e", viewportLu: { inline: 320, block: 640 } }], candidates: [input] })
  const result = await verifyLayoutProjection(view, {
    capabilityInput: () => ({ target: "compose", adapterVersion: "test-v1", primitive: "Linear",
      parameterSet: ["axis:inline"], environmentCondition: "finite",
      contract: { version: "uiir.layout-capability.v1", entries: [{
        target: "compose", adapterVersion: "test-v1", primitive: "Linear", parameterSet: ["axis:inline"],
        environmentCondition: "finite", status: "supported", loweringRule: "restricted-layout-v1",
        obligations: ["size-policy", "ordered", "gap", "alignment"],
      }] }, lossBudget: {} }),
    lower: lowerLayoutArtifact, audit: auditLayoutArtifact,
  }, { target: "compose" })
  assert.equal(result.artifact.status, "pass", JSON.stringify(result.artifact))
  assert.equal(result.runtime.status, "unavailable")
  assert.equal(result.aggregate, "static-pass; runtime=unavailable")
})

for (const target of targets) {
  test(target + ": stale source cannot approve unsupported IR, explicit constraints, or fabricated declarations", () => {
    const input = linear(), stale = success(input, target)
    const mutations = [
      (r) => { r.constraints = [{ kind: "unknown-explicit-constraint", state: "explicit" }] },
      (r) => { r.nodes[0].constraints = [{ kind: "alignment", value: "baseline" }] },
      (r) => { r.nodes[1].size.inline.value = { kind: "fill" } },
      (r) => { r.nodes[1].size.inline.value.minLu = 100 },
      (r) => { r.nodes[0].overflow.inline = field("scroll") },
      (r) => { r.nodes[0].primitive.value.axis = "diagonal" },
      (r) => { r.nodes[0].padding.value.inline = 321 },
      (r) => { r.nodes[0].futureFeature = true },
      (r) => { r.nodes[1].padding = field({ inline: 0, block: 0 }) },
    ]
    for (const mutate of mutations) {
      const changed = structuredClone(input); mutate(changed)
      assert.equal(audit(changed, target, stale).status, "violated", mutate.toString())
    }
    assert.equal(audit(input, target, stale, { declaration: declaration(target, { unknownCondition: true }) }).status, "violated")
    assert.equal(audit(input, target, { ...stale, obligations: undefined }).status, "violated")
  })
  test(target + ": padding, overflow, nested subtrees and field metadata are auditable", () => {
    const input = box()
    input.nodes[0].size.inline.ambiguityGroupId = "resolved-group"
    success(input, target)
    const changes = { web: ["overflow-x:clip", "overflow-x:visible"], compose: [".clipToBounds()", ""], swiftui: [".clipped()", ""], flutter: ["ClipRect(child:", "UnknownClip(child:"] }
    rejectMutation(input, target, (s) => s.replace(...changes[target]))
    const nested = linear()
    nested.nodes[1].primitive = field({ kind: "Box" })
    nested.nodes[1].padding = field({ inline: 0, block: 0 })
    nested.nodes[1].overflow = overflow()
    nested.nodes[1].children = ["third"]
    nested.nodes.push(leaf("third", "first", 10, 10))
    success(nested, target)
    const identical = success(nested, target)
    assert.equal(audit(nested, target, { ...identical, source: identical.source.replace(/\n/g, "\r\n") }).status, "pass")
  })
  test(target + ": responsive audits every actual interval, boundary, environment binding and branch path", () => {
    const input = linear()
    input.responsive = { variants: [
      { id: "compact", minInlineLu: 0, maxInlineLu: 400 },
      { id: "wide", minInlineLu: 400, maxInlineLu: 900, inclusiveMax: true },
    ] }
    for (const width of [0, 399.5, 400, 900]) success(input, target, { environment: { viewportLu: { inline: width, block: 640 } } })
    const extra = { environment: { viewportLu: { inline: 400, block: 640 } } }
    for (const change of [
      (s) => s.replace(/uiirLayoutInline\s*=\s*400(?:\.0)?/, "uiirLayoutInline = 401"),
      (s) => s.replace(/uiirLayoutInline < 400(?:\.0)?/, "uiirLayoutInline < 399"),
      (s) => s.replace("uiirLayoutInline >=", "uiirLayoutInline >"),
      (s) => s.replace("uiirLayoutInline <=", "uiirLayoutInline <"),
      (s) => s.replace('"responsive.variants.0"', '"responsive.variants.1"'),
      (s) => s.replace('"compact"', '"forged"'),
      (s) => target === "web" ? s.replace(/^<script>[\s\S]*?<\/script>\s*/, "") : s.slice(s.indexOf("// uiir-layout-variant:")),
      (s) => s.replace("uiirLayoutPath", "uiirLayoutUnknown"),
      (s) => s.replace(/(uiirLayoutPath[\s\S]*?uiirLayoutInline < )400/, (_, prefix) => prefix + "399"),
      (s) => s.replace(/(const|val|let|double) uiirLayoutInline/, "$1uiirLayoutInline"),
      (s) => s.replace(/;(?:<\/script>)?/, ";Unexpected();"),
    ]) rejectMutation(input, target, change, extra)
    const stale = success(input, target, extra)
    for (const change of [
      (r) => { r.responsive.variants[0].maxInlineLu = 300 },
      (r) => { r.responsive.variants[1].minInlineLu = 300 },
      (r) => { r.responsive.variants[0].inclusiveMax = true },
      (r) => { r.responsive.variants[1].nodes = [] },
      (r) => { r.responsive.variants[1].inclusiveMax = "true" },
    ]) {
      const changed = structuredClone(input); change(changed)
      assert.equal(audit(changed, target, stale, extra).status, "violated")
    }
    assert.equal(audit(input, target, stale, { environment: { viewportLu: { inline: 901 } } }).status, "violated")
  })
}
test("native scalar references cannot hide calls or empty executable blocks", () => {
  rejectMutation(linear(), "compose", (s) => s.replace("Alignment.CenterVertically", "Alignment.CenterVertically {}"))
  rejectMutation(linear(), "flutter", (s) => s.replace("MainAxisSize.max", "MainAxisSize.max {}"))
  rejectMutation(linear(), "swiftui", (s) => s.replace(".topLeading", ".topLeading {}"))
  rejectMutation(linear(), "compose", (s) => s.replace("Alignment.CenterVertically", "Alignment.CenterVertically()"))
  rejectMutation(linear(), "compose", (s) => s.replace("spacedBy(8.dp)", "spacedBy(8.dp, 8.dp)"))
  rejectMutation(linear(), "compose", (s) => s.replace("spacedBy(8.dp)", "spacedBy(8.)"))
})

test("web parser requires a whitespace boundary before every attribute", () => {
  const input = linear(), lowering = success(input, "web")
  const source = lowering.source.replace("<div ", "<div")
  assert.notEqual(source, lowering.source)
  assert.equal(audit(input, "web", { ...lowering, source }).status, "violated")
})
for (const target of targets) {
  test(target + ": real capability resolver preserves original obligations and drops exactly gap", () => {
    const input = linear(), lossBudget = { "gap-drop": 8 }
    const original = ["size-policy", "ordered", "gap", "alignment"]
    const effective = ["size-policy", "ordered", "alignment"]
    const entry = { target, adapterVersion: "test-v1", primitive: "Linear", parameterSet: ["axis:inline"],
      environmentCondition: "finite", status: "degraded", loweringRule: "restricted-layout-no-gap-v1",
      obligations: original, degradedObligations: effective,
      losses: [{ id: "gap-drop", field: "gap", amount: 8 }] }
    const resolved = resolveLayoutCapability({ target, adapterVersion: "test-v1", primitive: "Linear", parameterSet: ["axis:inline"],
      environmentCondition: "finite", contract: { version: "uiir.layout-capability.v1", entries: [entry] }, lossBudget })
    assert.equal(resolved.declarationVerdict, "pass")
    const before = structuredClone(resolved)
    const lowering = success(input, target, { declaration: resolved, lossBudget })
    assert.deepEqual(resolved, before)
    assert.deepEqual(resolved.obligations, original)
    assert.deepEqual(lowering.obligations, effective)
    assert.deepEqual(lowering.degradedObligations, effective)
    for (const invalid of [
      { ...resolved, obligations: effective },
      { ...resolved, degradedObligations: ["size-policy", "ordered"] },
      { ...resolved, degradedObligations: original },
      { ...resolved, degradedObligations: ["size-policy", "alignment"] },
    ]) {
      assert.equal(lower(input, target, { declaration: invalid, lossBudget }).status, "unsupported")
      assert.equal(audit(input, target, lowering, { declaration: invalid, lossBudget }).status, "violated")
    }
    assert.equal(lower(input, target, { declaration: resolved, lossBudget: { "gap-drop": 7 } }).status, "unsupported")
  })
  test(target + ": fill is unit remaining-space weight only on a bounded Linear main axis", () => {
    for (const axis of ["inline", "block"]) {
      const input = linear(false, axis)
      input.nodes[2].size[axis] = field({ kind: "fill" })
      if (target === "swiftui") { assert.equal(lower(input, target).status, "unsupported"); continue }
      const pair = { web: ["flex:1 1 0px", "flex:2 1 0px"], compose: [".weight(1f)", ".weight(2f)"], flutter: ["Expanded(flex: 1", "Expanded(flex: 2"] }[target]
      rejectMutation(input, target, source => source.replace(...pair))
    }
    for (const mutate of [
      input => { input.nodes[2].size.block = field({ kind: "fill" }) },
      input => { input.nodes[2].size.inline = field({ kind: "fill" }); input.nodes[0].size.inline = field({ kind: "hug" }) },
      input => { input.nodes[2].size.inline = field({ kind: "fill", minLu: 5 }) },
      input => { input.nodes[2].size.inline = field({ kind: "fill", weight: 2 }) },
    ]) {
      const input = linear(); mutate(input)
      assert.equal(lower(input, target).status, "unsupported")
    }
    const boxInput = box()
    boxInput.nodes[1].size.inline = field({ kind: "fill" })
    assert.equal(lower(boxInput, target).status, "unsupported")
  })
}

for (const [target, before, after] of [
  ["compose", "modifier =", "modifier :"],
  ["swiftui", "spacing: 8", "spacing = 8"],
  ["flutter", "width: 320", "width = 320"],
]) test(target + ": named-argument punctuation must match the target language", () => {
  rejectMutation(linear(), target, source => source.replace(before, after))
})
function weightedGroup(weights, axis) {
  const input = linear(false, axis)
  const fixedSibling = input.nodes[1]
  input.nodes = [input.nodes[0], fixedSibling]
  for (const [index, weight] of weights.entries()) {
    const child = leaf("flex-" + index, "root")
    child.size[axis] = field(weight === "fill" ? { kind: "fill" } : { kind: "fraction", weight })
    input.nodes.push(child)
  }
  input.nodes[0].children = input.nodes.slice(1).map(node => node.nodeId)
  return input
}
for (const axis of ["inline", "block"]) {
  test("Web " + axis + ": lowerer rejects undersummed or nonfinite weight groups", () => {
    for (const weights of [[0.5], [0.2, 0.3], [Number.MAX_VALUE, Number.MAX_VALUE]]) {
      const result = lower(weightedGroup(weights, axis), "web")
      assert.equal(result.status, "unsupported", JSON.stringify({ weights, result }))
    }
  })
  test("Web " + axis + ": independent audit rejects stale and matching fabricated weight groups", () => {
    for (const weights of [[0.5], [0.2, 0.3], [Number.MAX_VALUE, Number.MAX_VALUE]]) {
      const input = weightedGroup(weights, axis)
      const valid = success(weightedGroup(weights.map(() => 1), axis), "web")
      assert.equal(audit(input, "web", valid).status, "violated")
      let index = 0
      const source = valid.source.replace(/flex:1 1 0px/g, () => "flex:" + weights[index++] + " 1 0px")
      assert.equal(index, weights.length)
      assert.notEqual(source, valid.source)
      assert.equal(audit(input, "web", { ...valid, source }).status, "violated", JSON.stringify(weights))
    }
  })
  test("Web " + axis + ": group totals preserve valid factors, fill and fixed siblings", () => {
    for (const weights of [[], [0.5, 0.5], [0.25, 2], ["fill"], [0.5, "fill"]]) {
      const input = weightedGroup(weights, axis), before = structuredClone(input)
      const result = success(input, "web")
      assert.deepEqual(input, before)
      const factors = [...result.source.matchAll(/(?:;|\")flex:([0-9.e+-]+) 1 0px/g)].map(match => Number(match[1]))
      assert.deepEqual(factors, weights.map(weight => weight === "fill" ? 1 : weight))
      assert.match(result.source, /data-uiir-layout-node="first"/)
    }
  })
  test("Compose " + axis + ": positive weight groups below one keep their existing mapping", () => {
    for (const weights of [[0.5], [0.2, 0.3]]) {
      const result = success(weightedGroup(weights, axis), "compose")
      for (const weight of weights) assert.ok(result.source.includes(".weight(" + weight + "f)"))
    }
  })
}

// Task5b private contracts: typed declarations cover the actual primitive/constraint families.
function typedDeclaration(input, target = "web", environment = null) {
  const obligations = [...new Set(deriveLayoutObligations({ candidates: [input] }, input.candidateId, environment).map(o => o.kind))]
  return declaration(target, { obligations })
}
function compositeInput(target, degraded = false) {
  const base = { target, adapterVersion: "test-v1", parameterSet: [], environmentCondition: "finite" }
  const entries = [
    { ...base, primitive: "Linear", status: degraded ? "degraded" : "supported",
      loweringRule: degraded ? "restricted-layout-no-gap-v1" : "restricted-layout-v1",
      obligations: ["size-policy", "ordered", "gap", "alignment", "overlap"],
      ...(degraded ? { degradedObligations: ["size-policy", "ordered", "alignment", "overlap"],
        losses: [{ id: "gap-drop", field: "gap", amount: 8 }] } : {}) },
    { ...base, primitive: "Box", status: "supported", loweringRule: "restricted-layout-v1",
      obligations: ["size-policy", "containment", "overflow"] },
  ]
  return { ...base, contract: { version: "uiir.layout-capability.v1", entries },
    evaluations: entries.map(e => ({ primitive: e.primitive })), lossBudget: degraded ? { "gap-drop": 8 } : {} }
}
function compositeTree() {
  const input = linear()
  input.nodes[1].primitive = field({ kind: "Box" })
  input.nodes[1].padding = field({ inline: 0, block: 0 })
  input.nodes[1].overflow = overflow()
  return input
}

test("Task5b review regression: legacy four-family fallback is limited to old Linear trees", () => {
  const legacyFamilies = ["size-policy", "ordered", "gap", "alignment"]
  const cases = [
    { name: "UniformGrid track equality", input: grid(), required: "track-equality" },
    { name: "UniformGrid cell assignment", input: grid(), required: "cell-assignment" },
    { name: "Overlay anchor", input: overlay(), required: "anchor" },
    { name: "Overlay layer order", input: overlay(), required: "layer-order" },
    { name: "Box overflow", input: box(), required: "overflow" },
    { name: "Box containment", input: box(), required: "containment" },
  ]
  const outcomes = []
  for (const { name, input, required } of cases) {
    const actual = new Set(deriveLayoutObligations({ candidates: [input] }, input.candidateId).map(o => o.kind))
    assert.ok(actual.has(required), name + " must be present in actual frozen derivation")
    for (const target of targets) {
      const legacy = declaration(target, { obligations: [...legacyFamilies] })
      const lowered = lower(input, target, { declaration: legacy })
      const typed = lower(input, target, { declaration: typedDeclaration(input, target) })
      const source = typed.status === "pass"
        ? typed.source.replace(/^\/\/ uiir-layout-contract:[^\r\n]*\r?\n/m, "")
          .replace(/ data-uiir-layout-contract="[^"]*"/, "")
        : null
      const legacyArtifact = typed.status === "pass" ? { ...typed, source,
        obligations: [...legacyFamilies], originalObligations: [...legacyFamilies],
        degradedObligations: null, losses: [], cumulativeLosses: [],
        constraints: { candidate: [], nodes: [] } } : lowered
      const audited = audit(input, target, legacyArtifact, { declaration: legacy })
      outcomes.push({ name, target, lower: lowered.status, audit: audited.status })
    }
  }
  assert.deepEqual(outcomes, cases.flatMap(({name}) => targets.map(target => ({name,target,lower:"unsupported",audit:"violated"}))))
})
test("Task5b review regression: four-family legacy Linear lowering remains supported", () => {
  const legacy = declaration("web", { obligations: ["size-policy", "ordered", "gap", "alignment"] })
  success(linear(), "web", { declaration: legacy })
})
test("Task5b review regression: typed Grid, Overlay, and Box reject missing derived families", () => {
  const cases = [
    { input: grid(), missing: "track-equality" }, { input: grid(), missing: "cell-assignment" },
    { input: overlay(), missing: "anchor" }, { input: overlay(), missing: "layer-order" },
    { input: box(), missing: "overflow" }, { input: box(), missing: "containment" },
  ]
  for (const {input,missing} of cases) {
    const derived = deriveLayoutObligations({ candidates: [input] }, input.candidateId).map(o => o.kind)
    const full = typedDeclaration(input,"web")
    assert.ok(derived.includes(missing))
    const incomplete = { ...full, obligations: full.obligations.filter(o => o !== missing) }
    const lowered = lower(input,"web",{declaration:incomplete})
    assert.equal(lowered.status,"unsupported",missing)
    assert.equal(audit(input,"web",lowered,{declaration:incomplete}).status,"violated",missing)
  }
})

test("Task5b contracts: required families follow actual primitives; legacy contracts remain compatible", () => {
  for (const target of targets) for (const input of [box(), overlay(), grid(), linear(), { candidateId: "leaf-only", nodes: [leaf("root", null)] }]) {
    const extra = { declaration: typedDeclaration(input, target) }
    const result = success(input, target, extra)
    assert.deepEqual(result.originalObligations, extra.declaration.obligations)
    for (const family of extra.declaration.obligations) {
      const missing = { ...extra.declaration, obligations: extra.declaration.obligations.filter(o => o !== family) }
      assert.equal(lower(input, target, { declaration: missing }).status, "unsupported", family)
    }
  }
})
test("Task5b contracts: known explicit constraint payloads survive frozen derivation and source audit", () => {
  const input = linear()
  input.constraints = [
    { id: "bounds", kind: "size-bounds", nodeId: "first", axis: "inline", minLu: 10, maxLu: 80 },
    { id: "aspect", kind: "aspect-ratio", nodeId: "first", ratio: 2 },
    { id: "align", kind: "alignment", nodeId: "first", targetId: "root", axis: "block" },
    { id: "anchor", kind: "anchor", nodeId: "first", targetId: "root", edge: "inline-start" },
    { id: "layers", kind: "layer-order", nodeId: "root", childIds: ["first", "second"] },
    { id: "overlap", kind: "overlap", value: { nodeIds: ["first", "second"], allowed: true } },
    { id: "scroll", kind: "scroll-extent", nodeId: "root", axis: "block" },
    { id: "selection", kind: "responsive-selection", variants: ["compact"] },
  ]
  input.nodes[0].constraints = [{ kind: "no-overflow" }]
  const before = structuredClone(input)
  for (const target of targets) {
    const extra = { declaration: typedDeclaration(input, target) }
    const result = success(input, target, extra)
    assert.deepEqual(result.constraints.candidate, input.constraints)
    assert.deepEqual(result.constraints.nodes[0], { nodeId: "root", constraints: input.nodes[0].constraints })
    assert.ok(Object.isFrozen(result.constraints.candidate[0]))
    rejectMutation(input, target, s => s.replace("bounds", "forged-bound"), extra)
    const changed = structuredClone(input); changed.constraints[0].minLu = 11
    assert.equal(audit(changed, target, result, extra).status, "violated")
    for (const mutate of [
      c => { c[0].minLu = 90 }, c => { c[1].ratio = 0 }, c => { c[2].targetId = "absent" },
      c => { c[3].edge = "diagonal" }, c => { c[4].childIds = ["first", "first"] },
      c => { c[5].value.allowed = "true" }, c => { c[6].axis = "diagonal" },
      c => { c[7].variants = [] }, c => { c[0].future = true }, c => { c.push({ kind: "unknown" }) },
    ]) {
      const invalid = structuredClone(input); mutate(invalid.constraints)
      assert.equal(lower(invalid, target, extra).status, "unsupported")
      assert.equal(audit(invalid, target, result, extra).status, "violated")
    }
  }
  assert.deepEqual(input, before)
})
test("Task5b contracts: actual composite resolver output integrates directly with frozen verifier", async () => {
  for (const target of targets) for (const degraded of [false, true]) {
    const input = compositeTree(), capability = compositeInput(target, degraded)
    const resolved = resolveLayoutCapabilities(capability), before = structuredClone(resolved)
    assert.equal(resolved.declarationVerdict, "pass")
    const result = success(input, target, { declaration: resolved })
    assert.deepEqual(result.losses, resolved.losses)
    assert.deepEqual(result.cumulativeLosses, resolved.cumulativeLosses)
    assert.deepEqual(resolved, before)
    const view = createLayoutView({ environments: [{ id: "e", viewportLu: { inline: 320, block: 640 } }], candidates: [input] })
    const verified = await verifyLayoutProjection(view, {
      capabilityInput: () => capability, lower: lowerLayoutArtifact, audit: auditLayoutArtifact,
    }, { target })
    assert.equal(verified.artifact?.status, "pass", JSON.stringify(verified))
    assert.equal(verified.runtime.status, "unavailable")
    assert.equal(verified.aggregate, target === "web" ? "inconclusive" : degraded ? "degraded-static-pass; runtime=unavailable" : "static-pass; runtime=unavailable")
  }
})
test("Task5b contracts: nested decisions, unions and cumulative receipts fail closed on spoofing", () => {
  const input = compositeTree(), good = resolveLayoutCapabilities(compositeInput("web", true))
  const extra = { declaration: good }, original = success(input, "web", extra)
  for (const change of [
    d => { d.evaluations[0].loweringRule = "unknown" },
    d => { d.evaluations[1].status = "unsupported" },
    d => { d.evaluations[0].declarationVerdict = "fail" },
    d => { d.evaluations[1].obligations.push("gap") },
    d => { d.evaluations[0].obligations.push("future") },
    d => { d.evaluations[0].degradedObligations.push("gap") },
    d => { d.losses[0].amount = 7 },
    d => { d.cumulativeLosses[0].amount = 7 },
    d => { d.cumulativeLosses[0].fields = ["size-policy"] },
    d => { d.cumulativeLosses[0].allowed = false },
    d => { d.cumulativeLosses[0].budget = 7 },
    d => { d.evaluations[0].losses[0].allowed = false },
    d => { d.cumulativeLosses = [] },
    d => { d.cumulativeLosses.push(structuredClone(d.cumulativeLosses[0])) },
    d => { d.evaluations[1].obligations = ["size-policy"] },
    d => { d.status = "supported" },
  ]) {
    const invalid = structuredClone(good); change(invalid)
    assert.equal(lower(input, "web", { declaration: invalid }).status, "unsupported", change.toString())
    assert.equal(audit(input, "web", original, { declaration: invalid }).status, "violated", change.toString())
  }
  for (const lossBudget of [{}, { "gap-drop": 7 }, { "gap-drop": 9 }]) {
    assert.equal(lower(input, "web", { ...extra, lossBudget }).status, "unsupported")
    assert.equal(audit(input, "web", original, { ...extra, lossBudget }).status, "violated")
  }
  success(input, "web", { ...extra, lossBudget: { "gap-drop": 8 } })
  rejectMutation(input, "web", s => s.replace("gap-drop", "forged-gap"), extra)
})

function textContent(text = "Read-only text") {
  return field({ kind: "text", text, typography: { id: "body-v1", fontFamily: "Arial", fontSizeLu: 16,
    lineHeightLu: 24, fontWeight: 400, letterSpacingLu: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } })
}
function textLinear() {
  const input = linear(true)
  input.nodes[1].content = textContent('  <hello> & "world" \'quoted\'\n\t end  ')
  input.nodes[1].size = { inline: field({ kind: "hug" }), block: field({ kind: "hug" }) }
  return input
}
function typedExtra(input, target = "web") { return { declaration: typedDeclaration(input, target) } }
test("Task5b Web text: P1 hug with fraction and P3b overflowing content keep intrinsic source", () => {
  for (const width of [320, 20]) {
    const input = textLinear(); input.nodes[0].size.inline = fixed(width)
    const extra = typedExtra(input), result = success(input, "web", extra)
    assert.match(result.source, /width:fit-content/)
    assert.match(result.source, /height:max-content/)
    assert.match(result.source, /flex:2 1 0px/)
    assert.match(result.source, /&lt;hello&gt; &amp; &quot;world&quot; &#39;quoted&#39;&#10;&#9; end/)
    assert.doesNotMatch(result.source, /measuredInline|blockExtent|grid-template-rows/)
    assert.deepEqual(result.textProfiles.map(p => p.nodeId), ["first"])
    assert.match(result.textProfiles[0].contentDigest, /^sha256:[a-f0-9]{64}$/)
    for (const change of [
      s => s.replace("&lt;hello&gt;", "&lt;forged&gt;"), s => s.replace("&#10;&#9;", "&#10;"),
      s => s.replace("  &lt;hello", " &lt;hello"), s => s.replace("font-size:16px", "font-size:17px"),
      s => s.replace("font-family:Arial", "font-family:serif"), s => s.replace("line-height:24px", "line-height:25px"),
      s => s.replace("font-weight:400", "font-weight:700"), s => s.replace("letter-spacing:0px", "letter-spacing:1px"),
      s => s.replace("white-space:pre-wrap", "white-space:normal"), s => s.replace("overflow-wrap:anywhere", "overflow-wrap:normal"),
      s => s.replace("body-v1", "forged-v1"), s => s.replace("&lt;hello&gt;", "<span>hello</span>"),
      s => s.replace("box-sizing:border-box", "box-sizing:border-box;min-width:0px"),
    ]) rejectMutation(input, "web", change, extra)
    assert.equal(audit(input, "web", { ...result, traceMap: [] }, extra).status, "pass")
  }
})
test("Task5b Web text: P5 grid uses bounded intrinsic cells and no guessed row dimensions", () => {
  const input = grid(); input.nodes[0].size.block = field({ kind: "hug" })
  for (const [i,n] of input.nodes.slice(1).entries()) {
    n.content = textContent(["short", "multiple lines of long words wrap inside the allocated equal column", "a\nb\nc"][i])
    n.size = { inline: field({ kind: "hug" }), block: field({ kind: "hug" }) }
  }
  const extra = typedExtra(input), before = structuredClone(input), result = success(input, "web", extra)
  assert.match(result.source, /grid-auto-rows:max-content/)
  assert.match(result.source, /repeat\(2,minmax\(0,1fr\)\)/)
  assert.equal((result.source.match(/width:fit-content/g) ?? []).length, 3)
  assert.equal((result.source.match(/height:max-content/g) ?? []).length, 4)
  assert.deepEqual(input, before)
  rejectMutation(input, "web", s => s.replace("width:fit-content", "width:max-content"), extra)
  rejectMutation(input, "web", s => s.replace("grid-auto-rows:max-content", "grid-auto-rows:24px"), extra)
})
test("Task5b Web text: every Unicode/space identity is explicit; invalid content and Native fail closed", () => {
  for (const text of ["", " ", "a\r\nb\rc\td\n", "😀中文 &amp; <script> \" '"]) {
    const input = textLinear(); input.nodes[1].content.value.text = text
    success(input, "web", typedExtra(input))
  }
  for (const mutate of [
    n => { n.content.state = "unknown" }, n => { delete n.content.value.typography.fontSizeLu },
    n => { n.content.value.kind = "html" }, n => { n.content.value.typography.fontFamily = "url(https://example.invalid)" },
    n => { n.content.value.typography.whiteSpace = "inherit" }, n => { n.content.value.typography.fontWeight = 450 },
    n => { n.content.value.typography.lineHeightLu = 0 }, n => { n.content.value.typography.style = "color:red" },
    n => { n.content.value.text = "nul\0text" }, n => { n.content.value.text = "\ud800" },
    n => { n.content.value.text = 1 }, n => { delete n.content },
  ]) {
    const input = textLinear(); mutate(input.nodes[1])
    assert.equal(lower(input, "web", typedExtra(input)).status, "unsupported", mutate.toString())
  }
  for (const target of targets.slice(1)) {
    const input = textLinear(); assert.equal(lower(input, target, typedExtra(input, target)).status, "unsupported")
    input.nodes[1].size = { inline: fixed(40), block: fixed(20) }
    assert.equal(lower(input, target, typedExtra(input, target)).status, "unsupported")
  }
})
test("Task5b Web clamps: P2 min/max map actual CSS once with independent source audits", () => {
  for (const axis of ["inline", "block"]) {
    const input = weightedGroup([1, 2], axis)
    input.nodes[2].size[axis].value.minLu = 30
    input.nodes[2].size[axis].value.maxLu = 80
    input.nodes[3].size[axis].value.maxLu = 90
    input.nodes[1].size[axis].value.minLu = 10
    input.nodes[1].size[axis].value.maxLu = 50
    const name = axis === "inline" ? "width" : "height", extra = typedExtra(input)
    const result = success(input, "web", extra)
    for (const [from,to] of [["min-"+name+":30px", "min-"+name+":31px"], ["max-"+name+":80px", "max-"+name+":81px"]])
      rejectMutation(input, "web", s => s.replace(from,to), extra)
    for (const tag of result.source.matchAll(/style="([^"]*)"/g)) {
      const names = tag[1].split(";").map(x => x.split(":")[0])
      assert.equal(new Set(names).size,names.length)
    }
    const invalid = structuredClone(input); invalid.nodes[2].size[axis].value.maxLu = 29
    assert.equal(lower(invalid,"web",extra).status,"unsupported")
    for (const target of targets.slice(1)) assert.equal(lower(input,target,typedExtra(input,target)).status,"unsupported")
  }
})
test("Task5b Web overflow: P8 axis policies and bounded scroll refuse unbounded weight dependencies", () => {
  for (const axis of ["inline", "block"]) {
    const input = linear(false, axis), other = axis === "inline" ? "block" : "inline"
    input.nodes[0].overflow[axis] = field("scroll")
    input.nodes[0].overflow[other] = field("clip")
    input.nodes[1].size[axis] = fixed(900)
    const extra = typedExtra(input), result = success(input,"web",extra)
    assert.match(result.source,new RegExp("overflow-"+(axis === "inline" ? "x" : "y")+":scroll"))
    assert.match(result.source,new RegExp("overflow-"+(axis === "inline" ? "y" : "x")+":clip"))
    rejectMutation(input,"web",s => s.replace(":scroll",":visible"),extra)
    input.nodes[2].size[axis] = field({kind:"fill"})
    assert.equal(lower(input,"web",typedExtra(input)).status,"unsupported")
    input.nodes[2].size[axis] = field({kind:"fraction",weight:1})
    assert.equal(lower(input,"web",typedExtra(input)).status,"unsupported")
    for (const target of targets.slice(1)) assert.equal(lower(input,target,typedExtra(input,target)).status,"unsupported")
  }
  const hug = textLinear(); hug.nodes[0].size.inline = field({kind:"hug"})
  assert.equal(lower(hug,"web",typedExtra(hug)).status,"unsupported")
})

test("Task5b Web anchors: finite logical edges map exact offsets and nested overlay positioning once", () => {
  const input = overlay(); input.nodes[1].primitive = field({kind:"Box"}); input.nodes[1].padding=field({inline:0,block:0}); input.nodes[1].overflow=overflow(); input.nodes[1].children=["nested"];
  input.nodes[2].anchor.edge="block-start-inline-end"; input.nodes[2].anchor.insets={inline:5,block:7};
  input.nodes.push({nodeId:"nested",parentId:"first",primitive:field({kind:"Overlay",layerOrder:["nested-leaf"]}),children:["nested-leaf"],size:{inline:fixed(50),block:fixed(30)},overflow:overflow()});
  input.nodes.push({...leaf("nested-leaf","nested"),anchor:{targetId:"nested",edge:"block-end-inline-start",insets:{inline:2,block:3}}});
  input.nodes[0].primitive.value.layerOrder=["first","second"];
  input.nodes[0].children=["first","second"];
  const extra=typedExtra(input), result=success(input,"web",extra);
  assert.equal((result.source.match(/position:/g)??[]).length,input.nodes.length);
  assert.match(result.source,/position:absolute;right:5px;top:7px/);
  assert.match(result.source,/position:absolute;left:2px;bottom:3px/);
  rejectMutation(input,"web",s=>s.replace("right:5px","left:5px"),extra);
  rejectMutation(input,"web",s=>s.replace("bottom:3px","top:3px"),extra);
  rejectMutation(input,"web",s=>s.replace("z-index:1","z-index:0"),extra);
  for (const edge of ["top-right","inline-center","block-middle"]) {
    const invalid=structuredClone(input);invalid.nodes.at(-1).anchor.edge=edge;
    assert.equal(lower(invalid,"web",typedExtra(invalid)).status,"unsupported");
  }
  for (const target of targets.slice(1)) assert.equal(lower(input,target,typedExtra(input,target)).status,"unsupported");
});
test("Task5b source contract: candidate/node constraint mutations are source-audited independent of markers", () => {
  const input=linear();input.constraints=[{id:"bounds",kind:"size-bounds",nodeId:"first",axis:"inline",minLu:10,maxLu:80}];
  input.nodes[0].constraints=[{kind:"no-overflow",axis:"block"}];
  const extra=typedExtra(input), result=success(input,"web",extra);
  assert.match(result.source,/uiir-layout-contract/);
  rejectMutation(input,"web",s=>s.replace("10","11"),extra);
  rejectMutation(input,"web",s=>s.replace("no-overflow","unknown"),extra);
  for(const target of targets.slice(1)) {
    const native=success(input,target,{declaration:typedDeclaration(input,target)});
    assert.ok(native.source.includes("uiir-layout-contract"));
    rejectMutation(input,target,s=>s.replace("maxLu", "future"),{declaration:typedDeclaration(input,target)});
  }
});

test("Task6 handoff seam: text profile identities are available before lowering and match artifact receipt", () => {
  const describeLayoutTextContent=textLowering.describeLayoutTextContent
  assert.equal(typeof describeLayoutTextContent,"function")
  const input=textLinear(), node=input.nodes[1], described=describeLayoutTextContent(node)
  assert.equal(described.status,"available")
  assert.equal(Object.isFrozen(described.content),true)
  assert.equal(Object.isFrozen(described.content.typography),true)
  assert.equal(described.contentDigest,success(input,"web",typedExtra(input)).textProfiles[0].contentDigest)
  assert.equal(described.styleDigest,success(input,"web",typedExtra(input)).textProfiles[0].styleDigest)
  assert.equal(describeLayoutTextContent({...node,nodeId:"bad id"}).status,"unsupported")
});

// Final review regressions: independently exercise producer rejection and forged-source audit rejection.
function equalRowBoundary(blockLu, childBlockLu) {
  const input = grid(true)
  input.nodes[0].size = { inline: fixed(100), block: fixed(blockLu) }
  input.nodes[0].gap = field(20)
  input.nodes[0].padding = field({ inline: 0, block: 0 })
  for (const node of input.nodes.slice(1)) node.size = { inline: fixed(10), block: fixed(childBlockLu) }
  return input
}
test("Task5b final review: Web equal rows reject negative track height in lowerer and independent audit", () => {
  const invalid = equalRowBoundary(10, 1), valid = equalRowBoundary(106, 1)
  const extra = typedExtra(invalid), baseline = success(valid, "web", typedExtra(valid))
  const source = baseline.source.replace("height:106px", "height:10px")
  assert.notEqual(source, baseline.source)
  const outcomes = { lower: lower(invalid, "web", extra).status,
    audit: audit(invalid, "web", { ...baseline, source }, extra).status }
  assert.deepEqual(outcomes, { lower: "unsupported", audit: "violated" })
  success(equalRowBoundary(20, 0), "web", typedExtra(equalRowBoundary(20, 0)))
})
test("Task5b final review: Web equal rows reject a fixed cell exceeding its positive row allocation", () => {
  const invalid = equalRowBoundary(106, 1), valid = structuredClone(invalid)
  invalid.nodes[1].size.block = fixed(60)
  assert.equal((106 - 20) / 2, 43)
  const extra = typedExtra(invalid), baseline = success(valid, "web", typedExtra(valid))
  const source = baseline.source.replace("height:1px", "height:60px")
  assert.notEqual(source, baseline.source)
  assert.deepEqual({ lower: lower(invalid, "web", extra).status,
    audit: audit(invalid, "web", { ...baseline, source }, extra).status }, { lower: "unsupported", audit: "violated" })
  success(equalRowBoundary(106, 43), "web", typedExtra(equalRowBoundary(106, 43)))
})
function sourceConstraintPayload(source, target, kind, ratio) {
  const quote = target === "web" ? "&quot;" : '"'
  const scalar = quote + "kind" + quote + ":" + quote + "aspect-ratio" + quote
  const array = quote + "kind" + quote + ":[" + quote + kind + quote + "]"
  return source.replace(scalar, array).replace(quote + "ratio" + quote + ":1", quote + "ratio" + quote + ":" + ratio)
}
test("Task5b final review: constraint kind arrays never coerce into supported candidate/node discriminators", () => {
  const outcomes = [], expected = []
  for (const scope of ["candidate", "node"]) for (const target of targets) {
    const valid = linear(), constraints = [{ kind: "aspect-ratio", nodeId: "root", ratio: 1 }]
    if (scope === "candidate") valid.constraints = constraints
    else valid.nodes[0].constraints = constraints
    const invalid = structuredClone(valid)
    const payload = scope === "candidate" ? invalid.constraints[0] : invalid.nodes[0].constraints[0]
    payload.kind = ["aspect-ratio"]; payload.ratio = 0
    const extra = typedExtra(invalid, target), baseline = success(valid, target, typedExtra(valid, target))
    const source = sourceConstraintPayload(baseline.source, target, "aspect-ratio", 0)
    assert.notEqual(source, baseline.source)
    const receipt = { candidate: invalid.constraints, nodes: invalid.nodes.filter(n => n.constraints !== undefined)
      .map(n => ({ nodeId: n.nodeId, constraints: n.constraints })) }
    outcomes.push({ scope, target, lower: lower(invalid, target, extra).status,
      audit: audit(invalid, target, { ...baseline, source, constraints: receipt }, extra).status })
    expected.push({ scope, target, lower: "unsupported", audit: "violated" })
    for (const kind of [[], 0, null, {}, true, ""]) {
      const malformed = structuredClone(invalid)
      const c = scope === "candidate" ? malformed.constraints[0] : malformed.nodes[0].constraints[0]
      c.kind = kind
      assert.equal(lower(malformed, target, typedExtra(malformed, target)).status, "unsupported")
    }
  }
  assert.deepEqual(outcomes, expected)
})
test("Task5b final review: primitive kind arrays fail closed across Web and Native without string coercion", () => {
  const outcomes = [], expected = []
  for (const target of targets) {
    const valid = { candidateId: "kind-array", constraints: [], nodes: [{ ...leaf("root", null), overflow: overflow() }] }
    const invalid = structuredClone(valid); invalid.nodes[0].primitive.value.kind = ["Leaf"]
    const extra = typedExtra(invalid, target), baseline = success(valid, target, typedExtra(valid, target))
    let source = baseline.source
    if (target === "swiftui") source = source.replace("Color.clear", "ZStack(alignment: .topLeading) {\n\n}")
    if (target === "flutter") source = source.replace("SizedBox.shrink()", "Stack(alignment: Alignment.topLeft, fit: StackFit.loose, clipBehavior: Clip.none, children: [\n\n])")
    outcomes.push({ target, lower: lower(invalid, target, extra).status,
      audit: audit(invalid, target, { ...baseline, source }, extra).status })
    expected.push({ target, lower: "unsupported", audit: "violated" })
    for (const kind of [[], 0, null, {}, true, ""]) {
      const malformed = structuredClone(invalid); malformed.nodes[0].primitive.value.kind = kind
      assert.equal(lower(malformed, target, typedExtra(malformed, target)).status, "unsupported")
    }
  }
  assert.deepEqual(outcomes, expected)
})
test("Task5b final review: HTML raw CR is rejected while entity-decoded CR preserves declared text", () => {
  const input = textLinear(); input.nodes[1].content.value.text = "a\rb"
  const extra = typedExtra(input), result = success(input, "web", extra)
  assert.ok(result.source.includes("a&#13;b"))
  const source = result.source.replace("a&#13;b", "a\rb")
  assert.notEqual(source, result.source)
  assert.equal(audit(input, "web", { ...result, source }, extra).status, "violated")
})

function repeatedGapApprovals(target, budget = 16) {
  const input = compositeInput(target, true)
  const linear = input.contract.entries[0], box = input.contract.entries[1]
  input.contract.entries = [
    { ...structuredClone(linear), environmentCondition: "env-a" },
    { ...structuredClone(linear), environmentCondition: "env-b" }, box,
  ]
  input.evaluations = [
    { primitive: "Linear", environmentCondition: "env-a" },
    { primitive: "Linear", environmentCondition: "env-b" }, { primitive: "Box" },
  ]
  input.lossBudget = { "gap-drop": budget }
  return input
}
test("Task5b final review: identical environment gap approvals charge cumulative budget and integrate frozen verifier", async () => {
  for (const target of targets) {
    const input = compositeTree(), capability = repeatedGapApprovals(target)
    const resolved = resolveLayoutCapabilities(capability), before = structuredClone(resolved)
    assert.equal(resolved.declarationVerdict, "pass")
    assert.deepEqual(resolved.cumulativeLosses, [{id:"gap-drop",amount:16,fields:["gap","gap"],allowed:true,budget:16}])
    const result = success(input,target,{declaration:resolved})
    assert.deepEqual(result.losses,resolved.losses)
    assert.deepEqual(result.cumulativeLosses,resolved.cumulativeLosses)
    assert.deepEqual(resolved,before)
    const view = createLayoutView({environments:[{id:"env-a",viewportLu:{inline:320,block:640}},
      {id:"env-b",viewportLu:{inline:640,block:640}}],candidates:[input]})
    const verified = await verifyLayoutProjection(view,{
      capabilityInput:()=>capability,lower:lowerLayoutArtifact,audit:auditLayoutArtifact,
    },{target})
    assert.equal(verified.artifact?.status,"pass",JSON.stringify(verified))
    assert.deepEqual(verified.declaration.evaluations,resolved.evaluations)
    assert.deepEqual(verified.declaration.losses,resolved.losses)
    assert.deepEqual(verified.declaration.cumulativeLosses,resolved.cumulativeLosses)
    assert.equal(verified.runtime.status,"unavailable")
    const refused = await verifyLayoutProjection(view,{
      capabilityInput:()=>repeatedGapApprovals(target,15),
      lower:()=>assert.fail("over-budget must not lower"),audit:()=>assert.fail("over-budget must not audit"),
    },{target})
    assert.equal(refused.declaration.declarationVerdict,"fail")
    assert.equal(refused.declaration.reason,"loss-budget-exceeded")
    assert.equal(refused.artifact,null)
    for (const mutate of [
      d=>{d.cumulativeLosses[0].amount=8}, d=>{d.cumulativeLosses[0].fields=["gap"]},
      d=>{d.cumulativeLosses[0].budget=15}, d=>{d.evaluations[1].losses[0].amount=7;d.losses[1].amount=7;d.cumulativeLosses[0].amount=15},
      d=>{d.evaluations[1].loweringRule="different-rule"},
    ]) {
      const changed=structuredClone(resolved);mutate(changed)
      assert.equal(lower(input,target,{declaration:changed}).status,"unsupported",mutate.toString())
      assert.equal(audit(input,target,result,{declaration:changed}).status,"violated",mutate.toString())
    }
    const pair = {web:["gap:0px","gap:1px"],compose:["spacedBy(0.dp)","spacedBy(1.dp)"],
      swiftui:["spacing: 0","spacing: 1"],flutter:["spacing: 0","spacing: 1"]}[target]
    rejectMutation(input,target,source=>source.replace(...pair),{declaration:resolved})
  }
})
