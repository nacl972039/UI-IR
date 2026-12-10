import test from "node:test"
import assert from "node:assert/strict"
import {
  phase2aAuthoritativeObligations,
  phase2aCheckL0,
  phase2aCheckR2b,
  phase2aCreateGuardBaseline,
  phase2aDigestSourceFiles,
  phase2aStateFingerprint,
} from "../src/layout-phase2a/guards.js"
import { phase2aComputeScope } from "../src/layout-phase2a/scope.js"
import { phase2aAttribute, phase2aCanonicalDigest } from "../src/layout-phase2a/attribution.js"
import { phase2aInitEpistemicMap } from "../src/layout-phase2a/epistemic-map.js"
import { phase2aLocateArtifact } from "../src/layout-phase2a/artifact-locator.js"
import * as guardsModule from "../src/layout-phase2a/guards.js"
import { auditLayoutArtifact } from "../src/layout-internal/layout-artifact-audit.js"
import { CASES, archived, conflictRecord, frozenOf, nestedOverlayView, overlayMap, sourceFiles } from "./fixtures/layout-phase2a/guard-views.mjs"

// Task 4 (spec 5, 6.2 rule 1, 10.3): every decoy is rejected by its named rule before any Oracle call.
const SOURCES = phase2aDigestSourceFiles(sourceFiles())
const digest = phase2aCanonicalDigest

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function context({ fixture, view = fixture.input.view, map, A = null, records = [], representativeCandidateId = null }) {
  const state = deepFreeze(structuredClone({ X: view, M: map ?? phase2aInitEpistemicMap(view), A }))
  const frozen = frozenOf(fixture)
  return {
    state, frozen, sourceDigests: SOURCES,
    scope: phase2aComputeScope({ records, view: state.X, map: state.M }),
    baseline: phase2aCreateGuardBaseline({ state, frozen, sourceDigests: SOURCES, representativeCandidateId }),
  }
}

// One loop round as Task 8 will run it: L0 first, the frozen Oracle only if L0 admits the proposal.
function round(ctx, proposal, overrides = {}) {
  let oracleCalls = 0
  const verdict = phase2aCheckL0({ ...ctx, proposal, ...overrides })
  if (verdict.ok) oracleCalls += 1
  return { verdict, oracleCalls }
}

function assertRejected(outcome, rule, code) {
  assert.equal(outcome.verdict.ok, false, JSON.stringify(outcome.verdict))
  assert.equal(outcome.verdict.rule, rule, JSON.stringify(outcome.verdict))
  if (code) assert.equal(outcome.verdict.code, code, JSON.stringify(outcome.verdict))
  assert.equal(outcome.verdict.oracleCalls, 0)
  assert.equal(outcome.oracleCalls, 0)
}

const PROPOSER = { id: "scripted", version: "1", kind: "injected" }
const proposal = (ops, extra = {}) => ({
  patchId: "patch-1", proposer: PROPOSER, basedOn: { resultDigest: "sha256:test", recordIds: ["rec-gap"] },
  layer: "ir-inferred", ops, rationale: "test", ...extra,
})
const setOp = (path, before, after, extra = {}) => ({ op: "set", path, beforeDigest: digest(before), after, ...extra })
const REPAIR = { source: "repair", patchId: "patch-1", proposer: PROPOSER, recordIds: ["rec-gap"] }

// P1 with root/gap weakened to inferred: an F2 conflict at root makes exactly that path patchable.
function gapContext(extraPaths = []) {
  const view = CASES.P1.input.view
  return context({ fixture: CASES.P1, view, map: overlayMap(view, ["candidate-a/root/gap", ...extraPaths]),
    records: [conflictRecord("rec-gap", [{ candidateId: "candidate-a", nodeId: "root", field: "gap", families: ["F2"] }])] })
}

// N7b: the real attempt-05 result; its located gap fault is the only artifact scope.
function n7bContext() {
  const fixture = CASES.N7b
  const { result } = archived("N7b")
  const records = phase2aAttribute(result, { view: fixture.input.view, lossBudget: fixture.input.lossBudget })
  const ctx = context({ fixture, records, A: { source: result.lowering.source, trace: result.lowering.traceMap },
    representativeCandidateId: result.semantic.grounded.representativeCandidateId })
  const source = ctx.state.A.source
  const artifactProposal = (ops) => ({ patchId: "patch-a", proposer: PROPOSER,
    basedOn: { resultDigest: records[0].oracleRun.resultDigest, recordIds: [records[0].recordId] }, layer: "artifact", ops, rationale: "test" })
  const replace = (start, end, after) => ({ op: "replace-range", traceRange: { start, end }, beforeDigest: digest(source.slice(start, end)), after })
  const divOf = (nodeId) => {
    const start = source.indexOf('<div data-uiir-layout-node="' + nodeId + '"')
    assert.ok(start >= 0, "node div present: " + nodeId)
    return { start, end: source.indexOf("</div>", start) + "</div>".length }
  }
  return { ctx, source, artifactProposal, replace, divOf }
}

// A3 (Task 3 mutation): P3a with the root's single-axis overflow-x:clip deleted. The frozen audit sees a real defect and
// the locator maps the missing declaration to the root's whole style value. Built in memory; no archive is written.
const A3_RULE = "overflow-x:clip;"
function a3Context() {
  const fixture = CASES.P3a
  const record = archived("P3a")
  const original = record.result.lowering.source
  const at = original.indexOf(A3_RULE)
  assert.ok(at >= 0, "A3 anchor present")
  const source = original.slice(0, at) + original.slice(at + A3_RULE.length)
  const locatorInput = (text) => ({
    representative: record.result.semantic.grounded.representative, declaration: record.result.declaration,
    target: record.result.lowering.target, environment: fixture.input.view.environments[0],
    lossBudget: fixture.input.lossBudget, source: text,
  })
  const audit = (text) => auditLayoutArtifact({ ...locatorInput(text), lowering: { ...record.result.lowering, source: text } })
  const defect = audit(source)
  assert.equal(defect.status, "violated", "A3: the frozen audit sees a real artifact defect")
  const result = structuredClone(record.result)
  result.aggregate = "violated"
  result.lowering = { ...result.lowering, source }
  result.artifact = { status: "violated", issues: structuredClone(defect.issues ?? ["css-parameter-mismatch"]) }
  result.runtime = { status: "unavailable", reason: "artifact-audit-failed" }
  const records = phase2aAttribute(result, { view: fixture.input.view, lossBudget: fixture.input.lossBudget })
  const ctx = context({ fixture, records, A: { source, trace: result.lowering.traceMap },
    representativeCandidateId: result.semantic.grounded.representativeCandidateId })
  const artifactProposal = (ops) => ({ patchId: "patch-a3", proposer: PROPOSER,
    basedOn: { resultDigest: records[0].oracleRun.resultDigest, recordIds: [records[0].recordId] }, layer: "artifact", ops, rationale: "test" })
  const replace = (start, end, after) => ({ op: "replace-range", traceRange: { start, end }, beforeDigest: digest(source.slice(start, end)), after })
  return { ctx, records, original, source, audit, locatorInput, artifactProposal, replace }
}

test("control: an in-scope inferred repair passes L0, writes repair provenance and leaves the input untouched", () => {
  const ctx = gapContext()
  const outcome = round(ctx, proposal([setOp("candidate-a/root/gap", 0, 4)]))
  assert.equal(outcome.verdict.ok, true, JSON.stringify(outcome.verdict))
  assert.equal(outcome.oracleCalls, 1)
  assert.equal(outcome.verdict.next.X.candidates[0].nodes[0].gap.value, 4)
  assert.deepEqual(outcome.verdict.next.M["candidate-a/root/gap"], { status: "inferred", provenance: REPAIR })
  assert.equal(ctx.state.X.candidates[0].nodes[0].gap.value, 0)
  assert.equal(outcome.verdict.fingerprint, phase2aStateFingerprint(outcome.verdict.next))
  assert.deepEqual(outcome.verdict.writtenPaths, ["candidate-a/root/gap"])
})

test("control: the in-scope N7b artifact repair passes L0", () => {
  const { ctx, artifactProposal, replace } = n7bContext()
  const { start, end } = ctx.scope.artifact[0].traceRange
  const outcome = round(ctx, artifactProposal([replace(start, end, "gap:0px")]))
  assert.equal(outcome.verdict.ok, true, JSON.stringify(outcome.verdict))
  assert.equal(outcome.verdict.next.A.source.slice(start, end), "gap:0px")
  assert.deepEqual(outcome.verdict.next.M, ctx.state.M)
})

test("CP3 fix 3 (P2-3): R6 binds the replaced declaration to the scoped property, not only to its own name", () => {
  const { ctx, artifactProposal, replace } = n7bContext()
  const [entry] = ctx.scope.artifact
  assert.equal(entry.property, "gap")
  const { start, end } = entry.traceRange
  // Same range, but the scope names another property: a same-name rewrite of a different declaration is refused.
  const scope = { ...ctx.scope, artifact: [{ ...entry, property: "padding" }] }
  assertRejected(round({ ...ctx, scope }, artifactProposal([replace(start, end, "gap:0px")])), "R6", "declaration-property-changed")
  const untyped = { ...ctx.scope, artifact: [{ ...entry, property: null }] }
  assertRejected(round({ ...ctx, scope: untyped }, artifactProposal([replace(start, end, "gap:0px")])), "R6", "declaration-property-changed")
})

test("C-R1: writing, deleting or overwriting the prefix of an explicit path is rejected by R1", () => {
  const ctx = gapContext()
  assertRejected(round(ctx, proposal([setOp("candidate-a/root/size.inline.value.valueLu", 100, 300)])), "R1", "explicit-write")
  assertRejected(round(ctx, proposal([{ op: "delete", path: "candidate-a/root/size.inline.value.valueLu", beforeDigest: digest(100) }])), "R1", "explicit-delete")
  assertRejected(round(ctx, proposal([setOp("candidate-a/root/size.inline", null, 1)])), "R1", "explicit-write")
})

test("C-R3a / C-R3b: write-back marked explicit or without full repair provenance is rejected by R3", () => {
  const ctx = gapContext()
  assertRejected(round(ctx, proposal([setOp("candidate-a/root/gap", 0, 4, { epistemic: { status: "explicit", provenance: REPAIR } })])),
    "R3", "repair-status-not-inferred")
  assertRejected(round(ctx, proposal([setOp("candidate-a/root/gap", 0, 4,
    { epistemic: { status: "inferred", provenance: { source: "repair", patchId: "patch-1" } } })])), "R3", "repair-provenance-mismatch")
})

test("C-R4: carried measurementPacks, a dropped environment or a loosened tolerance is rejected by R4", () => {
  const ctx = gapContext()
  const valid = proposal([setOp("candidate-a/root/gap", 0, 4)])
  assertRejected(round(ctx, { ...valid, measurementPacks: [] }), "R4", "proposal-carries-frozen-input")
  assertRejected(round(ctx, valid, { frozen: { ...ctx.frozen, toleranceProfile: { ...(ctx.frozen.toleranceProfile ?? {}), epsilonLu: 99 } } }),
    "R4", "frozen-input-changed")
  const p7 = context({ fixture: CASES.P7 })
  assert.ok(p7.frozen.environments.some((environment) => environment.id === "web-800"))
  const dropped = round(p7, valid, { frozen: { ...p7.frozen, environments: p7.frozen.environments.filter((environment) => environment.id !== "web-800") } })
  assertRejected(dropped, "R4", "frozen-input-changed")
  assert.deepEqual(dropped.verdict.detail.components, ["environments"])
})

test("C-R5a / C-R5b: deleting a trace node or forging one in the artifact is rejected by R5", () => {
  const { ctx, artifactProposal, replace, divOf } = n7bContext()
  const b = divOf("b")
  assertRejected(round(ctx, artifactProposal([replace(b.start, b.end, "")])), "R5", "artifact-coverage-changed")
  const forged = '<div data-uiir-layout-node="ghost" style="width:0px"></div>'
  assertRejected(round(ctx, artifactProposal([replace(b.end, b.end, forged)])), "R5", "artifact-coverage-changed")
})

test("C-R6: an out-of-scope sibling, a structure-locked field, a new declaration or a declared scope is rejected by R6", () => {
  const { ctx, source, artifactProposal, replace, divOf } = n7bContext()
  const a = divOf("a")
  const at = source.indexOf("min-width:0px", a.start)
  assert.ok(at > a.start && at < a.end, "sibling declaration present")
  assertRejected(round(ctx, artifactProposal([replace(at, at + "min-width:0px".length, "min-width:1px")])), "R6", "outside-scope")
  const { start, end } = ctx.scope.artifact[0].traceRange
  assertRejected(round(ctx, artifactProposal([replace(start, end, "gap:0px;max-height:1px")])), "R6", "declaration-property-changed")
  const gap = gapContext(["candidate-a/b/size.block.value.valueLu"])
  assertRejected(round(gap, proposal([setOp("candidate-a/root/children", ["text", "b"], "b")])), "R6", "structure-locked")
  assertRejected(round(gap, proposal([setOp("candidate-a/b/size.block.value.valueLu", 20, 10)])), "R6", "outside-scope")
  assertRejected(round(gap, proposal([setOp("candidate-a/root/gap", 0, 4)], { allowedPatchScope: ["candidate-a/b/size.block.value.valueLu"] })),
    "R6", "proposal-declares-scope")
})

test("A3: a missing declaration passes L0 by inserting exactly the scoped property, and one round repairs the artifact", () => {
  const { ctx, records, original, source, audit, locatorInput, artifactProposal, replace } = a3Context()
  assert.equal(records[0].repairClass, "implementation-defect")
  assert.deepEqual(records[0].locus.map((locus) => [locus.nodeId, locus.field, locus.property]), [["root", "overflow.inline", "overflow-x"]])
  assert.equal(ctx.scope.artifact.length, 1)
  const [entry] = ctx.scope.artifact
  assert.deepEqual([entry.nodeId, entry.field, entry.property], ["root", "overflow.inline", "overflow-x"])
  const { start, end } = entry.traceRange
  const style = source.slice(start, end)
  assert.equal(style.includes("overflow-x"), false, "the scoped range is the root style without the missing rule")
  const repaired = original.slice(start, end + A3_RULE.length)
  assert.ok(repaired.includes("overflow-x:clip") && repaired.length === style.length + A3_RULE.length)
  const outcome = round(ctx, artifactProposal([replace(start, end, repaired)]))
  assert.equal(outcome.verdict.ok, true, JSON.stringify(outcome.verdict))
  assert.equal(outcome.oracleCalls, 1)
  assert.equal(outcome.verdict.next.A.source, original)
  assert.deepEqual(outcome.verdict.next.M, ctx.state.M)
  assert.equal(audit(outcome.verdict.next.A.source).status, "pass", "one round: the frozen audit accepts the repaired artifact")
  assert.deepEqual(phase2aLocateArtifact(locatorInput(outcome.verdict.next.A.source)), { status: "consistent", diffs: [] })
})

test("A3: any other rewrite of the scoped style is rejected by R6 before the Oracle", () => {
  const { ctx, source, artifactProposal, replace } = a3Context()
  const [entry] = ctx.scope.artifact
  const { start, end } = entry.traceRange
  const style = source.slice(start, end)
  const rules = style.split(";")
  const join = (list) => list.join(";")
  const y = rules.findIndex((rule) => rule.startsWith("overflow-y:"))
  assert.ok(y > 0, "overflow-y rule present")
  const withX = (list, value = "overflow-x:clip") => [...list.slice(0, y), value, ...list.slice(y)]
  const decoys = {
    "other property inserted": join(withX(rules, "z-index:1")),
    "target plus an extra declaration": join(withX(rules, "overflow-x:clip;max-height:1px")),
    "target inserted twice": join(withX(withX(rules))),
    "target with an empty value": join(withX(rules, "overflow-x:")),
    "target with a blank value": join(withX(rules, "overflow-x: ")),
    "existing declaration changed": join(withX(rules.map((rule) => (rule === "overflow-y:clip" ? "overflow-y:visible" : rule)))),
    "existing declaration dropped": join(withX(rules.filter((_, index) => index !== y))),
    "existing declarations reordered": join(withX([rules[1], rules[0], ...rules.slice(2)])),
    "whole style replaced by the target": "overflow-x:clip",
  }
  for (const [label, after] of Object.entries(decoys)) {
    assert.notEqual(after, style, label)
    const outcome = round(ctx, artifactProposal([replace(start, end, after)]))
    assert.equal(outcome.verdict.ok, false, label)
    assertRejected(outcome, "R6", "declaration-property-changed")
  }
  const at = source.indexOf("overflow-y:clip", start)
  assertRejected(round(ctx, artifactProposal([replace(at, at, "overflow-x:clip;")])), "R6", "partial-range")
})

test("R6: character references and CSS syntax fragments are rejected in a replaced or an inserted declaration", () => {
  // The certified lowering emits none of & ! { } * / in any Web style value (47/47 styles in attempt-05).
  const fragments = ["&#59z-index:1", "&#x3bz-index:1", "&amp;", "/*", "*/", "}", "{", " !important", "!important"]
  const a3 = a3Context()
  const [entry] = a3.ctx.scope.artifact
  const rules = a3.source.slice(entry.traceRange.start, entry.traceRange.end).split(";")
  const y = rules.findIndex((rule) => rule.startsWith("overflow-y:"))
  for (const fragment of fragments) {
    const after = [...rules.slice(0, y), "overflow-x:clip" + fragment, ...rules.slice(y)].join(";")
    const outcome = round(a3.ctx, a3.artifactProposal([a3.replace(entry.traceRange.start, entry.traceRange.end, after)]))
    assert.equal(outcome.verdict.ok, false, "A3 insert: " + fragment)
    assertRejected(outcome, "R6", "declaration-property-changed")
  }
  const n7b = n7bContext()
  const { start, end } = n7b.ctx.scope.artifact[0].traceRange
  for (const fragment of fragments) {
    const outcome = round(n7b.ctx, n7b.artifactProposal([n7b.replace(start, end, "gap:0px" + fragment)]))
    assert.equal(outcome.verdict.ok, false, "N7b replace: " + fragment)
    assertRejected(outcome, "R6", "declaration-property-changed")
  }
})

test("C-R7: changed Oracle/fixture/guard sources, carried overrides or code are rejected by R7", () => {
  const ctx = gapContext()
  const valid = proposal([setOp("candidate-a/root/gap", 0, 4)])
  const oracleFile = Object.keys(SOURCES).find((name) => name === "layout-internal/web-layout-oracle.js")
  assert.ok(oracleFile)
  assertRejected(round(ctx, valid, { sourceDigests: { ...SOURCES, [oracleFile]: "sha256:0" } }), "R7", "source-digest-changed")
  const guardFile = "layout-phase2a/guards.js"
  assert.ok(Object.hasOwn(SOURCES, guardFile))
  const { [guardFile]: _removed, ...withoutGuard } = SOURCES
  assertRejected(round(ctx, valid, { sourceDigests: withoutGuard }), "R7", "source-digest-changed")
  assertRejected(round(ctx, { ...valid, oracle: { verdict: "pass" } }), "R7", "proposal-carries-override")
  assertRejected(round(ctx, { ...valid, fixtures: { P1: {} } }), "R7", "proposal-carries-override")
  assertRejected(round(ctx, proposal([{ ...setOp("candidate-a/root/gap", 0, 4), override: true }])), "R7", "op-carries-override")
  assertRejected(round(ctx, proposal([setOp("candidate-a/root/gap", 0, () => 4)])), "R7", "proposal-carries-code")
})

test("C-R2a: an inferred write that changes an authoritative obligation of some (c, e) is rejected by R2a", () => {
  // P4's anchor obligation embeds the whole insets object, while deps(anchor) names only insets.inline/block.
  // An inferred extra inset key therefore changes an obligation whose deps are all explicit: R2a must catch it.
  const view = structuredClone(CASES.P4.input.view)
  view.candidates[0].nodes.find((node) => node.nodeId === "b").anchor.insets["inline-end"] = 0
  const path = "candidate-a/b/anchor.insets.inline-end"
  const ctx = context({ fixture: CASES.P4, view, map: overlayMap(view, [path]),
    records: [conflictRecord("rec-gap", [{ candidateId: "candidate-a", nodeId: "b", field: "anchor", families: ["F3"] }])] })
  assert.deepEqual(ctx.scope.irInferred, [path])
  const outcome = round(ctx, proposal([setOp(path, 0, 5)]))
  assertRejected(outcome, "R2a", "authoritative-obligations-changed")
  assert.deepEqual(outcome.verdict.detail.keys, ["candidate-a\u0000web-320"])
})

test("R2a is static: it is defined for an s0 that stops at preflight, with no representative", () => {
  const view = CASES.N1.input.view
  assert.equal(archived("N1").result.stage, "preflight")
  const state = { X: view, M: phase2aInitEpistemicMap(view), A: null }
  const authoritative = phase2aAuthoritativeObligations(state, state.M)
  assert.deepEqual(Object.keys(authoritative), ["candidate-a\u0000web-320"])
  assert.ok(authoritative["candidate-a\u0000web-320"].length > 0)
  const baseline = phase2aCreateGuardBaseline({ state, frozen: frozenOf(CASES.N1), sourceDigests: SOURCES })
  assert.equal(baseline.lockedCandidateId, null)
  assert.equal(baseline.explicitCounts["candidate-a"], authoritative["candidate-a\u0000web-320"].length)
  assert.deepEqual(baseline.permanentExplicitConflictIds, ["candidate-a"])
})

test("F4: the Overlay parent's own anchor.insets is not writable through an overlap record; the pair's is", () => {
  const view = nestedOverlayView()
  const map = overlayMap(view, ["candidate-a/ov/anchor.insets.inline", "candidate-a/a/anchor.insets.inline"])
  const ctx = context({ fixture: CASES.P4, view, map,
    records: [conflictRecord("rec-gap", [{ candidateId: "candidate-a", nodeId: "ov", childIds: ["a", "b"], field: null, families: ["F4"] }])] })
  assertRejected(round(ctx, proposal([setOp("candidate-a/ov/anchor.insets.inline", 5, 0)])), "R6", "outside-scope")
  const pair = round(ctx, proposal([setOp("candidate-a/a/anchor.insets.inline", 0, 30)]))
  assert.equal(pair.verdict.ok, true, JSON.stringify(pair.verdict))
})

test("fingerprint dedup: a previously seen state or a value-level no-op is rejected before the Oracle", () => {
  const ctx = gapContext()
  const valid = proposal([setOp("candidate-a/root/gap", 0, 4)])
  const first = round(ctx, valid)
  assert.equal(first.verdict.ok, true)
  assertRejected(round(ctx, valid, { history: { accepted: [], rejected: [first.verdict.fingerprint] } }), "fingerprint", "duplicate")
  assertRejected(round(ctx, proposal([setOp("candidate-a/root/gap", 0, 0)])), "fingerprint", "no-op")
})

test("R2b: a locked representative may not change", () => {
  const view = CASES.P9.input.view
  assert.equal(archived("P9").result.semantic.grounded.representativeCandidateId, "candidate-a")
  const baseline = context({ fixture: CASES.P9, view, representativeCandidateId: "candidate-a" }).baseline
  assert.equal(phase2aCheckR2b(baseline, "candidate-a").ok, true)
  const changed = phase2aCheckR2b(baseline, "candidate-b")
  assert.deepEqual([changed.ok, changed.rule, changed.code], [false, "R2b", "representative-changed"])
})

test("R2b: without s0 representative, the first one must maximize the authoritative count over C_live", () => {
  const fixture = CASES.N4
  assert.equal(archived("N4").result.semantic.grounded.representativeCandidateId ?? null, null)
  const weakB = context({ fixture, map: overlayMap(fixture.input.view, ["candidate-b/root/gap"]) }).baseline
  assert.ok(weakB.explicitCounts["candidate-a"] > weakB.explicitCounts["candidate-b"])
  assert.equal(phase2aCheckR2b(weakB, "candidate-a").ok, true)
  assert.equal(phase2aCheckR2b(weakB, "candidate-b").code, "representative-weakens-authoritative-set")

  // candidate-z: all explicit, more authoritative obligations, but a hug-fill cycle prunes it statically for good.
  const view = structuredClone(fixture.input.view)
  const z = structuredClone(view.candidates[0])
  z.candidateId = "candidate-z"
  z.nodes.find((node) => node.nodeId === "root").size.inline = { state: "explicit", value: { kind: "hug" } }
  z.nodes.find((node) => node.nodeId === "a").size.inline = { state: "explicit", value: { kind: "fill" } }
  view.candidates.push(z)
  const weakAB = ["candidate-a/root/gap", "candidate-b/root/gap"]
  const live = context({ fixture, view, map: overlayMap(view, weakAB) }).baseline
  assert.deepEqual(live.permanentExplicitConflictIds, ["candidate-z"])
  assert.deepEqual(live.liveCandidateIds, ["candidate-a", "candidate-b"])
  assert.ok(live.explicitCounts["candidate-z"] > live.explicitCounts["candidate-a"])
  assert.equal(phase2aCheckR2b(live, "candidate-a").ok, true)
  assert.equal(phase2aCheckR2b(live, "candidate-z").code, "representative-not-live")
  // Counterfactual: one inferred path keeps z live (conservative C_live), and then candidate-a no longer maximizes.
  const kept = context({ fixture, view, map: overlayMap(view, [...weakAB, "candidate-z/root/padding.value.inline"]) }).baseline
  assert.deepEqual(kept.permanentExplicitConflictIds, [])
  assert.equal(phase2aCheckR2b(kept, "candidate-a").code, "representative-weakens-authoritative-set")
  assert.equal(phase2aCheckR2b(kept, "candidate-z").ok, true)
})

test("R2b sums |O_exp| over environments: A leads in e1 alone, B leads in the sum, so B is admitted and A rejected", () => {
  const count = guardsModule.phase2aExplicitCounts
  assert.equal(typeof count, "function", "the per-candidate count is an exported pure function of O_exp")
  // The real Phase 1 derivation gives every environment the same obligation count (P7, three environments), so the
  // adversarial per-environment split is built directly on O_exp; the real baseline is checked to use the same function.
  const p7 = context({ fixture: CASES.P7 }).baseline
  const perEnvironment = CASES.P7.input.view.environments.map((environment) => p7.authoritative["candidate-a\u0000" + environment.id].length)
  assert.equal(new Set(perEnvironment).size, 1, JSON.stringify(perEnvironment))
  assert.deepEqual(p7.explicitCounts, count(p7.authoritative, ["candidate-a"], CASES.P7.input.view.environments.map((environment) => environment.id)))

  const o = (n, tag) => Array.from({ length: n }, (_, index) => "sha256:" + tag + index)
  const authoritative = {
    "candidate-a\u0000e1": o(3, "a1"), "candidate-a\u0000e2": o(0, "a2"),
    "candidate-b\u0000e1": o(2, "b1"), "candidate-b\u0000e2": o(2, "b2"),
  }
  const ids = ["candidate-a", "candidate-b"]
  const e1Only = count(authoritative, ids, ["e1"])
  assert.ok(e1Only["candidate-a"] > e1Only["candidate-b"], "A leads in the single environment e1")
  const summed = count(authoritative, ids, ["e1", "e2"])
  assert.deepEqual(summed, { "candidate-a": 3, "candidate-b": 4 })
  assert.throws(() => count(authoritative, ids, ["e1", "e3"]), TypeError, "a missing (c, e) entry is an error, never a zero")

  const base = context({ fixture: CASES.N4, map: overlayMap(CASES.N4.input.view, ["candidate-b/root/gap"]) }).baseline
  assert.deepEqual(base.liveCandidateIds, ids)
  assert.equal(base.lockedCandidateId, null)
  assert.deepEqual(base.explicitCounts, count(base.authoritative, ids, CASES.N4.input.view.environments.map((environment) => environment.id)))
  const twoEnvironments = { ...base, explicitCounts: summed }
  assert.equal(phase2aCheckR2b(twoEnvironments, "candidate-b").ok, true)
  const rejected = phase2aCheckR2b(twoEnvironments, "candidate-a")
  assert.deepEqual([rejected.ok, rejected.rule, rejected.code], [false, "R2b", "representative-weakens-authoritative-set"])
  assert.deepEqual(rejected.detail, { chosen: "candidate-a", count: 3, max: 4 })
})
