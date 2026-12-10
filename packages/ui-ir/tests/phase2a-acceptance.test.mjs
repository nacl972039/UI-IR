// Phase 2A Task 5: acceptance (spec section 6). Every input is a frozen attempt-05 Oracle result, a read-only clone of
// one, or a hand-built proposal; no Oracle is run and no fixture answer is read.
import test from "node:test"
import assert from "node:assert/strict"
import { phase2aAttribute } from "../src/layout-phase2a/attribution.js"
import { phase2aInitEpistemicMap } from "../src/layout-phase2a/epistemic-map.js"
import {
  PHASE2A_STAGES, phase2aAccept, phase2aCanonicalDigest, phase2aMeasureState, phase2aPhi, phase2aPiOut,
  phase2aSelectCandidate, phase2aStageRank, phase2aStateFingerprint,
} from "../src/layout-phase2a/acceptance.js"
import { CASES, archived, overlayMap } from "./fixtures/layout-phase2a/guard-views.mjs"

const key = (environmentId, nodeId, kind, field) => JSON.stringify([environmentId, nodeId, kind, field])
const stateOf = (id, map) => ({ X: CASES[id].input.view, M: map ?? phase2aInitEpistemicMap(CASES[id].input.view), A: null })
const recordsOf = (id) => phase2aAttribute(archived(id).result, { view: CASES[id].input.view, lossBudget: CASES[id].input.lossBudget })
const measure = (id, { result, map, records } = {}) =>
  phase2aMeasureState({ result: result ?? archived(id).result, state: stateOf(id, map), records: records ?? recordsOf(id) })

// Read-only clone of the N9b result with some assertions re-labelled; the archive itself is never written.
function n9bWith(changes) {
  const result = structuredClone(archived("N9b").result)
  for (const assertion of result.runtime.byEnvironment[0].assertions) {
    const change = changes.find((item) => item.kind === assertion.kind && item.nodeId === assertion.nodeId && item.field === assertion.field)
    if (!change) continue
    if (change.status) assertion.status = change.status
    if (change.residual !== undefined) assertion.residual = change.residual(assertion)
  }
  return result
}
const N9B_FIXES = [
  { kind: "ordered", nodeId: "b", field: "position.inline", status: "pass" },
  { kind: "size-policy", nodeId: "b", field: "size.inline", status: "pass" },
]
const INFERRED_A_BLOCK = "candidate-a/a/size.block.value.valueLu"

test("rank: the stage order is fixed and agrees with the attribution stage of every archived case", () => {
  assert.deepEqual(PHASE2A_STAGES, ["preflight", "grounded", "declaration", "artifact", "runtime", "pass"])
  for (const [caseId, fixture] of Object.entries(CASES)) {
    const { result } = archived(caseId)
    const { stage, rank } = phase2aStageRank(result)
    assert.equal(rank, PHASE2A_STAGES.indexOf(stage), caseId)
    if (result.aggregate === "pass" || result.aggregate === "degraded-verified") assert.equal(stage, "pass", caseId)
    else assert.equal(stage, recordsOf(fixture.caseId)[0].stage, caseId + ": same stage as attribution")
  }
})

test("measure N9b: per-obligation P_c / P_i keys, V from Oracle assertions and r in lu6", () => {
  const m = measure("N9b")
  assert.equal(m.stage, "runtime")
  assert.equal(m.violations.count, 3)
  assert.equal(m.violations.source, "oracle-assertions")
  assert.ok(m.Pc.includes(key("web-320", "root", "size-policy", "size.inline")))
  assert.ok(!m.Pc.includes(key("web-320", "a", "size-policy", "size.inline")), "a violated obligation is not in P_c")
  assert.equal(m.Pi.length, 0, "every dependency of N9b is explicit")
  assert.equal(m.depsUnresolved, 0)
  assert.equal(m.Pc.length, 13)
  assert.ok(Number.isInteger(m.residualLu6) && m.residualLu6 > 0)
  assert.ok(Object.isFrozen(m))

  const weak = measure("N9b", { map: overlayMap(CASES.N9b.input.view, [INFERRED_A_BLOCK]) })
  const inferredKeys = weak.Pi.map((entry) => entry.key)
  assert.ok(inferredKeys.includes(key("web-320", "a", "size-policy", "size.block")), "an inferred dependency moves the obligation to P_i")
  assert.ok(!weak.Pc.includes(key("web-320", "a", "size-policy", "size.block")))
  assert.equal(weak.Pc.length + weak.Pi.length, m.Pc.length, "P_c and P_i partition the passed obligations")
})

test("cross-stage advance is accepted even when |V| grows; a stage regression is rejected", () => {
  const n1 = measure("N1")
  const n9b = measure("N9b")
  assert.equal(n1.stage, "preflight")
  assert.ok(n9b.violations.count > n1.violations.count)
  const advance = phase2aAccept({ before: n1, after: n9b, scope: { nodes: [] } })
  assert.equal(advance.accepted, true)
  assert.equal(advance.rule, "stage-advance")
  const back = phase2aAccept({ before: n9b, after: n1, scope: { nodes: [] } })
  assert.equal(back.accepted, false)
  assert.equal(back.rule, "stage-regression")
  assert.equal(back.oracleCalls, 0)
})

test("same stage: losing one P_c obligation is rejected although |V| falls and |P_c| grows", () => {
  const before = measure("N9b")
  const after = measure("N9b", { result: n9bWith([...N9B_FIXES,
    { kind: "size-policy", nodeId: "root", field: "size.inline", status: "violated" }]) })
  assert.ok(after.violations.count < before.violations.count)
  assert.ok(after.Pc.length > before.Pc.length)
  const decision = phase2aAccept({ before, after, scope: { nodes: ["a", "b", "root"] } })
  assert.equal(decision.accepted, false)
  assert.equal(decision.rule, "p_c-loss")
  assert.deepEqual(decision.detail.lost, [key("web-320", "root", "size-policy", "size.inline")])
})

test("same stage: an out-of-scope P_i regression is rejected; the same change inside the scope is accepted", () => {
  const map = overlayMap(CASES.N9b.input.view, [INFERRED_A_BLOCK])
  const before = measure("N9b", { map })
  const after = measure("N9b", { map, result: n9bWith([...N9B_FIXES,
    { kind: "size-policy", nodeId: "a", field: "size.block", status: "violated" }]) })
  const lost = key("web-320", "a", "size-policy", "size.block")
  assert.ok(phase2aPiOut(before, { nodes: ["b"] }).includes(lost))
  const outside = phase2aAccept({ before, after, scope: { nodes: ["b"] } })
  assert.equal(outside.accepted, false)
  assert.equal(outside.rule, "p_i-out-regression")
  assert.ok(outside.detail.lost.includes(lost))
  const inside = phase2aAccept({ before, after, scope: { nodes: ["a", "b"] } })
  assert.equal(inside.accepted, true, JSON.stringify(inside))
  assert.equal(inside.rule, "phi-decrease")
})

test("same stage: Phi must strictly decrease; equal state or larger residual is rejected, smaller residual accepted", () => {
  const before = measure("N9b")
  const same = phase2aAccept({ before, after: measure("N9b"), scope: { nodes: ["a", "b"] } })
  assert.equal(same.accepted, false)
  assert.equal(same.rule, "phi-not-decreasing")

  const scale = (factor) => (assertion) => {
    const excess = Math.abs(assertion.residual) - assertion.epsilonLu
    return Math.sign(assertion.residual) * (assertion.epsilonLu + excess * factor)
  }
  const target = { kind: "size-policy", nodeId: "a", field: "size.inline" }
  const smaller = measure("N9b", { result: n9bWith([{ ...target, residual: scale(0.5) }]) })
  const larger = measure("N9b", { result: n9bWith([{ ...target, residual: scale(2) }]) })
  assert.ok(smaller.residualLu6 < before.residualLu6 && larger.residualLu6 > before.residualLu6)
  assert.equal(phase2aAccept({ before, after: smaller, scope: { nodes: ["a"] } }).rule, "phi-decrease")
  const worse = phase2aAccept({ before, after: larger, scope: { nodes: ["a"] } })
  assert.equal(worse.accepted, false)
  assert.equal(worse.rule, "phi-not-decreasing")

  const phi = phase2aPhi(before)
  assert.equal(phi.length, 4)
  assert.ok(phi.every(Number.isInteger))
  assert.deepEqual(phi, [-before.rank, -before.Pc.length, before.violations.count, before.residualLu6])
  assert.equal(phase2aPhi(before, { epsilonLu6: 1000 })[3], Math.floor(before.residualLu6 / 1000))
  assert.throws(() => phase2aPhi(before, { epsilonLu6: 0 }), /epsilonLu6/)
})

test("artifact stage: |V| is the locator count (harnessDerivedViolationCount); an empty locator never overrides artifact: violated", () => {
  const n7b = measure("N7b")
  assert.equal(n7b.stage, "artifact")
  assert.equal(n7b.violations.source, "harness-locator")
  assert.equal(n7b.violations.harnessDerivedViolationCount, 1)
  assert.equal(n7b.violations.count, 1)
  assert.equal(n7b.terminal, null)

  for (const after of [measure("N8"), measure("N7b", { records: [] })]) {
    assert.equal(after.stage, "artifact", "artifact: violated stays the stage")
    assert.equal(after.terminal, "artifact-unlocatable")
    assert.equal(after.violations.harnessDerivedViolationCount, 0)
    assert.ok(after.violations.count >= 1, "an empty difference does not count as zero violations")
    const decision = phase2aAccept({ before: n7b, after, scope: { nodes: ["a", "b", "root"] } })
    assert.equal(decision.accepted, false)
    assert.equal(decision.rule, "artifact-unlocatable")
  }
})

test("preflight and grounded stages count Phase 1 issues, never zero for a stopped stage", () => {
  const n1 = measure("N1")
  assert.equal(n1.violations.source, "phase1-preflight-issues")
  assert.equal(n1.violations.count, archived("N1").result.semantic.preflight.issues.length)
  assert.deepEqual([n1.Pc, n1.Pi, n1.residualLu6], [[], [], 0])
  const n4 = measure("N4")
  assert.equal(n4.stage, "grounded")
  assert.ok(n4.violations.count >= 1)
})

test("CRLF and LF inputs give the same digest and the same state fingerprint", () => {
  assert.equal(phase2aCanonicalDigest({ text: "a\r\nb", list: ["x\r\n"] }), phase2aCanonicalDigest({ list: ["x\n"], text: "a\nb" }))
  const base = stateOf("N9b")
  assert.equal(phase2aStateFingerprint({ ...base, A: { source: "<div>\r\n</div>" } }),
    phase2aStateFingerprint({ ...base, A: { source: "<div>\n</div>" } }))
  assert.notEqual(phase2aStateFingerprint({ ...base, A: { source: "<div></div>" } }),
    phase2aStateFingerprint({ ...base, A: { source: "<div>\n</div>" } }))
})

test("tie-break: among accepted candidates the fewest changed fields, then the fewest inferred writes, then input order", () => {
  const op = (status) => ({ op: "replace", path: "p", after: 1, ...(status ? { epistemic: { status } } : {}) })
  const yes = { accepted: true }
  const candidates = [
    { proposal: { ops: [op()] }, decision: { accepted: false } },
    { proposal: { ops: [op("inferred"), op("inferred"), op("inferred")] }, decision: yes },
    { proposal: { ops: [op("inferred"), op("inferred")] }, decision: yes },
    { proposal: { ops: [op("inferred"), op()] }, decision: yes },
    { proposal: { ops: [op(), op("inferred")] }, decision: yes },
  ]
  const chosen = phase2aSelectCandidate(candidates)
  assert.equal(chosen.index, 3)
  assert.deepEqual(chosen.cost, { fieldsChanged: 2, inferredWritten: 1 })
  assert.equal(phase2aSelectCandidate([candidates[0]]), null)
})

test("tie-break counts every ir-inferred write as inferred, whether or not the op carries the optional epistemic field", () => {
  const yes = { accepted: true }
  const set = (extra = {}) => ({ op: "set", path: "candidate-a/root/gap", beforeDigest: "sha256:x", after: 4, ...extra })
  const bare = { proposal: { layer: "ir-inferred", ops: [set()] }, decision: yes }
  const marked = { proposal: { layer: "ir-inferred", ops: [set({ epistemic: { status: "inferred" } })] }, decision: yes }
  const artifact = { proposal: { layer: "artifact",
    ops: [{ op: "replace-range", traceRange: { start: 0, end: 7 }, beforeDigest: "sha256:y", after: "gap:0px" }] }, decision: yes }
  assert.deepEqual(phase2aSelectCandidate([bare]).cost, { fieldsChanged: 1, inferredWritten: 1 })
  assert.deepEqual(phase2aSelectCandidate([marked]).cost, { fieldsChanged: 1, inferredWritten: 1 })
  assert.deepEqual(phase2aSelectCandidate([artifact]).cost, { fieldsChanged: 1, inferredWritten: 0 })
  assert.equal(phase2aSelectCandidate([bare, artifact]).index, 1, "same field count: the artifact repair writes no inferred value and wins")
  assert.equal(phase2aSelectCandidate([bare, marked]).index, 0, "equal cost: input order")
  const two = { proposal: { layer: "ir-inferred", ops: [set(), set({ path: "candidate-a/root/padding" })] }, decision: yes }
  assert.deepEqual(phase2aSelectCandidate([two]).cost, { fieldsChanged: 2, inferredWritten: 2 })
})
