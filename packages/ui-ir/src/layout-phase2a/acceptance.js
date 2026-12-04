// Phase 2A acceptance (spec section 6): rank, P_c, P_i, P_i^out, V, r, Phi, the 6.2 acceptance rules and the
// tie-break. Pure and static: it reads one frozen Oracle result, the state (X, M, A) and the attribution records of
// that result. It never runs the Oracle, never recomputes a verdict and never reads fixture answers.
import { layoutExtentQueryKey } from "../layout-internal/layout-measurements.js"
import { phase2aCanonicalDigest } from "./attribution.js"
import { phase2aIsStructureLocked, phase2aObligationDeps } from "./families.js"
import { phase2aStateFingerprint } from "./guards.js"

export { phase2aCanonicalDigest, phase2aStateFingerprint }

export const PHASE2A_STAGES = Object.freeze(["preflight", "grounded", "declaration", "artifact", "runtime", "pass"])
const PASSING_AGGREGATES = new Set(["pass", "degraded-verified"])
const AXIS_KINDS = new Set(["size-policy", "size-bounds", "overflow", "containment", "scroll-viewport", "content-extent"])

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function related(left, right) {
  return left === right || left.startsWith(right + ".") || left.startsWith(right + "[")
    || right.startsWith(left + ".") || right.startsWith(left + "[")
}

// rank(s) (6.1): the first stage that did not pass. Same derivation as the attribution stage, plus "pass".
export function phase2aStageRank(result) {
  let stage
  if (PASSING_AGGREGATES.has(result?.aggregate)) stage = "pass"
  else {
    const preflight = result?.semantic?.preflight
    const grounded = result?.semantic?.grounded
    if (!preflight) stage = "declaration"
    else if (preflight.status !== "static-pass") stage = "preflight"
    else if (!grounded || grounded.status !== "resolved") stage = "grounded"
    else if (!result.declaration || result.declaration.declarationVerdict !== "pass") stage = "declaration"
    else if (!result.artifact || result.artifact.status !== "pass") stage = "artifact"
    else stage = "runtime"
  }
  return Object.freeze({ stage, rank: PHASE2A_STAGES.indexOf(stage) })
}

function runtimeGroups(runtime) {
  if (!isRecord(runtime)) return []
  if (Array.isArray(runtime.byEnvironment)) return runtime.byEnvironment
  if (isRecord(runtime.byEnvironment)) return Object.values(runtime.byEnvironment)
  return Array.isArray(runtime.assertions) ? [runtime] : []
}

function parentOf(candidate, nodeId) {
  const node = candidate?.nodes?.find((item) => item.nodeId === nodeId)
  if (node?.parentId) return node.parentId
  return candidate?.nodes?.find((item) => (item.children ?? []).includes(nodeId))?.nodeId ?? null
}

// The Oracle reports an assertion on the node it measured (a child for ordered and alignment). The obligation is
// found by tier: same node, then the node listed in childIds, then the parent. Within a tier all matches are kept,
// so an ambiguous assertion reads the union of their deps (more deps can only make it less authoritative).
function obligationsOf(assertion, obligations, candidate) {
  const axis = /\.(inline|block)$/.exec(assertion.field ?? "")?.[1] ?? null
  const sameKind = obligations.filter((o) => o?.kind === assertion.kind
    && !(AXIS_KINDS.has(o.kind) && axis && o.axis && o.axis !== axis))
  const parent = parentOf(candidate, assertion.nodeId)
  const tiers = [
    (o) => o.nodeId === assertion.nodeId,
    (o) => Array.isArray(o.childIds) && o.childIds.includes(assertion.nodeId),
    (o) => parent !== null && o.nodeId === parent,
  ]
  for (const tier of tiers) {
    const found = sameKind.filter(tier)
    if (found.length > 0) return found
  }
  return []
}

// dep is explicit when structure-locked, or when the map has entries for it and every one is explicit.
function depIsExplicit(map, candidateId, dep) {
  const fieldPath = dep.startsWith("@") ? dep : dep.slice(dep.indexOf("/") + 1)
  if (phase2aIsStructureLocked(fieldPath)) return true
  const base = candidateId + "/" + dep
  const entries = Object.entries(map ?? {}).filter(([path]) => related(path, base))
  return entries.length > 0 && entries.every(([, entry]) => entry?.status === "explicit")
}

const nodeOfDep = (dep) => (dep.startsWith("@") ? "@" : dep.slice(0, dep.indexOf("/")))

// lu6 normalization reused from Phase 1 (ties-to-even micro units).
function toLu6(value) {
  return Number(BigInt(layoutExtentQueryKey(value).slice("lu6:".length)))
}

function obligationSets(result, state, candidate) {
  const Pc = []
  const Pi = []
  let depsUnresolved = 0
  let residualLu6 = 0
  const violated = []
  const nonPass = []
  for (const group of runtimeGroups(result?.runtime)) {
    const environmentId = group?.evidence?.environmentId ?? result?.runtime?.evidence?.environmentId ?? null
    const obligations = Array.isArray(group?.effectiveObligations) ? group.effectiveObligations : []
    const seen = new Map()
    for (const assertion of group?.assertions ?? []) {
      const base = [environmentId, assertion.nodeId ?? null, assertion.kind, assertion.field ?? null]
      const id = JSON.stringify(base)
      const occurrence = (seen.get(id) ?? 0) + 1
      seen.set(id, occurrence)
      // Same (e, node, kind, field) reported twice (overflow / containment per axis): keep both, ordinal suffix.
      const key = occurrence === 1 ? id : JSON.stringify([...base.slice(0, 3), (base[3] ?? "") + "#" + occurrence])
      if (assertion.status === "violated") {
        violated.push(key)
        if (Number.isFinite(assertion.residual) && Number.isFinite(assertion.epsilonLu)) {
          residualLu6 += toLu6(Math.max(0, Math.abs(assertion.residual) - assertion.epsilonLu))
        }
        continue
      }
      if (assertion.status !== "pass") { nonPass.push(key); continue }
      const matched = obligationsOf(assertion, obligations, candidate)
      if (matched.length === 0) {
        depsUnresolved += 1
        Pi.push({ key, nodes: [assertion.nodeId ?? "@"], unresolved: true })
        continue
      }
      const deps = [...new Set(matched.flatMap((o) => phase2aObligationDeps(o, candidate)))].sort()
      if (deps.every((dep) => depIsExplicit(state?.M, candidate.candidateId, dep))) Pc.push(key)
      else Pi.push({ key, nodes: [...new Set(deps.map(nodeOfDep))].sort() })
    }
  }
  return { Pc: Pc.sort(), Pi: Pi.sort((l, r) => l.key.localeCompare(r.key)), depsUnresolved, residualLu6, violated, nonPass }
}

const issueCount = (issues) => Math.max(1, Array.isArray(issues) ? issues.length : 0)

// One measured state: the Phi inputs and the sets the 6.2 rules compare.
export function phase2aMeasureState({ result, state, records = [] }) {
  const { stage, rank } = phase2aStageRank(result)
  const candidateId = result?.semantic?.grounded?.representative?.candidateId ?? state?.X?.candidates?.[0]?.candidateId ?? null
  const candidate = state?.X?.candidates?.find((item) => item.candidateId === candidateId) ?? null
  const runtimeStage = stage === "runtime" || stage === "pass"
  const sets = runtimeStage && candidate
    ? obligationSets(result, state, candidate)
    : { Pc: [], Pi: [], depsUnresolved: 0, residualLu6: 0, violated: [], nonPass: [] }
  let violations
  let terminal = null
  if (stage === "pass") violations = { source: "oracle-assertions", count: 0 }
  else if (stage === "runtime") {
    // A runtime stop without a violated assertion (inconclusive) still counts its non-pass results, never zero.
    const count = sets.violated.length > 0 ? sets.violated.length : Math.max(1, sets.nonPass.length)
    violations = { source: "oracle-assertions", count, keys: sets.violated }
  } else if (stage === "artifact") {
    const located = records.find((record) => record?.repairClass === "implementation-defect")
    const harnessDerivedViolationCount = Number.isInteger(located?.evidence?.harnessDerivedViolationCount)
      ? located.evidence.harnessDerivedViolationCount : 0
    if (harnessDerivedViolationCount > 0) {
      violations = { source: "harness-locator", count: harnessDerivedViolationCount, harnessDerivedViolationCount }
    } else {
      // 6.1: an empty difference never overrides artifact: violated; the Oracle issues stand and the state terminates.
      terminal = "artifact-unlocatable"
      violations = { source: "oracle-artifact-issues", count: issueCount(result?.artifact?.issues), harnessDerivedViolationCount: 0 }
    }
  } else if (stage === "preflight") {
    violations = { source: "phase1-preflight-issues", count: issueCount(result?.semantic?.preflight?.issues) }
  } else if (stage === "grounded") {
    violations = { source: "phase1-grounded-issues", count: issueCount(result?.semantic?.grounded?.issues) }
  } else {
    violations = { source: "phase1-declaration-issues", count: issueCount(result?.declaration?.issues) }
  }
  return deepFreeze({
    stage, rank, candidateId, terminal, violations,
    Pc: sets.Pc, Pi: sets.Pi, depsUnresolved: sets.depsUnresolved,
    residualLu6: stage === "runtime" ? sets.residualLu6 : 0,
  })
}

// P_i^out (6.1): P_i obligations none of whose nodes is in the round's allowedPatchScope node set.
export function phase2aPiOut(measured, scope) {
  const nodes = new Set(scope?.nodes ?? [])
  return measured.Pi.filter((entry) => entry.nodes.every((nodeId) => !nodes.has(nodeId))).map((entry) => entry.key).sort()
}

// Phi(s) = (-rank, -|P_c|, |V|, floor(r / epsilon)), all integers; r and epsilon in lu6.
export function phase2aPhi(measured, { epsilonLu6 = 1 } = {}) {
  if (!Number.isInteger(epsilonLu6) || epsilonLu6 <= 0) throw new TypeError("epsilonLu6 must be a positive integer")
  return [-measured.rank, -measured.Pc.length, measured.violations.count, Math.floor(measured.residualLu6 / epsilonLu6)]
}

function lexLess(left, right) {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index]
  }
  return false
}

// 6.2 rules 2-4, after L0 and R2b. Static: oracleCalls is always 0.
export function phase2aAccept({ before, after, scope, epsilonLu6 = 1 }) {
  const phiBefore = phase2aPhi(before, { epsilonLu6 })
  const phiAfter = phase2aPhi(after, { epsilonLu6 })
  const decide = (accepted, rule, detail = null) => deepFreeze({ accepted, rule, detail, oracleCalls: 0, phiBefore, phiAfter })
  if (after.terminal) return decide(false, after.terminal)
  if (after.rank > before.rank) return decide(true, "stage-advance")
  if (after.rank < before.rank) return decide(false, "stage-regression")
  const afterPc = new Set(after.Pc)
  const lostPc = before.Pc.filter((key) => !afterPc.has(key))
  if (lostPc.length > 0) return decide(false, "p_c-loss", { lost: lostPc })
  const afterOut = new Set(phase2aPiOut(after, scope))
  const lostOut = phase2aPiOut(before, scope).filter((key) => !afterOut.has(key))
  if (lostOut.length > 0) return decide(false, "p_i-out-regression", { lost: lostOut })
  if (!lexLess(phiAfter, phiBefore)) return decide(false, "phi-not-decreasing")
  return decide(true, "phi-decrease")
}

// 6.2 rule 5: among accepted candidates, fewest changed fields, then fewest inferred writes, then input order.
// Every op of an ir-inferred proposal writes an inferred value (R3 write-back), whether or not it carries the optional
// epistemic field; an op of another layer counts only when it is itself marked inferred.
export function phase2aSelectCandidate(candidates) {
  let best = null
  candidates.forEach((candidate, index) => {
    if (candidate?.decision?.accepted !== true) return
    const ops = candidate.proposal?.ops ?? []
    const inferredLayer = candidate.proposal?.layer === "ir-inferred"
    const cost = { fieldsChanged: ops.length,
      inferredWritten: ops.filter((op) => inferredLayer || op?.epistemic?.status === "inferred").length }
    if (!best || cost.fieldsChanged < best.cost.fieldsChanged
      || (cost.fieldsChanged === best.cost.fieldsChanged && cost.inferredWritten < best.cost.inferredWritten)) {
      best = { index, candidate, cost }
    }
  })
  return best
}
