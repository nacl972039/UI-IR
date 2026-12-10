// Phase 2B independent replay (CP3) and derived cross-viewport metrics. Replay first binds every accepted transaction
// to exactly one recorded proposal (round + digest), its index, its recomputed digest, its accepted outcome and the
// fingerprint chain, with zero Oracle calls. Only then does it re-run each transaction from fresh viewports with the
// injected guards: L0 in every viewport, evaluation, R2b per viewport and the cross-viewport L2 guard.
import { checkCrossViewportL2 } from "./acceptance.js"
import { evaluateViewportPlan } from "./evaluation.js"
import { viewportCanonicalDigest as digest } from "./viewport-plan.js"
import { isViewportGuards, viewportArtifactDigests, viewportAuthorization, viewportPreGate, viewportProposalDigest,
  viewportSharedFingerprint, viewportStatesOf } from "./loop.js"

const KINDS = new Set(["falsification", "convergence"])
const isRecord = v => v !== null && typeof v === "object" && !Array.isArray(v)
const metricFail = reason => { throw new TypeError("viewport-metrics:" + reason) }

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

export async function replayViewportRun({ run, plan, viewports, pipeline, guards } = {}) {
  let acceptedTransactions = 0, viewportChecks = 0
  const steps = []
  const done = (ok, code, extra = {}) => deepFreeze({ ok, rule: "replay", code, environmentId: null, acceptedTransactions,
    viewportChecks, finalFingerprint: null, finalArtifactDigests: null, steps, ...extra })
  if (!isRecord(run) || !Array.isArray(run.accepted) || !Array.isArray(run.proposals)) return done(false, "run-shape")
  if (!isViewportGuards(guards)) return done(false, "guards")
  if (!isRecord(plan) || typeof plan.digest !== "string" || run.planDigest !== plan.digest) return done(false, "plan-mismatch")
  const gate = viewportPreGate(plan, viewports)
  if (gate) return done(false, gate)
  let entries = plan.order.map(id => viewports.find(v => v.environmentId === id))
  let initial
  try { initial = viewportSharedFingerprint(guards.fingerprint, entries) } catch { return done(false, "initial-fingerprint-unavailable") }
  if (initial !== run.initialFingerprint) return done(false, "initial-fingerprint-mismatch", { finalFingerprint: initial })

  // Static identity binding, before any Oracle call.
  let chain = run.initialFingerprint
  const bound = []
  for (const tx of run.accepted) {
    if (!isRecord(tx)) return done(false, "transaction-shape")
    const matches = run.proposals.filter(p => isRecord(p) && p.round === tx.round && p.proposalDigest === tx.proposalDigest)
    if (matches.length === 0) return done(false, "proposal-not-found")
    if (matches.length > 1) return done(false, "proposal-not-unique")
    const [p] = matches
    if (p.proposalIndex !== tx.proposalIndex) return done(false, "proposal-index-mismatch")
    if (typeof p.proposalDigest !== "string" || viewportProposalDigest(p.proposal) !== p.proposalDigest) {
      return done(false, "proposal-digest-mismatch")
    }
    if (p.outcome !== "accepted") return done(false, "proposal-not-accepted")
    if (tx.beforeStateFingerprint !== chain) return done(false, "before-fingerprint-mismatch")
    chain = tx.afterStateFingerprint
    bound.push({ tx, proposal: p.proposal })
  }

  let before = await evaluateViewportPlan({ plan, viewports: entries, pipeline })
  if (!before.ok) return done(false, "before-evaluation-failed", { environmentId: before.environmentId ?? null })
  const history = new Map(plan.order.map(id => [id, []]))
  for (const { tx, proposal } of bound) {
    const auth = viewportAuthorization(before.viewports, viewportStatesOf(entries))
    if (!auth) return done(false, "no-patch-scope")
    const admitted = new Map()
    for (const id of [...plan.order].sort()) {
      const e = entries.find(x => x.environmentId === id)
      let checked = null
      try {
        checked = guards.checkL0({ state: e.state, frozen: e.frozen, sourceDigests: guards.sourceDigests, scope: auth.scope,
          baseline: e.baseline, proposal: structuredClone(proposal), history: { accepted: [...history.get(id)], rejected: [] } })
      } catch {
        checked = null
      }
      if (!checked?.ok) {
        return done(false, "l0-rejected", { environmentId: id, detail: { rule: checked?.rule ?? null, code: checked?.code ?? null } })
      }
      admitted.set(id, checked)
    }
    const next = entries.map(e => ({ ...e, state: admitted.get(e.environmentId).next }))
    const after = viewportSharedFingerprint(guards.fingerprint, next)
    if (after !== tx.afterStateFingerprint) return done(false, "after-fingerprint-mismatch", { finalFingerprint: after })
    const evaluated = await evaluateViewportPlan({ plan, viewports: next, pipeline })
    if (!evaluated.ok) return done(false, "after-evaluation-failed", { environmentId: evaluated.environmentId ?? null })
    for (const v of evaluated.viewports) {
      const e = entries.find(x => x.environmentId === v.environmentId)
      let checked = null
      try { checked = guards.checkR2b(e.baseline, v.result?.semantic?.grounded?.representativeCandidateId ?? null) } catch { checked = null }
      if (!checked?.ok) return done(false, "r2b-rejected", { environmentId: v.environmentId })
    }
    let l2 = null
    try {
      l2 = checkCrossViewportL2({ order: plan.order, planDigest: plan.digest, before: before.viewports.map(v => v.summary),
        after: evaluated.viewports.map(v => v.summary) })
    } catch {
      l2 = null
    }
    if (!l2?.ok) {
      return done(false, "l2-rejected", { environmentId: l2?.environmentId ?? null, detail: { rule: l2?.rule ?? null, code: l2?.code ?? null } })
    }
    for (const [id, checked] of admitted) history.get(id).push(checked.fingerprint)
    entries = next
    before = evaluated
    acceptedTransactions += 1
    viewportChecks += plan.order.length
    steps.push({ round: tx.round, proposalIndex: tx.proposalIndex, proposalDigest: tx.proposalDigest,
      beforeStateFingerprint: tx.beforeStateFingerprint, afterStateFingerprint: after,
      jointBefore: [...l2.detail.jointBefore], jointAfter: [...l2.detail.jointAfter] })
  }
  const finalFingerprint = viewportSharedFingerprint(guards.fingerprint, entries)
  const finalArtifactDigests = viewportArtifactDigests(before.viewports)
  if (finalFingerprint !== run.finalFingerprint) return done(false, "final-fingerprint-mismatch", { finalFingerprint, finalArtifactDigests })
  if (digest(finalArtifactDigests) !== digest(run.finalArtifactDigests ?? null)) {
    return done(false, "final-artifact-mismatch", { finalFingerprint, finalArtifactDigests })
  }
  return done(true, null, { finalFingerprint, finalArtifactDigests })
}

function falsificationPass({ run, replay }) {
  return isRecord(run) && run.status === "stopped" && Array.isArray(run.accepted) && run.accepted.length === 0
    && typeof run.initialFingerprint === "string" && run.finalFingerprint === run.initialFingerprint
    && Array.isArray(run.proposals) && run.proposals.some(p => p?.outcome === "rejected" && p.code === "cross-viewport-regression")
    && isRecord(replay) && replay.ok === true && replay.acceptedTransactions === 0
}

function convergencePass({ run, replay }) {
  return isRecord(run) && run.status === "converged" && Array.isArray(run.accepted) && run.accepted.length >= 1
    && isRecord(replay) && replay.ok === true && replay.acceptedTransactions === run.accepted.length
    && typeof replay.finalFingerprint === "string" && replay.finalFingerprint === run.finalFingerprint
}

// A case passes only when it has runs and every run (with its replay) passes; an empty run list scores 0.
export function deriveCrossViewportMetrics(cases) {
  if (!Array.isArray(cases)) metricFail("cases")
  const seen = new Set(), rows = []
  for (const c of cases) {
    if (!isRecord(c) || typeof c.caseId !== "string" || !c.caseId) metricFail("case-id")
    if (seen.has(c.caseId)) metricFail("duplicate-case:" + c.caseId)
    if (!KINDS.has(c.kind)) metricFail("kind:" + c.caseId)
    if (!Array.isArray(c.runs)) metricFail("runs:" + c.caseId)
    seen.add(c.caseId)
    const check = c.kind === "falsification" ? falsificationPass : convergencePass
    rows.push({ caseId: c.caseId, kind: c.kind, runs: c.runs.length, pass: c.runs.length > 0 && c.runs.every(r => isRecord(r) && check(r)) })
  }
  const count = kind => rows.filter(r => r.kind === kind && r.pass).length
  const falsification = count("falsification"), convergence = count("convergence")
  return deepFreeze({ crossViewportFalsificationPass: falsification, crossViewportConvergencePass: convergence,
    crossViewportPass: falsification + convergence, cases: rows })
}
