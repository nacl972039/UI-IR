// Phase 2B cross-viewport transaction loop (CP3). Each shared-IR proposal is admitted by the injected certified
// per-viewport L0 guard in every viewport, evaluated through evaluateViewportPlan, checked by R2b per viewport and by
// the cross-viewport L2 guard, then committed to every viewport at once or to none. Guards, pipeline and Proposer are
// injected: this directory imports nothing from Phase 2A. Raw evaluation error text never enters a run.
import { createHash } from "node:crypto"
import { checkCrossViewportL2, measureJointPhi } from "./acceptance.js"
import { evaluateViewportPlan } from "./evaluation.js"
import { isCertifiedViewportFrame, isCertifiedViewportPlan, viewportCanonicalDigest as digest } from "./viewport-plan.js"

export const VIEWPORT_LOOP_BUDGETS = Object.freeze({
  maxIterations: 8, maxProposalsPerRound: 3, maxConsecutiveRejections: 4, maxViewportEvaluations: 64,
})

const PATCHABLE = new Set(["implementation-defect", "inferred-conflict", "inferred-runtime-defect"])
// Binding reasons found before the viewport Oracle runs; every other failed viewport counts as an attempted evaluation.
const PRE_BINDING = new Set(["viewport-entry-shape", "uncertified-instance", "instance-environment", "plan-digest",
  "state-environment", "frozen-environment", "frozen-tolerance", "frame-root"])
const KINDS = new Set(["injected", "model"])
const GUARD_FUNCTIONS = ["checkL0", "checkR2b", "fingerprint"]
const MAX_MESSAGE = 300

const fail = reason => { throw new TypeError("viewport-loop:" + reason) }
const isRecord = v => v !== null && typeof v === "object" && !Array.isArray(v)
const sha256 = text => "sha256:" + createHash("sha256").update(text, "utf8").digest("hex")
const byEnvironment = (l, r) => (l.environmentId < r.environmentId ? -1 : l.environmentId > r.environmentId ? 1 : 0)
const summariesOf = evaluation => evaluation.viewports.map(v => v.summary)
const allPass = evaluation => evaluation.viewports.every(v => v.summary.stage === "pass")
export const viewportStatesOf = entries => new Map(entries.map(e => [e.environmentId, e.state]))
export const isViewportGuards = guards => isRecord(guards) && GUARD_FUNCTIONS.every(k => typeof guards[k] === "function")

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function cloneOrNull(value) {
  try { return value === undefined ? null : structuredClone(value) } catch { return null }
}

export function viewportProposalDigest(value) {
  try { return digest(value) } catch { return null }
}

// Bounded, single-line and credential-free: bearer tokens, key=value secrets, sk- keys and dotted JWT-like tokens.
export function redactFailureMessage(value) {
  if (value === undefined || value === null) return ""
  const text = String(value).replace(/\s+/g, " ")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\b(api[_-]?key|access[_-]?token|token|secret|password|authorization)(\s*[=:]\s*)[^\s,;&]+/gi, "$1$2[REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]+/g, "[REDACTED]")
    .replace(/\b[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\b/g, "[REDACTED]")
  return text.length > MAX_MESSAGE ? text.slice(0, MAX_MESSAGE - 3) + "..." : text
}

// Pre-gate (no Oracle call): certified plan, exact viewport set, certified frames over one shared source view.
export function viewportPreGate(plan, viewports) {
  if (!isCertifiedViewportPlan(plan)) return "uncertified-plan"
  const list = Array.isArray(viewports) ? viewports : []
  const ids = list.map(v => (isRecord(v) ? v.environmentId : undefined))
  if (list.length !== plan.order.length || new Set(ids).size !== ids.length || ids.some(id => !plan.order.includes(id))) {
    return "viewport-set-mismatch"
  }
  const sources = new Set()
  for (const entry of list) {
    if (!isCertifiedViewportFrame(entry.instance)) return "shared-source-view"
    sources.add(entry.instance.binding.sourceViewDigest)
  }
  return sources.size === 1 ? null : "shared-source-view"
}

// Shared state identity: per-viewport guard fingerprints sorted by environment id, so it is viewport-order invariant.
export function viewportSharedFingerprint(fingerprint, entries) {
  return digest(entries.map(e => ({ environmentId: e.environmentId, fingerprint: fingerprint(e.state) })).sort(byEnvironment))
}

export function viewportArtifactDigests(views) {
  const digests = {}
  for (const v of [...views].sort(byEnvironment)) {
    const bound = v.result?.runtime?.byEnvironment?.[0]?.evidence?.artifactDigest
    const source = v.result?.lowering?.source
    digests[v.environmentId] = typeof bound === "string" ? bound : typeof source === "string" ? sha256(source) : null
  }
  return digests
}

function readInferred(view, path) {
  if (typeof path !== "string") return null
  const first = path.indexOf("/"), second = path.indexOf("/", first + 1)
  if (first < 0 || second < 0) return null
  const candidate = (Array.isArray(view?.candidates) ? view.candidates : []).find(c => c?.candidateId === path.slice(0, first))
  let value = (Array.isArray(candidate?.nodes) ? candidate.nodes : []).find(n => n?.nodeId === path.slice(first + 1, second))
  for (const key of path.slice(second + 1).replace(/^@/, "").split(".")) {
    value = value !== null && typeof value === "object" && Object.hasOwn(value, key) ? value[key] : undefined
  }
  return cloneOrNull(value)
}

// The authorizing viewport is the first, by sorted environment id, whose harness scope has inferred IR paths.
export function viewportAuthorization(views, states) {
  const auth = [...views].sort(byEnvironment).find(v => Array.isArray(v.scope?.irInferred) && v.scope.irInferred.length > 0)
  if (!auth) return null
  const records = Array.isArray(auth.records) ? auth.records : []
  const resultDigest = records.map(r => r?.oracleRun?.resultDigest).find(d => typeof d === "string") ?? viewportProposalDigest(auth.result)
  const recordIds = Array.isArray(auth.scope.recordIds) ? [...auth.scope.recordIds] : []
  const view = states.get(auth.environmentId)?.X
  const inferred = Object.fromEntries(auth.scope.irInferred.map(path => [path, readInferred(view, path)]))
  return { environmentId: auth.environmentId, scope: structuredClone(auth.scope), basedOn: { resultDigest, recordIds }, inferred }
}

function blockingClasses(views) {
  const classes = new Set()
  for (const v of views) {
    for (const r of Array.isArray(v.records) ? v.records : []) {
      if (typeof r?.repairClass === "string" && r.repairClass !== "none" && !PATCHABLE.has(r.repairClass)) classes.add(r.repairClass)
    }
  }
  return classes.size > 0 ? [...classes].sort() : ["no-patch-scope"]
}

function jointOf(plan, summaries) {
  if (!summaries.every(s => s.availability === "available")) return null
  try { return [...measureJointPhi({ order: plan.order, views: summaries })] } catch { return null }
}

function attempted(evaluation, total) {
  if (evaluation.ok) return total
  const tried = evaluation.environmentId !== null && (evaluation.rule === "evaluation" || !PRE_BINDING.has(evaluation.reason))
  return evaluation.completed.length + (tried ? 1 : 0)
}

function failureOf(caseId, evaluation, round) {
  return { caseId, viewportId: evaluation.environmentId ?? null, round,
    phase: typeof evaluation.phase === "string" ? evaluation.phase : null,
    errorName: redactFailureMessage(evaluation.errorName ?? "Error") || "Error", message: redactFailureMessage(evaluation.error) }
}

export async function runViewportLoop({ caseId, plan, viewports, pipeline, guards, proposer, budgets = {} } = {}) {
  if (typeof caseId !== "string" || !caseId) fail("case-id")
  if (!isViewportGuards(guards)) fail("guards")
  if (!isRecord(proposer) || typeof proposer.id !== "string" || typeof proposer.version !== "string"
    || !KINDS.has(proposer.kind) || typeof proposer.propose !== "function") fail("proposer")
  if (!isRecord(pipeline)) fail("pipeline")
  if (!isRecord(budgets)) fail("budgets")
  const limits = { ...VIEWPORT_LOOP_BUDGETS }
  for (const [key, value] of Object.entries(budgets)) {
    if (!Object.hasOwn(VIEWPORT_LOOP_BUDGETS, key)) fail("unknown-budget:" + key)
    if (!Number.isSafeInteger(value) || value <= 0) fail("budget-value:" + key)
    limits[key] = value
  }
  const run = {
    caseId, order: Array.isArray(plan?.order) ? [...plan.order] : [], planDigest: typeof plan?.digest === "string" ? plan.digest : null,
    status: null, stopReason: null, gate: null, blocking: [], proposerCalls: 0, viewportEvaluations: 0,
    initialJointPhi: null, finalJointPhi: null, initialFingerprint: null, finalFingerprint: null,
    initialArtifactDigests: {}, finalArtifactDigests: {}, finalSummaries: [], proposals: [], accepted: [],
    failure: null, partialRun: null, replay: null,
  }
  const finish = (status, stopReason, extra = {}) => deepFreeze(Object.assign(run, { status, stopReason }, extra))
  try { run.initialFingerprint = viewportSharedFingerprint(guards.fingerprint, viewports) } catch { run.initialFingerprint = null }
  run.finalFingerprint = run.initialFingerprint
  const gate = viewportPreGate(plan, viewports)
  if (gate) return finish("blocked", "non-patchable:evidence-unavailable", { gate, blocking: [gate] })

  let entries = plan.order.map(id => viewports.find(v => v.environmentId === id))
  const initial = await evaluateViewportPlan({ plan, viewports: entries, pipeline })
  run.viewportEvaluations += attempted(initial, entries.length)
  if (!initial.ok) {
    const finalSummaries = initial.completed.map(v => v.summary)
    if (initial.rule === "evaluation") {
      return finish("unavailable", "evaluation-failed", { gate: "baseline-evaluation", blocking: [initial.environmentId],
        finalSummaries, failure: failureOf(caseId, initial, 0) })
    }
    return finish("blocked", "non-patchable:evidence-unavailable", { gate: "baseline-binding",
      blocking: [initial.environmentId ?? initial.code], finalSummaries })
  }
  let current = initial
  const sync = () => {
    run.finalSummaries = summariesOf(current)
    run.finalJointPhi = jointOf(plan, run.finalSummaries)
    run.finalArtifactDigests = viewportArtifactDigests(current.viewports)
    run.finalFingerprint = viewportSharedFingerprint(guards.fingerprint, entries)
  }
  sync()
  run.initialJointPhi = run.finalJointPhi === null ? null : [...run.finalJointPhi]
  run.initialArtifactDigests = { ...run.finalArtifactDigests }
  const unavailable = current.viewports.filter(v => v.summary.availability !== "available").map(v => v.environmentId).sort()
  if (unavailable.length > 0) {
    return finish("blocked", "non-patchable:evidence-unavailable", { gate: "baseline-unavailable", blocking: unavailable })
  }
  if (allPass(current)) return finish("converged", "all-viewports-pass")

  const history = new Map(plan.order.map(id => [id, { accepted: [], rejected: [] }]))
  let rounds = 0, consecutive = 0
  for (;;) {
    const auth = viewportAuthorization(current.viewports, viewportStatesOf(entries))
    if (!auth) {
      return finish("blocked", "non-patchable:no-patch-scope", { gate: "no-patch-scope", blocking: blockingClasses(current.viewports) })
    }
    if (rounds >= limits.maxIterations) return finish("stopped", "budget-exhausted:iterations")
    if (consecutive >= limits.maxConsecutiveRejections) return finish("stopped", "budget-exhausted:consecutiveRejections")
    rounds += 1
    const round = rounds
    const context = deepFreeze({ round, basedOn: structuredClone(auth.basedOn), inferred: structuredClone(auth.inferred),
      scope: structuredClone(auth.scope) })
    run.proposerCalls += 1
    let output
    try { output = await proposer.propose(context) } catch { return finish("stopped", "proposer-failed") }
    if (!Array.isArray(output) || output.length === 0) return finish("stopped", "proposer-exhausted")
    let committed = false
    for (let index = 0; index < output.length; index += 1) {
      const proposal = cloneOrNull(output[index])
      const entry = { round, proposalIndex: index, patchId: typeof proposal?.patchId === "string" ? proposal.patchId : null,
        proposalDigest: viewportProposalDigest(proposal), proposal, beforeStateFingerprint: run.finalFingerprint,
        outcome: "rejected", rule: null, code: null, environmentId: null, detail: null }
      run.proposals.push(entry)
      const reject = (rule, code, environmentId = null, detail = null, counted = true) => {
        Object.assign(entry, { rule, code, environmentId, detail: cloneOrNull(detail) })
        if (counted) consecutive += 1
      }
      if (committed) { reject("transaction", "superseded-by-commit", null, null, false); continue }
      if (index >= limits.maxProposalsPerRound) { reject("budget", "proposals-per-round", null, null, false); continue }
      if (proposal === null) { reject("proposal", "not-cloneable"); continue }

      const admitted = new Map()
      let refused = null
      for (const id of [...plan.order].sort()) {
        const e = entries.find(x => x.environmentId === id), h = history.get(id)
        let checked
        try {
          checked = guards.checkL0({ state: e.state, frozen: e.frozen, sourceDigests: guards.sourceDigests, scope: auth.scope,
            baseline: e.baseline, proposal: structuredClone(proposal), history: { accepted: [...h.accepted], rejected: [...h.rejected] } })
        } catch {
          checked = { ok: false, rule: "L0", code: "guard-failed" }
        }
        if (!checked?.ok) { refused = { id, checked }; break }
        admitted.set(id, checked)
      }
      if (refused) {
        reject(refused.checked?.rule ?? "L0", refused.checked?.code ?? "rejected", refused.id, refused.checked?.detail ?? null)
        continue
      }
      const remember = () => { for (const [id, checked] of admitted) history.get(id).rejected.push(checked.fingerprint) }
      if (run.viewportEvaluations + entries.length > limits.maxViewportEvaluations) {
        reject("budget", "viewport-evaluations", null, null, false)
        return finish("stopped", "budget-exhausted:viewportEvaluations")
      }

      const next = entries.map(e => ({ ...e, state: admitted.get(e.environmentId).next }))
      const evaluated = await evaluateViewportPlan({ plan, viewports: next, pipeline })
      run.viewportEvaluations += attempted(evaluated, entries.length)
      if (!evaluated.ok && evaluated.rule === "evaluation") {
        Object.assign(entry, { outcome: "unavailable", rule: "evaluation", code: evaluated.code, environmentId: evaluated.environmentId })
        return finish("unavailable", "evaluation-failed", { failure: failureOf(caseId, evaluated, round),
          partialRun: { round, proposalIndex: index,
            completed: evaluated.completed.map(v => ({ environmentId: v.environmentId, summary: v.summary })) } })
      }
      if (!evaluated.ok) {
        reject(evaluated.rule, evaluated.code, evaluated.environmentId, { reason: evaluated.reason ?? null })
        remember()
        continue
      }
      let r2b = null
      for (const v of [...evaluated.viewports].sort(byEnvironment)) {
        const e = entries.find(x => x.environmentId === v.environmentId)
        let checked
        try {
          checked = guards.checkR2b(e.baseline, v.result?.semantic?.grounded?.representativeCandidateId ?? null)
        } catch {
          checked = { ok: false, rule: "R2b", code: "guard-failed", detail: null }
        }
        if (!checked?.ok) { r2b = { id: v.environmentId, checked }; break }
      }
      if (r2b) {
        reject("R2b", r2b.checked?.code ?? "rejected", r2b.id, r2b.checked?.detail ?? null)
        remember()
        continue
      }
      let l2
      try {
        l2 = checkCrossViewportL2({ order: plan.order, planDigest: plan.digest, before: summariesOf(current), after: summariesOf(evaluated) })
      } catch {
        l2 = { ok: false, rule: "l2", code: "guard-failed", environmentId: null, detail: null }
      }
      if (!l2.ok) {
        reject(l2.rule, l2.code, l2.environmentId, l2.detail)
        remember()
        continue
      }

      // Atomic commit: every viewport state is replaced together, from the states L0 admitted for this proposal.
      entries = next
      current = evaluated
      for (const [id, checked] of admitted) history.get(id).accepted.push(checked.fingerprint)
      sync()
      Object.assign(entry, { outcome: "accepted", rule: l2.rule, code: l2.code })
      run.accepted.push({ round, proposalIndex: index, proposalDigest: entry.proposalDigest, patchId: entry.patchId,
        beforeStateFingerprint: entry.beforeStateFingerprint, afterStateFingerprint: run.finalFingerprint,
        jointBefore: [...l2.detail.jointBefore], jointAfter: [...l2.detail.jointAfter] })
      consecutive = 0
      committed = true
    }
    if (committed && allPass(current)) return finish("converged", "all-viewports-pass")
  }
}
