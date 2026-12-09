// Phase 2B multi-viewport evaluation (CP2). Every viewport of a certified ViewportPlanV1 is evaluated strictly in
// plan.order, each through the unchanged certified per-viewport pipeline injected by the caller: the viewport Oracle
// (lower -> audit -> isolated browser-context geometry -> compare), then integrity probe, attribution, scope and
// measurement. This directory imports none of those modules; it only binds evidence with an independent SHA-256.
// Binding failures are fail-closed. A thrown viewport returns the completed records, never a partial commit.
// Part B slot: visual is always null and the optional afterViewportGeometry hook only observes a frozen snapshot.
import { createHash } from "node:crypto"
import { layoutExtentQueryKey } from "../layout-internal/layout-measurements.js"
import { isCertifiedViewportFrame, isCertifiedViewportPlan, viewportCanonicalDigest as digest } from "./viewport-plan.js"

const RUNTIME_RANK = 4
const MEASURABLE = new Set(["pass", "violated", "degraded-verified"])
const PIPELINE = ["integrityProbe", "attribute", "computeScope", "measureState"]

const isRecord = v => v !== null && typeof v === "object" && !Array.isArray(v)
const sha256 = text => "sha256:" + createHash("sha256").update(text, "utf8").digest("hex")
// lu6 ties-to-even micro units, the same normalization the certified residual uses.
const toLu6 = value => Number(BigInt(layoutExtentQueryKey(value).slice("lu6:".length)))

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function preBinding(plan, entry, id) {
  if (!isRecord(entry) || typeof entry.oracle !== "function" || !isRecord(entry.state) || !isRecord(entry.state.X)
    || !isRecord(entry.frozen)) return "viewport-entry-shape"
  const { instance, state, frozen } = entry
  if (!isCertifiedViewportFrame(instance)) return "uncertified-instance"
  if (instance.binding.environmentId !== id) return "instance-environment"
  if (instance.binding.planDigest !== plan.digest) return "plan-digest"
  const environments = digest([plan.environments.find(e => e.id === id)])
  if (digest(instance.layoutView.environments) !== environments || digest(state.X.environments) !== environments) return "state-environment"
  if (digest(frozen.environments) !== environments) return "frozen-environment"
  if (digest(frozen.toleranceProfile) !== plan.toleranceDigest) return "frozen-tolerance"
  const candidate = Array.isArray(state.X.candidates) ? state.X.candidates.find(c => c?.candidateId === plan.frame.candidateId) : null
  const root = Array.isArray(candidate?.nodes) ? candidate.nodes.find(n => n?.nodeId === plan.frame.nodeId) : null
  const frameInline = { state: "explicit", value: { kind: "fixed", valueLu: instance.binding.rootInlineLu } }
  if (!root || digest(root.size?.inline) !== digest(frameInline)) return "frame-root"
  return null
}

function postBinding(plan, entry, id, result) {
  if (!isRecord(result)) return "result-shape"
  const runtime = result.runtime
  if (!isRecord(runtime)) return null
  const groups = runtime.byEnvironment
  if (groups === undefined || groups === null) return MEASURABLE.has(runtime.status) ? "runtime-environment-count" : null
  if (!Array.isArray(groups) || groups.length !== 1) return "runtime-environment-count"
  const g = groups[0]
  if (!isRecord(g) || !isRecord(g.observation) || g.evidence?.environmentId !== id || g.observation.environment?.id !== id
    || (runtime.evidence !== undefined && runtime.evidence?.environmentId !== id)) return "runtime-environment-id"
  if (digest(g.observation.environment) !== digest(plan.environments.find(e => e.id === id))) return "observation-environment"
  const source = result.lowering?.source
  if (typeof source !== "string" || sha256(source) !== g.evidence.artifactDigest || sha256(source) !== g.observation.artifactDigest) {
    return "artifact-digest"
  }
  if (typeof entry.state.A?.source === "string" && entry.state.A.source !== source) return "state-artifact"
  return null
}

// Full assertion key: (viewportId, candidateId, nodeId, kind, field, constraintId, stableOccurrence).
function summarize(plan, id, result, measured, scope) {
  const runtimeStatus = typeof result.runtime?.status === "string" ? result.runtime.status : null
  const availability = measured.rank < RUNTIME_RANK || MEASURABLE.has(runtimeStatus) ? "available"
    : runtimeStatus === "unavailable" ? "unavailable" : "inconclusive"
  const seen = new Map(), assertions = []
  const groups = Array.isArray(result.runtime?.byEnvironment) ? result.runtime.byEnvironment : []
  for (const group of groups) {
    for (const a of group?.assertions ?? []) {
      const base = [id, measured.candidateId ?? null, a.nodeId ?? null, a.kind ?? null, a.field ?? null, a.constraintId ?? null]
      const head = JSON.stringify(base)
      const occurrence = (seen.get(head) ?? 0) + 1
      seen.set(head, occurrence)
      const excessLu6 = a.status === "violated" && Number.isFinite(a.residual) && Number.isFinite(a.epsilonLu)
        ? toLu6(Math.max(0, Math.abs(a.residual) - a.epsilonLu)) : 0
      assertions.push({ key: JSON.stringify([...base, occurrence]), status: String(a.status), excessLu6 })
    }
  }
  return deepFreeze({
    environmentId: id, planDigest: plan.digest, availability, runtimeStatus, terminal: measured.terminal ?? null,
    stage: measured.stage, rank: measured.rank, candidateId: measured.candidateId ?? null,
    Pc: [...measured.Pc], Pi: measured.Pi.map(e => ({ key: e.key, nodes: [...e.nodes] })), scopeNodes: [...(scope?.nodes ?? [])],
    violationCount: measured.violations.count, residualLu6: measured.residualLu6, assertions,
  })
}

export async function evaluateViewportPlan({ plan, viewports, pipeline, afterViewportGeometry = null } = {}) {
  if (!isRecord(pipeline) || PIPELINE.some(name => typeof pipeline[name] !== "function")) throw new TypeError("viewport-evaluation:pipeline")
  if (afterViewportGeometry !== null && typeof afterViewportGeometry !== "function") throw new TypeError("viewport-evaluation:hook")
  const completed = []
  const stop = (rule, code, extra = {}) => Object.freeze({ ok: false, rule, code, environmentId: null, ...extra,
    completed: Object.freeze([...completed]) })
  if (!isCertifiedViewportPlan(plan)) return stop("evidence", "viewport-binding-mismatch", { reason: "uncertified-plan" })
  const listed = Array.isArray(viewports) ? viewports : []
  const byId = new Map()
  let complete = Array.isArray(viewports) && viewports.length === plan.order.length
  for (const entry of listed) {
    const id = isRecord(entry) ? entry.environmentId : undefined
    if (!plan.order.includes(id) || byId.has(id)) complete = false
    else byId.set(id, entry)
  }
  if (!complete || byId.size !== plan.order.length) {
    return stop("evidence", "viewport-set-mismatch", { detail: Object.freeze({ expected: [...plan.order],
      received: listed.map(e => (isRecord(e) && typeof e.environmentId === "string" ? e.environmentId : null)) }) })
  }
  for (const id of plan.order) {
    const entry = byId.get(id)
    const pre = preBinding(plan, entry, id)
    if (pre) return stop("evidence", "viewport-binding-mismatch", { environmentId: id, reason: pre })
    let phase = "oracle"
    try {
      const result = await entry.oracle({ state: entry.state })
      const post = postBinding(plan, entry, id, result)
      if (post) return stop("evidence", "viewport-binding-mismatch", { environmentId: id, reason: post })
      phase = "attribution"
      const context = { view: entry.state.X, map: entry.state.M, lossBudget: entry.frozen.lossBudget ?? undefined }
      if (result.runtime?.status === "violated") {
        try {
          context.integrity = await pipeline.integrityProbe({ result, state: entry.state, frozen: entry.frozen, declare: entry.declare })
        } catch {
          context.integrity = undefined
        }
      }
      const records = pipeline.attribute(result, context)
      const scope = pipeline.computeScope({ records, view: entry.state.X, map: entry.state.M })
      const measured = pipeline.measureState({ result, state: entry.state, records })
      phase = "summary"
      const summary = summarize(plan, id, result, measured, scope)
      if (afterViewportGeometry) {
        phase = "visual-hook"
        const observation = result.runtime?.byEnvironment?.[0]?.observation
        if (observation) await afterViewportGeometry({ environmentId: id, geometry: deepFreeze(structuredClone(observation)) })
      }
      completed.push(Object.freeze({ environmentId: id, binding: entry.instance.binding, result, records, scope, measured,
        summary, visual: null }))
    } catch (error) {
      return stop("evaluation", "viewport-evaluation-failed", { environmentId: id, phase,
        errorName: typeof error?.name === "string" ? error.name : "Error", error: String(error?.message ?? error) })
    }
  }
  return Object.freeze({ ok: true, planDigest: plan.digest, order: plan.order, viewports: Object.freeze([...completed]) })
}
