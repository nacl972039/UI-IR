import { test, before as beforeAll, after as afterAll } from "node:test"
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { instantiateViewportFrame } from "../src/layout-phase2b/viewport-plan.js"
import { evaluateViewportPlan } from "../src/layout-phase2b/evaluation.js"
import { checkCrossViewportL2, measureJointPhi, viewportPhi } from "../src/layout-phase2b/acceptance.js"
import { phase2aAccept, phase2aPhi } from "../src/layout-phase2a/acceptance.js"
import { CASES, WEIGHT_PATH, planFor, pipelineFor, viewportsFor, applySharedWeight, sharedView } from "./fixtures/layout-phase2b/cp2-cases.mjs"

const ORDER = ["narrow", "wide"]
const REVERSED = ["wide", "narrow"]
const lexLess = (l, r) => {
  for (let i = 0; i < l.length; i += 1) if (l[i] !== r[i]) return l[i] < r[i]
  return false
}
// The certified per-viewport Phi writes -0 for an empty Pc; Phase 2B never emits negative zero.
const norm = p => p.map(x => x + 0)
const key = (env, constraintId, occurrence = 1) =>
  JSON.stringify([env, "candidate-a", "a", "size-bounds", "size.inline", constraintId, occurrence])
const ok = (env, c) => ({ key: key(env, c), status: "pass", excessLu6: 0 })
const bad = (env, c, excessLu6) => ({ key: key(env, c), status: "violated", excessLu6 })
const view = (environmentId, o = {}) => ({ environmentId, planDigest: null, availability: "available", runtimeStatus: "violated",
  terminal: null, stage: "runtime", rank: 4, candidateId: "candidate-a", Pc: [], Pi: [], scopeNodes: [], violationCount: 0,
  residualLu6: 0, assertions: [], ...o })
const l2 = (before, after, order = ORDER) => checkCrossViewportL2({ order, before, after })
const brief = r => JSON.stringify({ ok: r.ok, rule: r.rule, code: r.code, environmentId: r.environmentId, reason: r.reason, error: r.error })

// Ported from the deliberately RED cp2-contract stub: same numbers, real CP2 API and the rule/code split.
test("CP2 contract: joint Phi preserves ordered rank, Pc, violations and residual quanta", () => {
  const views = [view("narrow", { runtimeStatus: "pass", Pc: [key("narrow", "a-min")] }),
    view("wide", { violationCount: 1, residualLu6: 341 })]
  assert.deepEqual(measureJointPhi({ order: ORDER, views }), [-4, -8, -1, 1, 341])
  assert.deepEqual(measureJointPhi({ order: REVERSED, views: [...views].reverse() }), [-4, -8, -1, 1, 341])
  assert.deepEqual(measureJointPhi({ order: ORDER, views: [view("narrow", { rank: 5, stage: "pass" }), view("wide")] }).slice(0, 2), [-4, -9])
  assert.deepEqual(measureJointPhi({ order: ORDER, views: [view("narrow", { residualLu6: 7 }), view("wide", { residualLu6: 7 })], epsilonLu6: 4 })[4], 2)
})

const STUB_BEFORE = [
  view("narrow", { runtimeStatus: "pass", Pc: [key("narrow", "a-min")], assertions: [ok("narrow", "a-min"), ok("narrow", "a-max")] }),
  view("wide", { violationCount: 1, residualLu6: 341, assertions: [ok("wide", "a-min"), bad("wide", "a-max", 341)] }),
]
const STUB_AFTER = [
  view("narrow", { violationCount: 1, residualLu6: 26, assertions: [bad("narrow", "a-min", 26), ok("narrow", "a-max")] }),
  view("wide", { runtimeStatus: "pass", Pc: [key("wide", "a-max")], assertions: [ok("wide", "a-min"), ok("wide", "a-max")] }),
]

test("CP2 contract: lower aggregate residual cannot hide loss of a passing viewport", () => {
  assert.ok(lexLess(measureJointPhi({ order: ORDER, views: STUB_AFTER }), measureJointPhi({ order: ORDER, views: STUB_BEFORE })))
  for (const order of [ORDER, REVERSED]) {
    const d = l2(STUB_BEFORE, STUB_AFTER, order)
    assert.equal(d.ok, false)
    assert.equal(d.rule, "l2")
    assert.equal(d.code, "cross-viewport-regression")
    assert.equal(d.environmentId, "narrow")
    assert.equal(d.oracleCalls, 0)
    assert.deepEqual(d.detail.regressions.map(r => r.environmentId), ["narrow"])
    const r = d.detail.regressions[0]
    assert.deepEqual(r.phiBefore, [-4, -1, 0, 0])
    assert.deepEqual(r.phiAfter, [-4, 0, 1, 26])
    assert.deepEqual(r.lostPc, [key("narrow", "a-min")])
    assert.deepEqual(r.lostAssertions, [{ key: key("narrow", "a-min"), before: "pass", after: "violated" }])
  }
})

test("CP2 L2: a lost passing assertion key is rejected even when that viewport's Phi and the joint Phi improve", () => {
  const before = [view("narrow", { violationCount: 1, residualLu6: 100, assertions: [ok("narrow", "a-min"), bad("narrow", "a-max", 100)] }),
    view("wide", { violationCount: 1, residualLu6: 50, assertions: [bad("wide", "a-min", 50)] })]
  const after = [view("narrow", { violationCount: 1, residualLu6: 10, assertions: [bad("narrow", "a-min", 10), ok("narrow", "a-max")] }),
    view("wide", { runtimeStatus: "pass", rank: 5, stage: "pass", assertions: [ok("wide", "a-min")] })]
  assert.ok(lexLess(viewportPhi(after[0]), viewportPhi(before[0])))
  assert.ok(lexLess(measureJointPhi({ order: ORDER, views: after }), measureJointPhi({ order: ORDER, views: before })))
  const d = l2(before, after)
  assert.equal(d.code, "cross-viewport-regression")
  assert.equal(d.environmentId, "narrow")
  assert.deepEqual(d.detail.regressions[0].lostAssertions, [{ key: key("narrow", "a-min"), before: "pass", after: "violated" }])
  assert.equal(d.detail.regressions[0].phiWorse, false)
})

test("CP2 L2: a viewport degraded to unavailable or inconclusive is rejected and never folded into joint Phi", () => {
  for (const availability of ["unavailable", "inconclusive"]) {
    const before = [view("narrow", { runtimeStatus: "pass", assertions: [ok("narrow", "a-min")] }),
      view("wide", { violationCount: 1, residualLu6: 9, assertions: [bad("wide", "a-min", 9)] })]
    const after = [view("narrow", { availability, runtimeStatus: availability, violationCount: 1,
      assertions: [{ key: key("narrow", "a-min"), status: "inconclusive", excessLu6: 0 }] }),
    view("wide", { runtimeStatus: "pass", rank: 5, stage: "pass", assertions: [ok("wide", "a-min")] })]
    assert.throws(() => measureJointPhi({ order: ORDER, views: after }), /joint-phi-unavailable:narrow/)
    const d = l2(before, after)
    assert.equal(d.code, "cross-viewport-regression", availability)
    assert.equal(d.environmentId, "narrow")
    assert.equal(d.detail.regressions[0].unavailable, availability)
    assert.equal(d.detail.jointAfter, null)
  }
  const d = l2([view("narrow", { availability: "unavailable" }), view("wide")], [view("narrow"), view("wide")])
  assert.equal(d.ok, false)
  assert.equal(d.rule, "evidence")
  assert.equal(d.code, "baseline-unavailable")
})

test("CP2 L2: a stage advance does not exempt Pc, P_i^out or assertion retention", () => {
  const before = [view("narrow", { Pc: [key("narrow", "a-max")], violationCount: 1, residualLu6: 5,
    assertions: [bad("narrow", "a-min", 5), ok("narrow", "a-max")] }), view("wide")]
  const after = [view("narrow", { rank: 5, stage: "pass", runtimeStatus: "pass", assertions: [ok("narrow", "a-min")] }), view("wide")]
  const d = l2(before, after)
  assert.equal(d.code, "cross-viewport-regression")
  const r = d.detail.regressions[0]
  assert.equal(r.environmentId, "narrow")
  assert.ok(lexLess(r.phiAfter, r.phiBefore), "the viewport Phi itself improved by stage advance")
  assert.deepEqual(r.lostPc, [key("narrow", "a-max")])
  assert.deepEqual(r.lostAssertions, [{ key: key("narrow", "a-max"), before: "pass", after: null }])
})

test("CP2 L2: same-stage residual excess of a violated assertion key may not grow", () => {
  const before = [view("narrow", { violationCount: 1, residualLu6: 50, assertions: [bad("narrow", "a-min", 50)] }), view("wide")]
  const after = [view("narrow", { Pc: [key("narrow", "a-max")], violationCount: 1, residualLu6: 60,
    assertions: [bad("narrow", "a-min", 60), ok("narrow", "a-max")] }), view("wide")]
  assert.ok(lexLess(viewportPhi(after[0]), viewportPhi(before[0])))
  const d = l2(before, after)
  assert.equal(d.code, "cross-viewport-regression")
  assert.deepEqual(d.detail.regressions[0].residualIncreases, [{ key: key("narrow", "a-min"), beforeLu6: 50, afterLu6: 60, after: "violated" }])
})

test("CP2 L2: P_i^out is compared against each viewport's own scope", () => {
  const before = [view("narrow", { Pi: [{ key: "pi-b", nodes: ["b"] }, { key: "pi-a", nodes: ["a"] }], scopeNodes: ["a"] }), view("wide")]
  const lost = l2(before, [view("narrow", { Pi: [{ key: "pi-a", nodes: ["a"] }] }), view("wide")])
  assert.equal(lost.code, "cross-viewport-regression")
  assert.deepEqual(lost.detail.regressions[0].lostPiOut, ["pi-b"])
  const inScope = l2(before, [view("narrow", { Pi: [{ key: "pi-b", nodes: ["b"] }] }), view("wide")])
  assert.equal(inScope.code, "joint-phi-not-decreasing")
})

test("CP2 L2 fails closed on viewport set, binding, terminal and unchanged states", () => {
  const two = [view("narrow"), view("wide")]
  for (const [name, b, a] of [["missing", [view("narrow")], two], ["duplicate", two, [view("narrow"), view("narrow")]],
    ["extra", two, [...two, view("extra")]], ["renamed", two, [view("narrow"), view("wide2")]]]) {
    const d = l2(b, a)
    assert.equal(d.ok, false, name)
    assert.equal(d.rule, "evidence", name)
    assert.equal(d.code, "viewport-set-mismatch", name)
  }
  assert.throws(() => measureJointPhi({ order: ORDER, views: [view("narrow")] }), /viewport-set-mismatch/)
  const bound = checkCrossViewportL2({ order: ORDER, planDigest: "sha256:" + "0".repeat(64), before: two, after: two })
  assert.equal(bound.rule, "evidence")
  assert.equal(bound.code, "viewport-binding-mismatch")
  const same = l2(two, two)
  assert.equal(same.ok, false)
  assert.equal(same.rule, "l2")
  assert.equal(same.code, "joint-phi-not-decreasing")
  assert.deepEqual(same.detail.jointBefore, same.detail.jointAfter)
  const terminal = l2(two, [view("narrow", { terminal: "artifact-unlocatable" }), view("wide")])
  assert.equal(terminal.code, "cross-viewport-regression")
  assert.equal(terminal.detail.regressions[0].terminal, "artifact-unlocatable")
  assert.throws(() => l2(two, [view("narrow", { rank: 4.5 }), view("wide")]), /viewport-acceptance:/)
})

let browser
beforeAll(async () => { browser = await chromium.launch({ headless: true }) })
afterAll(async () => { await browser?.close() })

async function evaluated(plan, viewports) {
  const r = await evaluateViewportPlan({ plan, viewports, pipeline: pipelineFor(browser) })
  assert.equal(r.ok, true, brief(r))
  assert.deepEqual(r.viewports.map(v => v.environmentId), [...plan.order])
  assert.ok(r.viewports.every(v => v.summary.planDigest === plan.digest && v.visual === null))
  return r
}
const summaries = r => r.viewports.map(v => v.summary)
const statusOf = r => Object.fromEntries(r.viewports.map(v => [v.environmentId, v.summary.runtimeStatus]))
const phisOf = r => Object.fromEntries(r.viewports.map(v => [v.environmentId, viewportPhi(v.summary)]))
function authorization(r) {
  const wide = r.viewports.find(v => v.environmentId === "wide")
  assert.ok(wide.scope.irInferred.includes(WEIGHT_PATH), JSON.stringify(wide.scope))
  return { records: wide.records, scope: wide.scope }
}
const SWAP = {}

for (const order of [ORDER, REVERSED]) {
  test("CP2 real Chromium: " + CASES.swap + " rejected as cross-viewport-regression on narrow, order " + order.join(">"), { timeout: 300000 }, async () => {
    const plan = planFor(order), viewports = viewportsFor(plan, browser)
    const s0 = await evaluated(plan, viewports)
    const s1 = await evaluated(plan, applySharedWeight(viewports, authorization(s0), 0.1))
    const d = checkCrossViewportL2({ order: plan.order, planDigest: plan.digest, before: summaries(s0), after: summaries(s1) })
    SWAP[order.join(">")] = { phiBefore: phisOf(s0), phiAfter: phisOf(s1), decision: d }
    console.log("CP2_CHROMIUM_EVIDENCE " + JSON.stringify({ case: CASES.swap, order, ...SWAP[order.join(">")] }))
    assert.deepEqual(statusOf(s0), { narrow: "pass", wide: "violated" })
    assert.deepEqual(statusOf(s1), { narrow: "violated", wide: "pass" })
    assert.equal(d.ok, false)
    assert.equal(d.rule, "l2")
    assert.equal(d.code, "cross-viewport-regression")
    assert.equal(d.environmentId, "narrow")
    assert.deepEqual(d.detail.regressions.map(r => r.environmentId), ["narrow"])
    const narrow = d.detail.regressions[0]
    assert.ok(narrow.lostAssertions.some(a => JSON.parse(a.key)[0] === "narrow" && JSON.parse(a.key)[5] === "a-range"
      && a.after === "violated"), JSON.stringify(narrow))
    assert.ok(narrow.phiWorse && lexLess(narrow.phiBefore, narrow.phiAfter), JSON.stringify(narrow))
  })
}

test("CP2: C-L2a swap verdict, per-viewport Phi and joint Phi are viewport-order invariant", () => {
  const a = SWAP["narrow>wide"], b = SWAP["wide>narrow"]
  assert.ok(a && b, "both real Chromium orders ran")
  assert.deepEqual(a.phiBefore, b.phiBefore)
  assert.deepEqual(a.phiAfter, b.phiAfter)
  assert.deepEqual(a.decision.detail.jointBefore, b.decision.detail.jointBefore)
  assert.deepEqual(a.decision.detail.jointAfter, b.decision.detail.jointAfter)
  assert.deepEqual(a.decision.detail.regressions, b.decision.detail.regressions)
})

test("CP2 real Chromium: " + CASES.fit + " accepted with strictly decreasing joint Phi", { timeout: 300000 }, async () => {
  const plan = planFor(ORDER), viewports = viewportsFor(plan, browser)
  const s0 = await evaluated(plan, viewports)
  const s1 = await evaluated(plan, applySharedWeight(viewports, authorization(s0), 0.4))
  const d = checkCrossViewportL2({ order: plan.order, planDigest: plan.digest, before: summaries(s0), after: summaries(s1) })
  console.log("CP2_CHROMIUM_EVIDENCE " + JSON.stringify({ case: CASES.fit, order: plan.order, phiBefore: phisOf(s0), phiAfter: phisOf(s1), decision: d }))
  assert.deepEqual(statusOf(s0), { narrow: "pass", wide: "violated" })
  assert.deepEqual(statusOf(s1), { narrow: "pass", wide: "pass" })
  assert.equal(d.ok, true, JSON.stringify(d))
  assert.equal(d.rule, "l2")
  assert.equal(d.code, "joint-phi-decrease")
  assert.ok(lexLess(d.detail.jointAfter, d.detail.jointBefore))
  assert.deepEqual(s1.viewports.map(v => v.summary.stage), ["pass", "pass"])
  assert.deepEqual(d.detail.jointAfter.slice(0, 2), [-5, -10])
  for (const v of s1.viewports) {
    const b = s0.viewports.find(x => x.environmentId === v.environmentId)
    assert.ok(!lexLess(viewportPhi(b.summary), viewportPhi(v.summary)), v.environmentId)
  }
})

test("CP2 real Chromium: a single-viewport plan keeps Phase 2A measurement and guard semantics", { timeout: 300000 }, async () => {
  const plan = planFor(["wide"]), viewports = viewportsFor(plan, browser)
  const s0 = await evaluated(plan, viewports)
  const s1 = await evaluated(plan, applySharedWeight(viewports, authorization(s0), 0.4))
  for (const r of [s0, s1]) {
    const v = r.viewports[0], phi = norm(phase2aPhi(v.measured))
    assert.deepEqual(viewportPhi(v.summary), phi)
    assert.deepEqual(measureJointPhi({ order: plan.order, views: [v.summary] }), [phi[0], phi[0], phi[1], phi[2], phi[3]])
  }
  const expected = [["advance", s0, s1, "stage-advance", true, "joint-phi-decrease"],
    ["regression", s1, s0, "stage-regression", false, "cross-viewport-regression"],
    ["unchanged", s0, s0, "phi-not-decreasing", false, "joint-phi-not-decreasing"]]
  for (const [name, b, a, rule2a, accepted, code] of expected) {
    const theirs = phase2aAccept({ before: b.viewports[0].measured, after: a.viewports[0].measured, scope: b.viewports[0].scope })
    const ours = checkCrossViewportL2({ order: plan.order, planDigest: plan.digest, before: summaries(b), after: summaries(a) })
    assert.equal(theirs.accepted, accepted, name)
    assert.equal(theirs.rule, rule2a, name)
    assert.equal(ours.ok, accepted, name)
    assert.equal(ours.code, code, name)
    assert.deepEqual(ours.detail.regressions?.[0]?.phiBefore ?? ours.detail.jointBefore.filter((_, i) => i !== 1), norm(theirs.phiBefore), name)
  }
})

test("CP2 real Chromium: evidence binding fails closed and keeps only completed records, never a partial commit", { timeout: 300000 }, async () => {
  const plan = planFor(ORDER), pipeline = pipelineFor(browser)
  let calls = 0
  const [narrow, wide] = viewportsFor(plan, browser).map(v => ({ ...v, oracle: async args => { calls += 1; return v.oracle(args) } }))
  const run = (viewports, p = plan) => evaluateViewportPlan({ plan: p, viewports, pipeline })
  const expectFail = (r, rule, code) => {
    assert.equal(r.ok, false, brief(r))
    assert.equal(r.rule, rule, brief(r))
    assert.equal(r.code, code, brief(r))
    assert.equal("viewports" in r, false)
  }
  for (const list of [[narrow], [narrow, narrow], [narrow, wide, wide], [narrow, wide, { ...wide, environmentId: "extra" }],
    [wide, { ...narrow, environmentId: "narrow2" }]]) {
    const r = await run(list)
    expectFail(r, "evidence", "viewport-set-mismatch")
    assert.deepEqual(r.completed, [])
  }
  const uncertified = await run([narrow, wide], structuredClone(plan))
  expectFail(uncertified, "evidence", "viewport-binding-mismatch")
  assert.equal(uncertified.reason, "uncertified-plan")
  const other = planFor(ORDER, p => { p.frame.insetInlineStartLu = 8 })
  const forgedEnv = structuredClone(narrow.state.X)
  forgedEnv.environments[0].viewportLu.inline = 999
  const forgedRoot = structuredClone(narrow.state.X)
  forgedRoot.candidates[0].nodes[0].size.inline.value.valueLu = 500
  const pre = {
    "instance-environment": { ...narrow, instance: wide.instance },
    "plan-digest": { ...narrow, instance: instantiateViewportFrame({ plan: other, view: sharedView(), environmentId: "narrow" }) },
    "uncertified-instance": { ...narrow, instance: structuredClone(narrow.instance) },
    "state-environment": { ...narrow, state: { ...narrow.state, X: forgedEnv } },
    "frozen-environment": { ...narrow, frozen: wide.frozen },
    "frame-root": { ...narrow, state: { ...narrow.state, X: forgedRoot } },
  }
  for (const [reason, entry] of Object.entries(pre)) {
    const r = await run([entry, wide])
    expectFail(r, "evidence", "viewport-binding-mismatch")
    assert.equal(r.reason, reason)
    assert.equal(r.environmentId, "narrow")
    assert.deepEqual(r.completed, [])
  }
  assert.equal(calls, 0, "pre-oracle binding failures never reach the Oracle")
  const real = await run([narrow, wide])
  assert.equal(real.ok, true, brief(real))
  assert.equal(calls, 2)
  const [rn, rw] = real.viewports
  const cached = (entry, result) => ({ ...entry, oracle: async () => result })
  const g = rn.result.runtime.byEnvironment[0]
  const withGroups = (r, groups) => ({ ...r, runtime: { ...r.runtime, byEnvironment: groups } })
  const post = {
    "runtime-environment-id": rw.result,
    "artifact-digest": { ...rn.result, lowering: { ...rn.result.lowering, source: rn.result.lowering.source + " <!-- swapped -->" } },
    "observation-environment": withGroups(rn.result, [{ ...g, observation: { ...g.observation,
      environment: { ...g.observation.environment, viewportLu: { inline: 999, block: 800 } } } }]),
    "runtime-environment-count": withGroups(rn.result, [g, rw.result.runtime.byEnvironment[0]]),
  }
  for (const [reason, result] of Object.entries(post)) {
    const r = await run([cached(narrow, result), wide])
    expectFail(r, "evidence", "viewport-binding-mismatch")
    assert.equal(r.reason, reason)
    assert.equal(r.environmentId, "narrow")
    assert.deepEqual(r.completed, [])
  }
  const partial = await run([cached(narrow, rn.result), { ...wide, instance: narrow.instance }])
  expectFail(partial, "evidence", "viewport-binding-mismatch")
  assert.equal(partial.environmentId, "wide")
  assert.deepEqual(partial.completed.map(v => v.environmentId), ["narrow"])
  assert.deepEqual(partial.completed[0].summary, rn.summary)
  const thrown = await run([cached(narrow, rn.result), { ...wide, oracle: async () => { throw new Error("cp2-injected-oracle-failure") } }])
  expectFail(thrown, "evaluation", "viewport-evaluation-failed")
  assert.equal(thrown.environmentId, "wide")
  assert.match(thrown.error, /cp2-injected-oracle-failure/)
  assert.deepEqual(thrown.completed.map(v => v.environmentId), ["narrow"])
  assert.equal(calls, 2, "every adversarial variant after the real run reused bound results")
  console.log("CP2_BINDING_EVIDENCE " + JSON.stringify({ pre: Object.keys(pre), post: Object.keys(post), oracleCalls: calls }))
})

test("CP2 Part B slot: visual stays null; the hook sees only a frozen geometry snapshot and never moves Phi or L2", { timeout: 300000 }, async () => {
  const plan = planFor(["narrow"]), viewports = viewportsFor(plan, browser), pipeline = pipelineFor(browser)
  const plainRun = await evaluateViewportPlan({ plan, viewports, pipeline })
  const seen = []
  const hooked = await evaluateViewportPlan({ plan, viewports, pipeline, afterViewportGeometry: async args => {
    seen.push(args)
    assert.throws(() => { args.geometry.nodes[0].borderBox.inlineExtentLu = 1 }, TypeError)
    return { kind: "visual-observation", score: 1 }
  } })
  for (const r of [plainRun, hooked]) {
    assert.equal(r.ok, true, brief(r))
    assert.equal(r.viewports[0].visual, null)
  }
  assert.equal(seen.length, 1)
  assert.deepEqual(Object.keys(seen[0]).sort(), ["environmentId", "geometry"])
  assert.equal(seen[0].environmentId, "narrow")
  const observed = hooked.viewports[0].result.runtime.byEnvironment[0].observation
  assert.notEqual(seen[0].geometry, observed)
  assert.equal(Object.isFrozen(seen[0].geometry), true)
  assert.deepEqual(seen[0].geometry, structuredClone(observed))
  assert.deepEqual(hooked.viewports[0].summary, plainRun.viewports[0].summary)
  assert.deepEqual(viewportPhi(hooked.viewports[0].summary), viewportPhi(plainRun.viewports[0].summary))
  const same = checkCrossViewportL2({ order: plan.order, planDigest: plan.digest, before: summaries(plainRun), after: summaries(hooked) })
  assert.equal(same.code, "joint-phi-not-decreasing")
})
