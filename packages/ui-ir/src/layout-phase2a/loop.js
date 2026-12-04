// Phase 2A loop orchestration (spec 6, 7). One round: Proposer -> per proposal L0 (static, no Oracle) -> Oracle on the
// admitted state (ir-inferred proposals regenerate the artifact through the certified lowering) -> R2b -> measure ->
// 6.2 acceptance; among accepted candidates the 6.2 tie-break selects one. Every step is written to the audit log.
// The Oracle and the attribution are injected; this module never computes a verdict itself.
import { createHash } from "node:crypto"
import { lowerLayoutArtifact } from "../layout-internal/layout-lowering.js"
import { createLayoutView } from "../layout-internal/layout-semantics.js"
import { PHASE2A_PATCHABLE_CLASSES, PHASE2A_REPAIR_CLASSES, phase2aAttribute, phase2aCanonicalDigest } from "./attribution.js"
import { phase2aAccept, phase2aMeasureState, phase2aPhi, phase2aSelectCandidate, phase2aStageRank } from "./acceptance.js"
import { phase2aProject } from "./epistemic-map.js"
import { phase2aCheckL0, phase2aCheckR2b, phase2aCreateGuardBaseline, phase2aStateFingerprint } from "./guards.js"
import { phase2aBuildProposalContext, phase2aInvokeProposer } from "./proposer-contract.js"
import { phase2aComputeScope } from "./scope.js"

export const PHASE2A_LOOP_BUDGETS = Object.freeze({
  maxIterations: 8, maxOracleRuns: 16, maxConsecutiveRejections: 4, maxProposalsPerRound: 3, wallclockMs: 120000,
})

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function lexLess(left, right) {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index]
  }
  return false
}

function budgetsOf(overrides = {}) {
  if (!isRecord(overrides)) throw new TypeError("loop budgets must be a record")
  const budgets = { ...PHASE2A_LOOP_BUDGETS }
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (!Object.hasOwn(PHASE2A_LOOP_BUDGETS, key)) throw new TypeError("unknown loop budget: " + key)
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError("loop budget must be a positive integer: " + key)
    budgets[key] = value
  }
  return Object.freeze(budgets)
}

const sha = (text) => "sha256:" + createHash("sha256").update(text, "utf8").digest("hex")
const isPlainRecord = value => value !== null && typeof value === "object"
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))
const isRecord = isPlainRecord
const isDenseArray = value => {
  if (!Array.isArray(value)) return false
  for (let index = 0; index < value.length; index++) if (!Object.hasOwn(value, index)) return false
  return true
}

// CP3 P2#2: a state the loop can evaluate at all is a record with a candidates array. Anything else is a Harness fault,
// stopped before the Oracle is called. A baseline that cannot be built is stopped the same way.
function wellFormedState(state) {
  return isRecord(state) && isRecord(state.X) && isDenseArray(state.X.candidates)
    && state.X.candidates.length > 0 && state.X.candidates.every(isPlainRecord) && isRecord(state.M)
    && Object.values(state.M).every(isPlainRecord)
}
function baselineOrNull(state, frozen, sourceDigests, representativeCandidateId) {
  try { return phase2aCreateGuardBaseline({ state, frozen, sourceDigests, representativeCandidateId }) } catch { return null }
}
function haltedRun(stopReason, budgets) {
  const blocking = ["harness-config"]
  return deepFreeze({ stopReason, progressOutcome: "no-improvement", rounds: 0, oracleRuns: 0, budgets,
    phi0: null, phiFinal: null, initialFingerprint: null, finalFingerprint: null, finalState: null, finalResult: null,
    finalRecords: [], history: { accepted: [], rejected: [] },
    audit: [{ step: 1, kind: "stop", round: 0, stopReason, progressOutcome: "no-improvement", blocking }] })
}

// CP3 fix 2 (P1-A): the Oracle's lowering source never becomes A. The Harness lowers the projected representative
// itself (injected certified declaration, first frozen environment, frozen loss budget); only that source, or a later
// Harness artifact patch of it, may be A. The Oracle source is only digested for the audit binding.
function harnessLowering(state, result, frozen, declare, environmentIndex = 0) {
  if (typeof declare !== "function" || !Array.isArray(frozen?.environments) || !frozen.environments[environmentIndex]) return null
  try {
    const representativeId = result?.semantic?.grounded?.representativeCandidateId ?? null
    if (typeof representativeId !== "string") return null
    const view = createLayoutView(phase2aProject(state.X, state.M ?? {}))
    const representative = (view.candidates ?? []).find((candidate) => candidate.candidateId === representativeId) ?? null
    if (!representative) return null
    const lowered = lowerLayoutArtifact({ representative, declaration: declare(representative), target: "web",
      environment: frozen.environments[environmentIndex], lossBudget: frozen.lossBudget ?? undefined })
    if (lowered?.status !== "pass" || typeof lowered.source !== "string") return null
    return { source: lowered.source, trace: structuredClone(lowered.traceMap ?? []) }
  } catch {
    return null
  }
}

function oracleSourceDigest(result) {
  try {
    const source = result?.lowering?.source
    return typeof source === "string" ? sha(source) : null
  } catch {
    return null
  }
}

// Stages before the artifact stage: the Oracle has not audited or rendered any artifact, so there is nothing to bind.
const PRE_ARTIFACT_STAGES = new Set(["preflight", "grounded", "declaration"])

// Every Harness artifact this module certified (bindArtifact). With several frozen environments only a certified A may be
// shown to the Oracle: any other A is an edited artifact that no single environment can represent (CP3 P2#5).
const CERTIFIED_A = new WeakSet()
const editedMultiEnvironment = (state, frozen) => (frozen?.environments?.length ?? 0) > 1
  && state?.A !== null && state?.A !== undefined && !CERTIFIED_A.has(state.A)

function haltedEvidence(code, budgets) {
  const blocking = ["evidence-unavailable"]
  return deepFreeze({ stopReason: "non-patchable:evidence-unavailable", progressOutcome: "no-improvement", rounds: 0,
    oracleRuns: 0, budgets, phi0: null, phiFinal: null, initialFingerprint: null, finalFingerprint: null, finalState: null,
    finalResult: null, finalRecords: [harnessRecord("evidence-unavailable", null, code)], history: { accepted: [], rejected: [] },
    audit: [{ step: 1, kind: "stop", round: 0, stopReason: "non-patchable:evidence-unavailable", progressOutcome: "no-improvement", blocking }] })
}

// Returns the next state and the audit binding between the Oracle lowering and the Harness artifact.
// binding: match | mismatch (both present, digests differ) | oracle-absent | uncertified (no Harness artifact).
// CP3 fix 3 (P1-C): an Oracle result is evidence about A only when it is bound to A: binding is match, or the Oracle
// stopped before the artifact stage without returning any source. Anything else is unbound and is never attributed,
// accepted, converged on or turned into artifact scope.
// CP3 P2#1: the Oracle lowering is not the whole binding. Each observed runtime artifact digest must be the bound A, or
// that environment's own certified lowering (environment i renders its own certified source when A is unedited).
// CP3 P2#5: a runtime verdict must report exactly one digest per frozen environment; a missing, extra or unmatched digest
// is a mismatch, never skipped.
const RUNTIME_VERDICTS = new Set(["pass", "degraded-verified", "violated"])
function observationsMatch(state, result, frozen, declare, harnessDigest) {
  const runtime = result?.runtime
  if (runtime !== undefined && !isRecord(runtime)) return false
  const assertionsValid = entry => !Object.hasOwn(entry, "assertions")
    || (isDenseArray(entry.assertions) && entry.assertions.every(isPlainRecord))
  const substantive = entry => entry.assertions?.some(a => RUNTIME_VERDICTS.has(a.status)) === true
  const empty = entry => isRecord(entry) && !RUNTIME_VERDICTS.has(entry.status)
    && !Object.hasOwn(entry, "evidence") && assertionsValid(entry) && !substantive(entry)
    && (entry.observation === undefined || entry.observation === null)
    && !Object.hasOwn(entry, "environmentId") && !Object.hasOwn(entry, "artifactDigest")
  if (runtime && !assertionsValid(runtime)) return false
  const full = phase2aStageRank(result).stage === "pass" || RUNTIME_VERDICTS.has(runtime?.status)
  if (full && !RUNTIME_VERDICTS.has(runtime?.status)) return false
  const groups = runtime?.byEnvironment
  if (groups !== undefined && !isDenseArray(groups)) return false
  const environments = frozen?.environments
  if (!isDenseArray(environments) || !environments.every(isPlainRecord)
    || (full && (groups?.length ?? 0) !== environments.length)) return false
  const indices = new Map(environments.map((environment, index) => [environment.id, index]))
  if (indices.size !== environments.length) return false
  const expectedDigest = id => {
    if (environments.length === 1) return harnessDigest
    const own = harnessLowering(state, result, frozen, declare, indices.get(id))
    return own === null ? null : sha(own.source)
  }
  const identity = entry => {
    if (!isRecord(entry?.observation) || !isRecord(entry.observation.environment)
      || (Object.hasOwn(entry, "evidence") && !isRecord(entry.evidence))) return null
    const id = entry.observation.environment.id
    if (!indices.has(id)) return null
    if (entry.observation.environmentId === undefined && entry.evidence?.environmentId === undefined) return null
    for (const outer of [entry.environmentId, entry.observation.environmentId, entry.evidence?.environmentId]) {
      if (outer !== undefined && outer !== id) return null
    }
    const digests = [entry.artifactDigest, entry.observation.artifactDigest, entry.evidence?.artifactDigest].filter(d => d !== undefined)
    const expected = expectedDigest(id)
    return typeof expected === "string" && digests.length > 0
      && digests.every(d => typeof d === "string" && d === expected) ? id : null
  }
  const seen = new Set()
  const matched = (groups ?? []).every((group) => {
    // Missing-browser placeholders carry no physical evidence. Any real entry is checked independently of its parent.
    if (!isRecord(group) || !assertionsValid(group)) return false
    if (!full && empty(group)) return true
    if (full && !RUNTIME_VERDICTS.has(group?.status)) return false
    const id = identity(group)
    if (id === null || seen.has(id)) return false
    seen.add(id)
    return true
  })
  if (!matched || (full && seen.size !== environments.length)) return false
  // Top-level assertions are consumed when groups are absent; top-level observations remain evidence even when
  // groups are present. Validate every supplied representation, not only the one selected by an aggregate status.
  const top = runtime && !empty(runtime) && (Object.hasOwn(runtime, "observation") || Object.hasOwn(runtime, "evidence")
    || Object.hasOwn(runtime, "environmentId") || Object.hasOwn(runtime, "artifactDigest"))
  const assertions = runtime && substantive(runtime)
  if (assertions && seen.size > 0 && runtime.assertions.some(a => RUNTIME_VERDICTS.has(a.status)
    && (!seen.has(a.environmentId ?? runtime.observation?.environment?.id)
      || !indices.has(a.environmentId ?? runtime.observation?.environment?.id)))) return false
  if (top || (assertions && seen.size === 0)) {
    const id = identity(runtime)
    if (id === null) return false
    if (seen.size > 0) {
      const own = groups.find(g => g?.observation?.environment?.id === id)
      if (!own || phase2aCanonicalDigest(own.observation) !== phase2aCanonicalDigest(runtime.observation)) return false
      if (Object.hasOwn(runtime, "evidence")
        && phase2aCanonicalDigest(own.evidence) !== phase2aCanonicalDigest(runtime.evidence)) return false
    }
  }
  // A passing aggregate cannot coexist with a failed runtime, nor can a passing runtime hide a violated group.
  const passing = value => ["pass", "degraded-verified"].includes(value)
  if (full && phase2aStageRank(result).stage === "pass" && !passing(runtime.status)) return false
  if (full) {
    const statuses = groups.map(group => group.status)
    const expected = statuses.includes("violated") ? "violated" : "pass"
    if (passing(runtime.status) !== (expected === "pass")) return false
  }
  return true
}

function bindArtifact(state, result, regenerate, frozen, declare, initialA) {
  const oracleDigest = oracleSourceDigest(result)
  const keep = state.A !== null && state.A !== undefined && !regenerate
  const A = keep ? state.A : harnessLowering(state, result, frozen, declare)
  if (!keep && A !== null && typeof A === "object") CERTIFIED_A.add(A)
  const next = keep ? state : { ...state, A }
  const harnessDigest = typeof A?.source === "string" ? sha(A.source) : null
  // CP3 P2#4: a caller-supplied A keeps the label initial-artifact until an artifact-layer L0 edit replaces it.
  const origin = harnessDigest === null ? null : !keep ? "harness-certified-lowering"
    : state.A === initialA ? "initial-artifact" : "state-artifact"
  const declared = harnessDigest === null ? "uncertified" : oracleDigest === null ? "oracle-absent"
    : oracleDigest === harnessDigest ? "match" : "mismatch"
  const observationsValid = observationsMatch(state, result, frozen, declare, harnessDigest)
  // Preserve the more specific missing-source/uncertified failure, but never exempt evidence-bearing pre-artifact
  // results from observation validation merely because neither side supplied a source.
  const binding = !observationsValid && (declared === "match"
    || (oracleDigest === null && PRE_ARTIFACT_STAGES.has(phase2aStageRank(result).stage))) ? "mismatch" : declared
  const bound = observationsValid && (binding === "match"
    || (oracleDigest === null && PRE_ARTIFACT_STAGES.has(phase2aStageRank(result).stage)))
  return { next, artifact: { binding, origin, oracleDigest, harnessDigest, bound } }
}

// Classes only the loop writes (artifact-binding-mismatch) or outside spec 3.2 (invalid-input) are never accepted from
// the attributor: a record carrying one is a Harness configuration fault (CP3 P2#3).
const ATTRIBUTOR_FORBIDDEN_CLASSES = new Set(["artifact-binding-mismatch", "invalid-input"])

// A usable attribution (spec 3.2, 7): a non-empty array of records, each with a class of the closed set, patchable only
// for a patchable class, and not all "none" unless the stage is pass. Anything else is a Harness configuration fault.
function attributionValid(records, stage) {
  try {
    if (!isDenseArray(records) || records.length === 0) return false
    const legal = records.every((record) => isRecord(record) && PHASE2A_REPAIR_CLASSES.includes(record.repairClass)
      && !ATTRIBUTOR_FORBIDDEN_CLASSES.has(record.repairClass)
      && (record.patchable !== true || PHASE2A_PATCHABLE_CLASSES.includes(record.repairClass)))
    return legal && (stage === "pass" || records.some((record) => record.repairClass !== "none"))
  } catch {
    return false
  }
}

// A non-patchable record written by the loop itself when no attribution may run: an unbound or unreadable Oracle result.
function harnessRecord(repairClass, stage, code, detail = {}) {
  return {
    recordId: "attr-harness-" + code, stage, aggregate: null, repairClass, patchable: false, pending: null,
    locus: [], epistemic: [], allowedPatchScope: [], evidence: { code, ...detail },
    terminal: { action: "report-" + repairClass, payload: { locus: [] } },
  }
}

// Default attribution: the Task 2 attributor over (X, M), with the optional Task 7 probe on runtime violations.
// The probe receives the admitted state (the one handed to the Oracle, before the Oracle's artifact is folded into A)
// the frozen inputs and the injected certified declaration, so it can certify the artifact independently of what the
// Oracle returned. A probe that throws is treated as absent: the runtime violation stays unclassified.
function defaultAttribute(frozen, integrityProbe, declare) {
  return async ({ result, state, admitted }) => {
    const context = { view: state.X, map: state.M, lossBudget: frozen?.lossBudget ?? undefined }
    if (integrityProbe && result?.runtime?.status === "violated") {
      try {
        context.integrity = await integrityProbe({ result, state: admitted ?? state, frozen, declare })
      } catch {
        context.integrity = undefined
      }
    }
    return phase2aAttribute(result, context)
  }
}

export async function phase2aRunLoop({
  state: initialState, frozen, sourceDigests, oracle, proposer, attribute, integrityProbe = null, declare = null,
  budgets: budgetOverrides = {}, now = Date.now, epsilonLu6 = 1,
} = {}) {
  if (typeof oracle !== "function") throw new TypeError("phase2aRunLoop needs an injected oracle")
  let budgets
  const audit = []
  let oracleRuns = 0
  let current = null, initial = null, phi0 = null, rounds = 0
  const history = { accepted: [], rejected: [] }
  try {
  budgets = budgetsOf(budgetOverrides)
  if (!Number.isSafeInteger(epsilonLu6) || epsilonLu6 <= 0 || typeof now !== "function"
    || !isRecord(proposer) || typeof proposer.propose !== "function" || typeof proposer.id !== "string" || !proposer.id
    || typeof proposer.version !== "string" || !["injected", "model"].includes(proposer.kind)
    || (attribute != null && typeof attribute !== "function") || (declare != null && typeof declare !== "function")
    || (integrityProbe != null && typeof integrityProbe !== "function")) throw new TypeError("invalid loop configuration")
  const clock = now
  now = () => { const tick = clock(); if (!Number.isFinite(tick)) throw new TypeError("invalid clock value"); return tick }
  const attributeOf = attribute ?? defaultAttribute(frozen, integrityProbe, declare)
  const log = (kind, round, detail = {}) => { audit.push({ step: audit.length + 1, kind, round, ...detail }) }
  const started = now()
  // Every state the Oracle has seen, under both fingerprints: the admitted state (A null for ir-inferred proposals)
  // and the state with the regenerated artifact. A later proposal reaching either one is a duplicate (spec 6.4).
  const evaluatedFingerprints = new Set()
  const initialA = initialState?.A ?? null

  // One Oracle evaluation of a state; the only place the injected Oracle is called. It never throws: a failing or
  // unreadable Oracle result is evidence-unavailable, an unbound one artifact-binding-mismatch, both with fault set.
  const evaluate = async (state, round, regenerateArtifact) => {
    oracleRuns += 1
    let result = null
    let fault = null
    try {
      const raw = await oracle({ state, round, regenerateArtifact })
      try {
        // A plain snapshot: an enumerable throwing getter or a non-cloneable value makes the result unreadable.
        result = structuredClone(raw)
        phase2aCanonicalDigest(result)
      } catch {
        result = null
        fault = "oracle-result-unreadable"
      }
    } catch {
      fault = "oracle-failed"
    }
    let next = state
    let artifact = { binding: "unreadable", origin: null, oracleDigest: null, harnessDigest: null, bound: false }
    if (fault === null) ({ next, artifact } = bindArtifact(state, result, regenerateArtifact, frozen, declare, initialA))
    evaluatedFingerprints.add(phase2aStateFingerprint(state))
    evaluatedFingerprints.add(phase2aStateFingerprint(next))
    const stage = result === null ? null : phase2aStageRank(result).stage
    let records
    let valid = true
    let attribution = "ran"
    if (fault !== null) {
      records = [harnessRecord("evidence-unavailable", stage, fault)]
      attribution = "skipped-unreadable"
    } else if (!artifact.bound) {
      fault = "artifact-binding"
      records = [harnessRecord("artifact-binding-mismatch", stage, artifact.binding,
        { oracleDigest: artifact.oracleDigest, harnessDigest: artifact.harnessDigest, origin: artifact.origin })]
      attribution = "skipped-unbound"
    } else {
      let raw = null
      try { raw = await attributeOf({ result, state: next, admitted: state }) } catch { raw = null }
      valid = attributionValid(raw, stage)
      records = Array.isArray(raw) ? raw.filter(isRecord) : []
    }
    let measured
    try {
      measured = phase2aMeasureState({ result, state: next, records })
    } catch {
      measured = phase2aMeasureState({ result: null, state: next, records: [] })
    }
    log("oracle", round, { regenerateArtifact, resultDigest: result === null ? null : phase2aCanonicalDigest(result),
      aggregate: result?.aggregate ?? null, attribution, fault,
      stage: measured.stage, phi: phase2aPhi(measured, { epsilonLu6 }), artifact, attributionValid: valid,
      records: records.map((record) => ({ recordId: record.recordId, repairClass: record.repairClass, patchable: record.patchable === true })) })
    return { state: next, result, records, measured, attributionValid: valid, fault, artifact }
  }

  if (!wellFormedState(initialState)) return haltedRun("non-patchable:harness-config", budgets)
  // Pure structure/projection/baseline checks precede all Oracle work. The selected representative is locked only
  // after the first result has bound successfully, without rebuilding or weakening the static baseline.
  const staticBaseline = baselineOrNull(initialState, frozen, sourceDigests, null)
  if (staticBaseline === null) return haltedRun("non-patchable:harness-config", budgets)
  if (editedMultiEnvironment(initialState, frozen)) return haltedEvidence("edited-artifact-multi-environment", budgets)
  current = await evaluate(initialState, 0, false)
  initial = current
  const baseline = deepFreeze({ ...staticBaseline,
    lockedCandidateId: current.artifact.bound ? current.result?.semantic?.grounded?.representativeCandidateId ?? null : null })
  phi0 = phase2aPhi(initial.measured, { epsilonLu6 })
  const seen = new Set()
  let consecutiveRejections = 0
  let stopReason = baseline === null ? "non-patchable:harness-config" : null
  let blocking = baseline === null ? ["harness-config"] : null

  const reject = (round, entry) => {
    consecutiveRejections += 1
    if (typeof entry.fingerprint === "string" && !seen.has(entry.fingerprint)) {
      seen.add(entry.fingerprint)
      history.rejected.push({ fp: entry.fingerprint, rule: entry.rule })
    }
    log("reject", round, entry)
  }

  while (stopReason === null) {
    // Empty, malformed or class-less attribution is a Harness configuration fault, never "unknown" (spec 3.2, 7).
    if (!current.attributionValid) { stopReason = "non-patchable:harness-config"; blocking = ["harness-config"]; break }
    // Mixed states: any non-patchable record blocks the round before the Proposer is called (spec 3.3, 7).
    const blockers = current.records.filter((record) => record.patchable !== true && record.repairClass !== "none")
    const patchable = current.records.filter((record) => record.patchable === true)
    if (blockers.length > 0) {
      blocking = [...new Set((blockers.length > 0 ? blockers : current.records).map((record) => record.repairClass))]
      stopReason = "non-patchable:" + blocking[0]
      break
    }
    if (current.fault === null && current.measured.stage === "pass") { stopReason = "converged"; break }
    if (patchable.length === 0) { stopReason = "non-patchable:harness-config"; blocking = ["harness-config"]; break }
    if (rounds >= budgets.maxIterations) { stopReason = "budget-exhausted:iterations"; break }
    if (oracleRuns >= budgets.maxOracleRuns) { stopReason = "budget-exhausted:oracleRuns"; break }
    if (consecutiveRejections >= budgets.maxConsecutiveRejections) { stopReason = "budget-exhausted:consecutiveRejections"; break }
    if (now() - started >= budgets.wallclockMs) { stopReason = "budget-exhausted:wallclock"; break }

    rounds += 1
    const round = rounds
    const scope = phase2aComputeScope({ records: patchable, view: current.state.X, map: current.state.M })
    const context = phase2aBuildProposalContext({
      round,
      budgetRemaining: {
        iterations: budgets.maxIterations - round, oracleRuns: budgets.maxOracleRuns - oracleRuns,
        consecutiveRejections: budgets.maxConsecutiveRejections - consecutiveRejections,
        proposalsPerRound: budgets.maxProposalsPerRound, wallclockMs: Math.max(0, budgets.wallclockMs - (now() - started)),
      },
      records: patchable, scope, state: current.state, history,
    })
    let outcome
    try { outcome = await phase2aInvokeProposer(proposer, context, { maxProposals: budgets.maxProposalsPerRound }) } catch {
      stopReason = "non-patchable:harness-config"; blocking = ["harness-config"]; break
    }
    log("propose", round, { status: outcome.status, proposals: outcome.proposals.length, scopeRecordIds: [...scope.recordIds] })
    if (outcome.status === "empty") { stopReason = "no-admissible-proposal"; break }
    if (outcome.status !== "proposed") {
      reject(round, { rule: "proposer", code: outcome.status, oracleCalls: 0 })
      continue
    }

    const accepted = []
    // Fingerprints admitted by L0 in this round: an equivalent second proposal is a duplicate before any Oracle call.
    const roundFingerprints = new Set()
    let oracleBudgetHit = false
    for (const item of outcome.proposals) {
      if (item.status !== "well-formed") {
        reject(round, { index: item.index, rule: item.rule ?? "schema", code: "malformed", reason: item.reason ?? null, oracleCalls: 0 })
        continue
      }
      const proposal = item.proposal
      const l0 = phase2aCheckL0({ state: current.state, frozen, sourceDigests, scope, baseline, proposal,
        history: { accepted: history.accepted.map((entry) => entry.fp),
          rejected: [...seen, ...evaluatedFingerprints, ...roundFingerprints] } })
      if (!l0.ok) {
        reject(round, { index: item.index, patchId: proposal.patchId, rule: l0.rule, code: l0.code, detail: l0.detail ?? null,
          oracleCalls: 0 })
        continue
      }
      roundFingerprints.add(l0.fingerprint)
      if (editedMultiEnvironment(l0.next, frozen)) {
        reject(round, { index: item.index, patchId: proposal.patchId, fingerprint: l0.fingerprint,
          rule: "edited-artifact-multi-environment", code: "edited-artifact-multi-environment", oracleCalls: 0 })
        continue
      }
      if (oracleRuns >= budgets.maxOracleRuns) { oracleBudgetHit = true; break }
      const evaluated = await evaluate(l0.next, round, l0.regenerateArtifact === true)
      if (!evaluated.attributionValid) {
        reject(round, { index: item.index, patchId: proposal.patchId, fingerprint: l0.fingerprint,
          rule: "harness-config", code: "invalid-attribution", oracleCalls: 1 })
        continue
      }
      // P1-C: an unbound or unreadable result is no evidence about the candidate; it is rejected before R2b.
      if (evaluated.fault !== null) {
        reject(round, { index: item.index, patchId: proposal.patchId, fingerprint: l0.fingerprint,
          rule: evaluated.fault === "artifact-binding" ? "artifact-binding" : "oracle-evidence",
          code: evaluated.fault === "artifact-binding" ? evaluated.artifact.binding : evaluated.fault, oracleCalls: 1 })
        continue
      }
      const blocker = evaluated.records.find(record => record.patchable !== true && record.repairClass !== "none"
        && (evaluated.measured.stage === "pass"
          || ["environment-integrity-violation", "harness-config"].includes(record.repairClass)))
      if (blocker) {
        reject(round, { index: item.index, patchId: proposal.patchId, fingerprint: l0.fingerprint,
          rule: "non-patchable", code: blocker.repairClass, oracleCalls: 1 })
        continue
      }
      const r2b = phase2aCheckR2b(baseline, evaluated.result?.semantic?.grounded?.representativeCandidateId ?? null)
      if (!r2b.ok) {
        reject(round, { index: item.index, patchId: proposal.patchId, fingerprint: l0.fingerprint, rule: "R2b", code: r2b.code,
          detail: r2b.detail, oracleCalls: 1 })
        continue
      }
      const decision = phase2aAccept({ before: current.measured, after: evaluated.measured, scope, epsilonLu6 })
      if (!decision.accepted) {
        reject(round, { index: item.index, patchId: proposal.patchId, fingerprint: l0.fingerprint, rule: decision.rule,
          detail: decision.detail, phiBefore: decision.phiBefore, phiAfter: decision.phiAfter, oracleCalls: 1 })
        continue
      }
      log("accept-candidate", round, { index: item.index, patchId: proposal.patchId, fingerprint: l0.fingerprint,
        rule: decision.rule, phiBefore: decision.phiBefore, phiAfter: decision.phiAfter, writtenPaths: l0.writtenPaths,
        writtenRanges: l0.writtenRanges })
      accepted.push({ proposal, decision, fingerprint: l0.fingerprint, evaluated })
    }
    // Candidates already verified this round are selected and committed even when the Oracle budget ran out mid-round.
    if (accepted.length > 0) {
      const best = phase2aSelectCandidate(accepted)
      const chosen = best.candidate
      for (const other of accepted) {
        if (other !== chosen) seen.add(other.fingerprint)
      }
      const deltaPhi = chosen.decision.phiAfter.map((value, index) => value - chosen.decision.phiBefore[index])
      history.accepted.push({ fp: chosen.fingerprint, deltaPhi, rule: chosen.decision.rule, patchId: chosen.proposal.patchId })
      log("select", round, { patchId: chosen.proposal.patchId, fingerprint: chosen.fingerprint, cost: best.cost,
        candidates: accepted.length, deltaPhi, oracleBudgetHit })
      consecutiveRejections = 0
      current = chosen.evaluated
    }
    if (oracleBudgetHit) {
      stopReason = current.fault === null && current.measured.stage === "pass" ? "converged" : "budget-exhausted:oracleRuns"
      break
    }
  }

  const phiFinal = phase2aPhi(current.measured, { epsilonLu6 })
  const progressOutcome = stopReason === "converged" ? "repaired-pass"
    : history.accepted.length > 0 && lexLess(phiFinal, phi0) ? "partially-improved" : "no-improvement"
  if ((progressOutcome === "repaired-pass") !== (stopReason === "converged")) throw new Error("illegal stop combination")
  log("stop", rounds, { stopReason, progressOutcome, phi0, phiFinal, oracleRuns, ...(blocking ? { blocking } : {}) })
  return deepFreeze({
    stopReason, progressOutcome, rounds, oracleRuns, budgets,
    phi0, phiFinal,
    initialFingerprint: phase2aStateFingerprint(initial.state),
    finalFingerprint: phase2aStateFingerprint(current.state),
    finalState: current.state,
    finalResult: current.result,
    finalRecords: current.records,
    history,
    audit,
  })
  } catch {
    const halted = haltedRun("non-patchable:harness-config", budgets ?? null)
    const phiFinal = current && phi0 ? phase2aPhi(current.measured, { epsilonLu6 }) : null
    const progressOutcome = history.accepted.length > 0 && phiFinal && lexLess(phiFinal, phi0)
      ? "partially-improved" : "no-improvement"
    return deepFreeze({ ...halted, rounds, oracleRuns, phi0, phiFinal, progressOutcome, history,
      finalState: current?.state ?? null, finalResult: current?.result ?? null, finalRecords: current?.records ?? [],
      initialFingerprint: initial ? phase2aStateFingerprint(initial.state) : null,
      finalFingerprint: current ? phase2aStateFingerprint(current.state) : null,
      audit: [...audit, { ...halted.audit[0], step: audit.length + 1, round: rounds, progressOutcome, oracleRuns,
        evidence: { code: "loop-configuration-failed" } }] })
  }
}
