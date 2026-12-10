// Phase 2B CP4 control set, run once against one real Chromium instance with scripted injected proposers only. Every
// loop run, independent replay and Part B probe gets fresh Oracle-counting viewports; no state is shared across runs.
import { evaluateViewportPlan } from "../../../packages/ui-ir/src/layout-phase2b/evaluation.js"
import { runViewportLoop } from "../../../packages/ui-ir/src/layout-phase2b/loop.js"
import { replayViewportRun } from "../../../packages/ui-ir/src/layout-phase2b/replay.js"
import { afterViewportGeometry, viewportCanonicalDigest as digest } from "../../../packages/ui-ir/src/layout-phase2b/viewport-plan.js"
import { CASES, GUARDS, countingViewports, explicitViewportsFor, frameConflictViewportsFor, planFor, pipelineFor,
  scriptedProposer, viewportsFor, weightProposal } from "../../../packages/ui-ir/tests/fixtures/layout-phase2b/cp3-cases.mjs"

export const CP4_ORDER = Object.freeze(["narrow", "wide"])
export const CP4_REVERSED = Object.freeze(["wide", "narrow"])
export const CP4_REUSE_CASE = "2B/cp3-patchid-reuse"
// Phase 2A section 10.2: the historical U10 slot stays unavailable and is never counted as a negative-control pass.
export const CP4_U10 = Object.freeze({ caseId: "U10", availability: "unavailable", reason: "pre-revision-structured-result-missing",
  countedAsNegativePass: false, oracleCalls: 0, proposerCalls: 0,
  source: "docs/superpowers/specs/2026-11-27-ui-ir-phase2a-attributed-patch-loop-design.md#10.2" })

const byEnvironment = (l, r) => (l.environmentId < r.environmentId ? -1 : l.environmentId > r.environmentId ? 1 : 0)
const bindingsOf = list => list.map(v => ({ environmentId: v.environmentId, ...structuredClone(v.instance.binding) })).sort(byEnvironment)

function planRecord(plan, list) {
  const frameBindings = bindingsOf(list)
  return { plan: structuredClone(plan), frameBindings, frameBindingDigest: digest(frameBindings) }
}

async function loopCase({ browser, caseId, order, rounds, metricCase = null, metricKind = null }) {
  const plan = planFor([...order]), pipeline = pipelineFor(browser)
  const loopViews = countingViewports(viewportsFor(plan, browser))
  const proposer = scriptedProposer(rounds)
  const run = await runViewportLoop({ caseId, plan, viewports: loopViews.viewports, pipeline, guards: GUARDS, proposer })
  const replayViews = countingViewports(viewportsFor(plan, browser))
  const replay = await replayViewportRun({ run, plan, viewports: replayViews.viewports, pipeline, guards: GUARDS })
  return { caseId, label: order.join(">"), order: [...order], metricCase, metricKind, ...planRecord(plan, loopViews.viewports),
    scriptedProposerCalls: [...proposer.calls], oracleCalls: { loop: loopViews.counter.calls, replay: replayViews.counter.calls },
    run: structuredClone(run), replay: structuredClone(replay) }
}

async function negativeCase({ name, make, browser }) {
  const plan = planFor([...CP4_ORDER]), pipeline = pipelineFor(browser)
  const views = countingViewports(make(plan))
  const proposer = scriptedProposer([ctx => [weightProposal(ctx, 0.4)]])
  const run = await runViewportLoop({ caseId: "2B/cp3-" + name, plan, viewports: views.viewports, pipeline, guards: GUARDS, proposer })
  return { name, caseId: run.caseId, label: CP4_ORDER.join(">"), order: [...CP4_ORDER], ...planRecord(plan, views.viewports),
    scriptedProposerCalls: [...proposer.calls], oracleCalls: { loop: views.counter.calls }, run: structuredClone(run) }
}

// Part B reservation: every evaluated viewport slot and every frame instance keep visual null, and the read-only
// geometry hook returns null on a frozen snapshot.
async function partBProbe(browser, order, probe) {
  const plan = planFor([...order]), pipeline = pipelineFor(browser)
  const { counter, viewports } = countingViewports(viewportsFor(plan, browser))
  const hookCalls = []
  const hook = async args => {
    const returned = await afterViewportGeometry(args)
    hookCalls.push({ probe, environmentId: args.environmentId, geometryFrozen: Object.isFrozen(args.geometry),
      returned: returned === undefined ? "undefined" : returned })
    return returned
  }
  const evaluation = await evaluateViewportPlan({ plan, viewports, pipeline, afterViewportGeometry: hook })
  const slots = evaluation.ok ? evaluation.viewports.map(v => ({ probe, caseId: CASES.fit, environmentId: v.environmentId,
    visual: v.visual, instanceVisual: viewports.find(x => x.environmentId === v.environmentId).instance.visual,
    stage: v.summary.stage })) : []
  return { probe, order: [...order], planDigest: plan.digest, ok: evaluation.ok, code: evaluation.ok ? null : evaluation.code,
    oracleCalls: counter.calls, hookCalls, slots }
}

function orderInvariance([a, b]) {
  const first = c => c.run.proposals[0] ?? null
  return { caseId: CASES.swap, orders: [a.label, b.label], planDigestsDiffer: a.plan.digest !== b.plan.digest,
    initialFingerprintEqual: a.run.initialFingerprint === b.run.initialFingerprint,
    finalFingerprintEqual: a.run.finalFingerprint === b.run.finalFingerprint,
    initialJointPhiEqual: digest(a.run.initialJointPhi) === digest(b.run.initialJointPhi),
    initialArtifactDigestsEqual: digest(a.run.initialArtifactDigests) === digest(b.run.initialArtifactDigests),
    proposalDigestEqual: first(a) !== null && first(a).proposalDigest === first(b)?.proposalDigest,
    regressionsEqual: digest(first(a)?.detail?.regressions ?? null) === digest(first(b)?.detail?.regressions ?? null) }
}

export async function runCp4Controls(browser) {
  const swap = []
  for (const order of [CP4_ORDER, CP4_REVERSED]) {
    swap.push(await loopCase({ browser, caseId: CASES.swap, order, rounds: [ctx => [weightProposal(ctx, 0.1)]],
      metricCase: CASES.swap, metricKind: "falsification" }))
  }
  const fit = await loopCase({ browser, caseId: CASES.fit, order: CP4_ORDER, rounds: [ctx => [weightProposal(ctx, 0.4)]],
    metricCase: CASES.fit, metricKind: "convergence" })
  const reuse = await loopCase({ browser, caseId: CP4_REUSE_CASE, order: CP4_ORDER,
    rounds: [ctx => [weightProposal(ctx, 0.1, "cp3-shared-fix")], ctx => [weightProposal(ctx, 0.4, "cp3-shared-fix")]] })
  const negatives = [
    await negativeCase({ name: "explicit-write", make: p => explicitViewportsFor(p, browser), browser }),
    await negativeCase({ name: "frame-constraint-conflict", make: p => frameConflictViewportsFor(p, browser), browser }),
    await negativeCase({ name: "missing-evidence", make: p => viewportsFor(p, null), browser: null }),
  ]
  const probes = [await partBProbe(browser, CP4_ORDER, "dual-viewport"), await partBProbe(browser, ["wide"], "single-viewport")]
  return {
    cases: [...swap, fit, reuse], orderInvariance: orderInvariance(swap), negatives, historical: [{ ...CP4_U10 }],
    partB: { probes: probes.map(({ slots, hookCalls, ...rest }) => rest), slots: probes.flatMap(p => p.slots),
      hookCalls: probes.flatMap(p => p.hookCalls), oracleCalls: probes.reduce((t, p) => t + p.oracleCalls, 0) },
  }
}
