import { test, before as beforeAll, after as afterAll } from "node:test"
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { evaluateViewportPlan } from "../src/layout-phase2b/evaluation.js"
import { runViewportLoop, redactFailureMessage, VIEWPORT_LOOP_BUDGETS } from "../src/layout-phase2b/loop.js"
import { replayViewportRun, deriveCrossViewportMetrics } from "../src/layout-phase2b/replay.js"
import { CASES, GUARDS, planFor, pipelineFor, viewportsFor, applySharedWeight, weightProposal, scriptedProposer,
  explicitViewportsFor, frameConflictView, frameConflictViewportsFor, countingViewports, failingAfter } from "./fixtures/layout-phase2b/cp3-cases.mjs"

const ORDER = ["narrow", "wide"]
const REVERSED = ["wide", "narrow"]
const PATCHABLE = ["implementation-defect", "inferred-conflict", "inferred-runtime-defect"]
const lexLess = (l, r) => {
  for (let i = 0; i < l.length; i += 1) if (l[i] !== r[i]) return l[i] < r[i]
  return false
}
const loop = o => runViewportLoop({ guards: GUARDS, ...o })
const statusOf = r => Object.fromEntries(r.viewports.map(v => [v.environmentId, v.summary.runtimeStatus]))
const evidenceOf = run => ({ caseId: run.caseId, order: run.order, status: run.status, stopReason: run.stopReason, gate: run.gate,
  blocking: run.blocking, proposerCalls: run.proposerCalls, viewportEvaluations: run.viewportEvaluations,
  initialJointPhi: run.initialJointPhi, finalJointPhi: run.finalJointPhi, initialFingerprint: run.initialFingerprint,
  finalFingerprint: run.finalFingerprint, accepted: run.accepted, failure: run.failure,
  proposals: run.proposals.map(p => ({ round: p.round, proposalIndex: p.proposalIndex, patchId: p.patchId, outcome: p.outcome,
    rule: p.rule, code: p.code, environmentId: p.environmentId, proposalDigest: p.proposalDigest })) })
const replayEvidence = r => ({ ok: r.ok, code: r.code ?? null, acceptedTransactions: r.acceptedTransactions, viewportChecks: r.viewportChecks,
  finalFingerprint: r.finalFingerprint ?? null })

test("CP3 config fails closed before any evaluation", async () => {
  const plan = planFor(ORDER), viewports = viewportsFor(plan, null), pipeline = pipelineFor(null)
  await assert.rejects(() => runViewportLoop({ caseId: "x", plan, viewports, pipeline, proposer: scriptedProposer() }), /viewport-loop:/)
  await assert.rejects(() => loop({ caseId: "x", plan, viewports, pipeline, proposer: {} }), /viewport-loop:/)
  await assert.rejects(() => loop({ caseId: "x", plan, viewports, pipeline, proposer: scriptedProposer(), budgets: { unknown: 1 } }), /viewport-loop:/)
  await assert.rejects(() => loop({ caseId: "x", plan, viewports, pipeline, proposer: scriptedProposer(), budgets: { maxIterations: 0 } }), /viewport-loop:/)
  assert.equal(Object.isFrozen(VIEWPORT_LOOP_BUDGETS), true)
})

test("CP3 pre-gate: uncertified plan, viewport-set mismatch and mixed source views block with zero Proposer and Oracle calls", async () => {
  const plan = planFor(ORDER), pipeline = pipelineFor(null)
  const mixed = [viewportsFor(plan, null)[0], viewportsFor(plan, null, frameConflictView())[1]]
  const variants = {
    "uncertified-plan": [structuredClone(plan), viewportsFor(plan, null)],
    "viewport-set-mismatch": [plan, viewportsFor(plan, null).slice(0, 1)],
    "shared-source-view": [plan, mixed],
  }
  for (const [gate, [p, list]] of Object.entries(variants)) {
    const { counter, viewports } = countingViewports(list)
    const proposer = scriptedProposer([ctx => [weightProposal(ctx, 0.4)]])
    const run = await loop({ caseId: "cp3-gate", plan: p, viewports, pipeline, proposer })
    assert.equal(run.status, "blocked", gate)
    assert.equal(run.stopReason, "non-patchable:evidence-unavailable", gate)
    assert.equal(run.gate, gate)
    assert.equal(run.proposerCalls, 0, gate)
    assert.deepEqual(proposer.calls, [], gate)
    assert.equal(counter.calls, 0, gate)
    assert.deepEqual(run.accepted, [])
    assert.equal(run.replay, null)
  }
})

test("CP3 failure messages are redacted and bounded", () => {
  const text = redactFailureMessage("boom sk-abcdef1234567890XYZ Bearer abc.def.ghi api_key=supersecret " + "x".repeat(900))
  assert.doesNotMatch(text, /sk-abcdef|abc\.def\.ghi|supersecret/)
  assert.match(text, /\[REDACTED\]/)
  assert.ok(text.length <= 300)
  assert.equal(redactFailureMessage(undefined), "")
})

let browser
beforeAll(async () => { browser = await chromium.launch({ headless: true }) })
afterAll(async () => { await browser?.close() })
const RUNS = {}

for (const order of [ORDER, REVERSED]) {
  test("CP3 real Chromium loop: " + CASES.swap + " rejected atomically, order " + order.join(">"), { timeout: 300000 }, async () => {
    const plan = planFor(order), pipeline = pipelineFor(browser)
    const proposer = scriptedProposer([ctx => [weightProposal(ctx, 0.1)]])
    const run = await loop({ caseId: CASES.swap, plan, viewports: viewportsFor(plan, browser), pipeline, proposer })
    console.log("CP3_LOOP_EVIDENCE " + JSON.stringify(evidenceOf(run)))
    assert.equal(run.status, "stopped", JSON.stringify(evidenceOf(run)))
    assert.equal(run.stopReason, "proposer-exhausted")
    assert.equal(run.proposerCalls, 2)
    assert.deepEqual(proposer.calls, [1, 2])
    assert.equal(run.viewportEvaluations, 4)
    assert.deepEqual(run.accepted, [])
    assert.equal(run.finalFingerprint, run.initialFingerprint)
    assert.deepEqual(run.finalArtifactDigests, run.initialArtifactDigests)
    assert.deepEqual(run.finalJointPhi, run.initialJointPhi)
    assert.equal(run.replay, null)
    assert.equal(run.proposals.length, 1)
    const p = run.proposals[0]
    assert.equal(p.outcome, "rejected")
    assert.equal(p.rule + ":" + p.code, "l2:cross-viewport-regression")
    assert.equal(p.environmentId, "narrow")
    assert.equal(p.round, 1)
    assert.equal(p.proposalIndex, 0)
    assert.equal(p.beforeStateFingerprint, run.initialFingerprint)
    assert.deepEqual(p.detail.regressions.map(r => r.environmentId), ["narrow"])
    // Independent evaluation reproduces "wide fixed, narrow broken" outside the loop.
    const fresh = viewportsFor(plan, browser)
    const s0 = await evaluateViewportPlan({ plan, viewports: fresh, pipeline })
    const wide = s0.viewports.find(v => v.environmentId === "wide")
    const s1 = await evaluateViewportPlan({ plan, viewports: applySharedWeight(fresh, { records: wide.records, scope: wide.scope }, 0.1), pipeline })
    assert.deepEqual(statusOf(s0), { narrow: "pass", wide: "violated" })
    assert.deepEqual(statusOf(s1), { narrow: "violated", wide: "pass" })
    const replay = await replayViewportRun({ run, plan, viewports: viewportsFor(plan, browser), pipeline, guards: GUARDS })
    console.log("CP3_REPLAY_EVIDENCE " + JSON.stringify({ case: CASES.swap, order, ...replayEvidence(replay) }))
    assert.equal(replay.ok, true, JSON.stringify(replayEvidence(replay)))
    assert.equal(replay.acceptedTransactions, 0)
    assert.equal(replay.viewportChecks, 0)
    assert.equal(replay.finalFingerprint, run.initialFingerprint)
    RUNS[CASES.swap + ":" + order.join(">")] = { run, replay }
  })
}

test("CP3: C-L2a swap loop verdict and shared state are viewport-order invariant", () => {
  const a = RUNS[CASES.swap + ":narrow>wide"], b = RUNS[CASES.swap + ":wide>narrow"]
  assert.ok(a && b, "both real Chromium orders ran")
  assert.equal(a.run.initialFingerprint, b.run.initialFingerprint)
  assert.equal(a.run.finalFingerprint, b.run.finalFingerprint)
  assert.deepEqual(a.run.initialJointPhi, b.run.initialJointPhi)
  assert.deepEqual(a.run.initialArtifactDigests, b.run.initialArtifactDigests)
  assert.equal(a.run.proposals[0].proposalDigest, b.run.proposals[0].proposalDigest)
  assert.deepEqual(a.run.proposals[0].detail.regressions, b.run.proposals[0].detail.regressions)
})

test("CP3 real Chromium loop: " + CASES.fit + " converges in one atomic transaction and replays 100%", { timeout: 300000 }, async () => {
  const plan = planFor(ORDER), pipeline = pipelineFor(browser)
  const proposer = scriptedProposer([ctx => [weightProposal(ctx, 0.4)]])
  const run = await loop({ caseId: CASES.fit, plan, viewports: viewportsFor(plan, browser), pipeline, proposer })
  console.log("CP3_LOOP_EVIDENCE " + JSON.stringify(evidenceOf(run)))
  assert.equal(run.status, "converged", JSON.stringify(evidenceOf(run)))
  assert.equal(run.stopReason, "all-viewports-pass")
  assert.equal(run.proposerCalls, 1)
  assert.equal(run.accepted.length, 1)
  const tx = run.accepted[0]
  assert.deepEqual([tx.round, tx.proposalIndex], [1, 0])
  assert.equal(tx.proposalDigest, run.proposals[0].proposalDigest)
  assert.equal(tx.beforeStateFingerprint, run.initialFingerprint)
  assert.equal(tx.afterStateFingerprint, run.finalFingerprint)
  assert.notEqual(run.finalFingerprint, run.initialFingerprint)
  assert.ok(lexLess(tx.jointAfter, tx.jointBefore))
  assert.deepEqual(run.finalSummaries.map(s => s.stage), ["pass", "pass"])
  assert.equal(run.replay, null)
  const replay = await replayViewportRun({ run, plan, viewports: viewportsFor(plan, browser), pipeline, guards: GUARDS })
  console.log("CP3_REPLAY_EVIDENCE " + JSON.stringify({ case: CASES.fit, ...replayEvidence(replay), steps: replay.steps }))
  assert.equal(replay.ok, true, JSON.stringify(replayEvidence(replay)))
  assert.equal(replay.acceptedTransactions, 1)
  assert.equal(replay.viewportChecks, 2)
  assert.equal(replay.finalFingerprint, run.finalFingerprint)
  assert.deepEqual(replay.finalArtifactDigests, run.finalArtifactDigests)
  RUNS[CASES.fit] = { run, replay }
})

test("CP3 real Chromium: a reused patchId across rounds binds replay to the exact accepted proposal; tampering fails closed", { timeout: 300000 }, async () => {
  const plan = planFor(ORDER), pipeline = pipelineFor(browser)
  const proposer = scriptedProposer([ctx => [weightProposal(ctx, 0.1, "cp3-shared-fix")], ctx => [weightProposal(ctx, 0.4, "cp3-shared-fix")]])
  const run = await loop({ caseId: "2B/cp3-patchid-reuse", plan, viewports: viewportsFor(plan, browser), pipeline, proposer })
  console.log("CP3_LOOP_EVIDENCE " + JSON.stringify(evidenceOf(run)))
  assert.equal(run.status, "converged", JSON.stringify(evidenceOf(run)))
  assert.deepEqual(run.proposals.map(p => [p.round, p.proposalIndex, p.patchId, p.outcome]),
    [[1, 0, "cp3-shared-fix", "rejected"], [2, 0, "cp3-shared-fix", "accepted"]])
  assert.notEqual(run.proposals[0].proposalDigest, run.proposals[1].proposalDigest)
  assert.equal(run.proposals[0].code, "cross-viewport-regression")
  assert.equal(run.proposals[0].proposal.ops[0].after, 0.1)
  assert.equal(run.accepted.length, 1)
  assert.deepEqual([run.accepted[0].round, run.accepted[0].proposalIndex, run.accepted[0].proposalDigest],
    [2, 0, run.proposals[1].proposalDigest])
  const replay = await replayViewportRun({ run, plan, viewports: viewportsFor(plan, browser), pipeline, guards: GUARDS })
  assert.equal(replay.ok, true, JSON.stringify(replayEvidence(replay)))
  assert.deepEqual(replay.steps.map(s => [s.round, s.proposalIndex, s.proposalDigest]), [[2, 0, run.proposals[1].proposalDigest]])
  assert.equal(replay.acceptedTransactions, 1)
  assert.equal(replay.viewportChecks, 2)
  const tamper = edit => { const copy = structuredClone(run); edit(copy); return copy }
  const upfront = {
    "proposal-index-mismatch": r => { r.accepted[0].proposalIndex = 1 },
    "proposal-not-found": r => { r.accepted[0].proposalDigest = r.proposals[0].proposalDigest },
    "proposal-not-found#round": r => { r.accepted[0].round = 1 },
    "proposal-digest-mismatch": r => { r.proposals[1].proposal.ops[0].after = 0.5 },
    "proposal-not-unique": r => { r.proposals.push(structuredClone(r.proposals[1])) },
    "proposal-not-accepted": r => { r.proposals[1].outcome = "rejected" },
    "before-fingerprint-mismatch": r => { r.accepted[0].beforeStateFingerprint = "sha256:" + "f".repeat(64) },
  }
  for (const [name, edit] of Object.entries(upfront)) {
    const { counter, viewports } = countingViewports(viewportsFor(plan, browser))
    const r = await replayViewportRun({ run: tamper(edit), plan, viewports, pipeline, guards: GUARDS })
    assert.equal(r.ok, false, name)
    assert.equal(r.rule, "replay", name)
    assert.equal(r.code, name.split("#")[0], name + " " + JSON.stringify(replayEvidence(r)))
    assert.equal(counter.calls, 0, name + ": identity is checked before any Oracle call")
  }
  const late = {
    "after-fingerprint-mismatch": r => { r.accepted[0].afterStateFingerprint = "sha256:" + "e".repeat(64) },
    "final-fingerprint-mismatch": r => { r.finalFingerprint = "sha256:" + "d".repeat(64) },
  }
  for (const [name, edit] of Object.entries(late)) {
    const r = await replayViewportRun({ run: tamper(edit), plan, viewports: viewportsFor(plan, browser), pipeline, guards: GUARDS })
    assert.equal(r.ok, false, name)
    assert.equal(r.code, name, JSON.stringify(replayEvidence(r)))
  }
  const otherPlan = await replayViewportRun({ run, plan: planFor(REVERSED), viewports: viewportsFor(planFor(REVERSED), browser), pipeline, guards: GUARDS })
  assert.equal(otherPlan.code, "plan-mismatch")
  console.log("CP3_TAMPER_EVIDENCE " + JSON.stringify({ upfront: Object.keys(upfront), late: Object.keys(late) }))
})

test("CP3 real Chromium pre-gate: explicit-write, frame-constraint conflict and missing evidence stop with zero Proposer calls", { timeout: 300000 }, async () => {
  const variants = {
    "explicit-write": { make: p => explicitViewportsFor(p, browser), pipeline: pipelineFor(browser),
      stopReason: "non-patchable:no-patch-scope", gate: "no-patch-scope" },
    "frame-constraint-conflict": { make: p => frameConflictViewportsFor(p, browser), pipeline: pipelineFor(browser),
      stopReason: "non-patchable:no-patch-scope", gate: "no-patch-scope" },
    "missing-evidence": { make: p => viewportsFor(p, null), pipeline: pipelineFor(null),
      stopReason: "non-patchable:evidence-unavailable", gate: "baseline-unavailable" },
  }
  for (const [name, v] of Object.entries(variants)) {
    const plan = planFor(ORDER)
    const proposer = scriptedProposer([ctx => [weightProposal(ctx, 0.4)]])
    const run = await loop({ caseId: "2B/cp3-" + name, plan, viewports: v.make(plan), pipeline: v.pipeline, proposer })
    console.log("CP3_GATE_EVIDENCE " + JSON.stringify({ name, ...evidenceOf(run),
      summaries: run.finalSummaries.map(s => [s.environmentId, s.availability, s.runtimeStatus]) }))
    assert.equal(run.status, "blocked", name)
    assert.equal(run.stopReason, v.stopReason, name)
    assert.equal(run.gate, v.gate, name)
    assert.equal(run.proposerCalls, 0, name)
    assert.deepEqual(proposer.calls, [], name)
    assert.deepEqual(run.accepted, [], name)
    assert.deepEqual(run.proposals, [], name)
    assert.equal(run.finalFingerprint, run.initialFingerprint, name)
    assert.ok(run.blocking.length > 0, name)
    if (name === "missing-evidence") {
      assert.ok(run.finalSummaries.every(s => s.availability !== "available"), name)
      assert.deepEqual(run.blocking, ["narrow", "wide"])
    } else {
      assert.equal(run.finalSummaries.find(s => s.environmentId === "wide").runtimeStatus, "violated", name)
      assert.ok(run.blocking.every(c => !PATCHABLE.includes(c)), name + " " + JSON.stringify(run.blocking))
    }
  }
})

test("CP3 real Chromium: an L0 rejection in one viewport commits nothing and evaluates nothing", { timeout: 300000 }, async () => {
  const plan = planFor(ORDER), pipeline = pipelineFor(browser)
  const guards = { ...GUARDS, checkL0: args => (args.state.X.environments[0].id === "wide"
    ? { ok: false, rule: "R1", code: "cp3-injected-wide-l0", oracleCalls: 0 } : GUARDS.checkL0(args)) }
  const proposer = scriptedProposer([ctx => [weightProposal(ctx, 0.4)]])
  const run = await runViewportLoop({ caseId: "2B/cp3-l0-one-viewport", plan, viewports: viewportsFor(plan, browser), pipeline, guards, proposer })
  assert.equal(run.status, "stopped")
  assert.deepEqual([run.proposals[0].rule, run.proposals[0].code, run.proposals[0].environmentId], ["R1", "cp3-injected-wide-l0", "wide"])
  assert.equal(run.viewportEvaluations, 2, "only the initial evaluation ran")
  assert.deepEqual(run.accepted, [])
  assert.equal(run.finalFingerprint, run.initialFingerprint)
})

test("CP3 real Chromium: a thrown second-viewport evaluation is unavailable with zero partial commit and replay null", { timeout: 300000 }, async () => {
  const plan = planFor(ORDER), pipeline = pipelineFor(browser)
  const viewports = failingAfter(viewportsFor(plan, browser), "wide", 1, () => {
    const error = new Error("cp3 injected wide failure sk-cp3secret1234567890")
    error.name = "InjectedViewportError"
    return error
  })
  const proposer = scriptedProposer([ctx => [weightProposal(ctx, 0.4)]])
  const run = await loop({ caseId: CASES.fit, plan, viewports, pipeline, proposer })
  console.log("CP3_FAILURE_EVIDENCE " + JSON.stringify({ ...evidenceOf(run), partialRun: run.partialRun }))
  assert.equal(run.status, "unavailable")
  assert.equal(run.stopReason, "evaluation-failed")
  assert.equal(run.replay, null)
  assert.deepEqual(run.accepted, [])
  assert.equal(run.finalFingerprint, run.initialFingerprint)
  assert.deepEqual(run.finalJointPhi, run.initialJointPhi)
  assert.equal(run.viewportEvaluations, 4)
  assert.equal(run.proposals[0].outcome, "unavailable")
  assert.deepEqual(run.partialRun.completed.map(v => v.environmentId), ["narrow"])
  assert.deepEqual([run.partialRun.round, run.partialRun.proposalIndex], [1, 0])
  assert.equal(run.partialRun.completed[0].summary.stage, "pass")
  const f = run.failure
  assert.deepEqual([f.caseId, f.viewportId, f.round, f.phase, f.errorName], [CASES.fit, "wide", 1, "oracle", "InjectedViewportError"])
  assert.match(f.message, /cp3 injected wide failure \[REDACTED\]/)
  assert.doesNotMatch(JSON.stringify(run), /cp3secret/)
  RUNS.failed = { run, replay: null }
})

test("CP3: cross-viewport pass metrics are derived from the real runs and replays", () => {
  const swap = [RUNS[CASES.swap + ":narrow>wide"], RUNS[CASES.swap + ":wide>narrow"]]
  assert.ok(swap.every(Boolean) && RUNS[CASES.fit] && RUNS.failed)
  const cases = [{ caseId: CASES.swap, kind: "falsification", runs: swap }, { caseId: CASES.fit, kind: "convergence", runs: [RUNS[CASES.fit]] }]
  const m = deriveCrossViewportMetrics(cases)
  console.log("CP3_METRICS " + JSON.stringify(m))
  assert.deepEqual([m.crossViewportFalsificationPass, m.crossViewportConvergencePass, m.crossViewportPass], [1, 1, 2])
  const broken = deriveCrossViewportMetrics([
    { caseId: CASES.swap, kind: "falsification", runs: [swap[0], { ...swap[1], replay: { ...swap[1].replay, ok: false } }] },
    { caseId: CASES.fit, kind: "convergence", runs: [{ ...RUNS[CASES.fit], replay: null }] },
    { caseId: "2B/cp3-failed", kind: "convergence", runs: [RUNS.failed] },
  ])
  assert.deepEqual([broken.crossViewportFalsificationPass, broken.crossViewportConvergencePass, broken.crossViewportPass], [0, 0, 0])
  assert.throws(() => deriveCrossViewportMetrics([cases[0], cases[0]]), /viewport-metrics:/)
  assert.throws(() => deriveCrossViewportMetrics([{ caseId: "x", kind: "other", runs: [] }]), /viewport-metrics:/)
})
