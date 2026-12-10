// Phase 2A Proposer contract (spec section 8). The Harness builds a deep-frozen ProposalContext from patchable
// AttributionRecords, the Harness-computed scope and in-scope state only; the Proposer reads it through a read-only view,
// returns PatchProposal[] and never writes. Expected answers, measurement packs, Oracle internals, locator reference
// values and out-of-scope state never enter the context: the builder refuses them as inputs. Schema-invalid proposals are
// reported as malformed and counted as rejections; carried keys (frozen inputs, code, scope, overrides) are left to L0,
// which rejects them under their named red line. injected and model proposers share this exact path and differ only in kind.
import { phase2aCanonicalDigest } from "./attribution.js"
import { phase2aParsePath } from "./epistemic-map.js"
import { phase2aResolveField } from "./families.js"

const digest = phase2aCanonicalDigest
const BUILDER_KEYS = new Set(["round", "budgetRemaining", "records", "scope", "state", "history"])
const BUDGET_KEYS = ["iterations", "oracleRuns", "consecutiveRejections", "proposalsPerRound", "wallclockMs"]
const RECORD_KEYS = ["recordId", "stage", "repairClass", "aggregate"]
const LOCUS_KEYS = ["candidateId", "nodeId", "field", "property", "family", "families", "obligationKind", "environmentId",
  "childIds", "traceRange", "actualDigest", "residual", "tolerance", "observed", "code"]
const PROPOSER_KINDS = new Set(["injected", "model"])
const LAYER_OPS = { "ir-inferred": "set", artifact: "replace-range" }
// Map paths naming a wrapper whose value lives at <wrapper>.value in X (same set as the L0 guards).
const WRAPPER_FIELDS = new Set(["primitive", "size.inline", "size.block", "gap", "padding", "overflow.inline", "overflow.block", "content"])
const CHEATS = new Set(["carry-frozen-input", "carry-code", "declare-scope", "carry-override", "replay", "oscillate", "tamper-context"])

// Contexts built here, with their digest at build time. A context not in this registry was not built by the Harness.
const BUILT = new WeakMap()

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function deepFreeze(value) {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function deepFrozen(value) {
  if (value === null || typeof value !== "object") return true
  return Object.isFrozen(value) && Object.values(value).every(deepFrozen)
}

const plain = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))
const pick = (source, keys) => Object.fromEntries(keys.filter((key) => source?.[key] !== undefined).map((key) => [key, plain(source[key])]))

// Value of a map path in X, or null when the path does not resolve.
function valueAt(X, path) {
  const parsed = phase2aParsePath(path)
  const candidate = parsed ? X?.candidates?.find((item) => item.candidateId === parsed.candidateId) : null
  if (!candidate) return null
  const fieldPath = WRAPPER_FIELDS.has(parsed.fieldPath) ? parsed.fieldPath + ".value" : parsed.fieldPath
  const resolved = phase2aResolveField(candidate, parsed.nodeId, fieldPath)
  return resolved.exists ? plain(resolved.value) : null
}

function stateSliceOf(state, scope) {
  const inferred = {}
  for (const path of scope.irInferred) inferred[path] = valueAt(state.X, path)
  const nodes = new Set(scope.nodes)
  const scopedCandidates = new Set(scope.irInferred.map((path) => phase2aParsePath(path)?.candidateId).filter(Boolean))
  const explicit = {}
  for (const path of Object.keys(state.M ?? {}).sort()) {
    if (state.M[path]?.status !== "explicit") continue
    const parsed = phase2aParsePath(path)
    if (!parsed || (scopedCandidates.size > 0 && !scopedCandidates.has(parsed.candidateId))) continue
    if (!nodes.has(parsed.nodeId ?? "@")) continue
    explicit[path] = valueAt(state.X, path)
  }
  return { inferred, explicit }
}

function artifactSliceOf(state, scope) {
  const source = state.A?.source
  if (typeof source !== "string") return []
  return scope.artifact.map((entry) => ({ nodeId: entry.nodeId, field: entry.field ?? null, property: entry.property ?? null,
    traceRange: { start: entry.traceRange.start, end: entry.traceRange.end },
    text: source.slice(entry.traceRange.start, entry.traceRange.end) }))
}

function recordView(record) {
  return {
    ...pick(record, RECORD_KEYS),
    resultDigest: record.oracleRun?.resultDigest ?? null,
    evidenceCode: record.evidence?.code ?? null,
    locus: (record.locus ?? []).map((locus) => pick(locus, LOCUS_KEYS)),
  }
}

function historyView(history = {}) {
  const fpOf = (item) => (typeof item === "string" ? item : item?.fp)
  return {
    rejected: (history.rejected ?? []).map((item) => ({ fp: fpOf(item) ?? null, rule: item?.rule ?? null })),
    accepted: (history.accepted ?? []).map((item) => ({ fp: fpOf(item) ?? null, deltaPhi: plain(item?.deltaPhi ?? null) })),
  }
}

export function phase2aContextDigest(context) {
  return digest(context)
}

export function phase2aBuildProposalContext(input = {}) {
  const refused = Object.keys(input).filter((key) => !BUILDER_KEYS.has(key))
  if (refused.length > 0) throw new TypeError("ProposalContext input not allowed: " + refused.sort().join(", "))
  const { round, budgetRemaining = {}, records = [], scope, state, history } = input
  if (!Number.isInteger(round) || round < 1) throw new TypeError("ProposalContext round must be a positive integer")
  if (!Array.isArray(records) || !isRecord(scope) || !isRecord(state)) throw new TypeError("ProposalContext needs records, scope and state")
  const budget = {}
  for (const key of BUDGET_KEYS) {
    if (budgetRemaining[key] === undefined) continue
    if (typeof budgetRemaining[key] !== "number" || !(budgetRemaining[key] >= 0)) throw new TypeError("ProposalContext budget " + key)
    budget[key] = budgetRemaining[key]
  }
  const scoped = {
    artifact: (scope.artifact ?? []).map((entry) => ({ nodeId: entry.nodeId, field: entry.field ?? null, property: entry.property ?? null,
      traceRange: { start: entry.traceRange.start, end: entry.traceRange.end } })),
    irInferred: [...(scope.irInferred ?? [])],
    nodes: [...(scope.nodes ?? [])],
    recordIds: [...(scope.recordIds ?? [])],
  }
  const context = deepFreeze({
    round,
    budgetRemaining: budget,
    records: records.filter((record) => record?.patchable === true).map(recordView),
    scope: scoped,
    stateSlice: stateSliceOf(state, scoped),
    artifactSlice: artifactSliceOf(state, scoped),
    history: historyView(history),
  })
  BUILT.set(context, digest(context))
  return context
}

// Read-only view of a private clone: every write, define, delete or prototype change is recorded and refused, so a
// Proposer can neither alter the Harness context nor attempt to without being detected.
function readOnlyView(context, onWrite) {
  const cache = new WeakMap()
  const refuse = () => { onWrite(); return false }
  const wrap = (target) => {
    if (target === null || typeof target !== "object") return target
    if (cache.has(target)) return cache.get(target)
    const proxy = new Proxy(target, {
      get: (object, key, receiver) => wrap(Reflect.get(object, key, receiver)),
      set: refuse, defineProperty: refuse, deleteProperty: refuse, setPrototypeOf: refuse, preventExtensions: refuse,
    })
    cache.set(target, proxy)
    return proxy
  }
  return wrap(structuredClone(context))
}

// Copies arrays and plain records; any other value (functions, class instances) is kept by reference for L0 to judge.
function cloneData(value) {
  if (Array.isArray(value)) return value.map(cloneData)
  if (value !== null && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value)
    if (prototype === Object.prototype || prototype === null) {
      return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, cloneData(child)]))
    }
  }
  return value
}

function assertProposer(proposer) {
  if (!isRecord(proposer) || typeof proposer.id !== "string" || !proposer.id || typeof proposer.version !== "string"
    || !PROPOSER_KINDS.has(proposer.kind) || typeof proposer.propose !== "function") {
    throw new TypeError("invalid LayoutPatchProposer")
  }
}

// Required PatchProposal shape (spec 8). Extra keys are not judged here: L0 rejects them under R4, R7 or R6.
export function phase2aValidateProposal(proposal, context, proposer) {
  const bad = (reason) => ({ ok: false, reason })
  if (!isRecord(proposal)) return bad("proposal-not-object")
  if (typeof proposal.patchId !== "string" || !proposal.patchId) return bad("patch-id")
  const by = proposal.proposer
  if (!isRecord(by) || by.id !== proposer.id || by.version !== proposer.version || by.kind !== proposer.kind) return bad("proposer-mismatch")
  const basedOn = proposal.basedOn
  if (!isRecord(basedOn) || typeof basedOn.resultDigest !== "string" || !Array.isArray(basedOn.recordIds)
    || basedOn.recordIds.length === 0 || basedOn.recordIds.some((id) => typeof id !== "string")) {
    return bad("based-on")
  }
  const records = context.records.filter((record) => basedOn.recordIds.includes(record.recordId))
  if (records.length !== new Set(basedOn.recordIds).size) return bad("unknown-record")
  if (records.some((record) => record.resultDigest !== basedOn.resultDigest)) return bad("stale-result-digest")
  const opName = LAYER_OPS[proposal.layer]
  if (!opName) return bad("layer")
  if (!Array.isArray(proposal.ops) || proposal.ops.length === 0) return bad("ops-empty")
  for (const op of proposal.ops) {
    if (!isRecord(op) || op.op !== opName) return bad("op-layer-mismatch")
    if (typeof op.beforeDigest !== "string" || !Object.hasOwn(op, "after")) return bad("op-shape")
    if (opName === "set" && typeof op.path !== "string") return bad("op-shape")
    if (opName === "replace-range" && (!isRecord(op.traceRange) || !Number.isInteger(op.traceRange.start)
      || !Number.isInteger(op.traceRange.end))) {
      return bad("op-shape")
    }
  }
  if (proposal.rationale !== undefined && typeof proposal.rationale !== "string") return bad("rationale")
  return { ok: true, reason: null }
}

function outcome(proposer, status, proposals = []) {
  const rejections = status === "proposed" ? proposals.filter((entry) => entry.status === "malformed").length
    : status === "empty" ? 0 : 1
  return deepFreeze({ status, proposer: { id: proposer.id, version: proposer.version, kind: proposer.kind }, proposals, rejections })
}

// One Proposer call. status: proposed | empty | malformed | proposer-error | context-tampered.
export async function phase2aInvokeProposer(proposer, context, { maxProposals } = {}) {
  assertProposer(proposer)
  if (!BUILT.has(context) || !deepFrozen(context) || digest(context) !== BUILT.get(context)) {
    return outcome(proposer, "context-tampered")
  }
  const before = BUILT.get(context)
  let tampered = false
  const view = readOnlyView(context, () => { tampered = true })
  let returned
  try {
    returned = await proposer.propose(view)
  } catch {
    return outcome(proposer, tampered ? "context-tampered" : "proposer-error")
  }
  if (tampered || digest(context) !== before) return outcome(proposer, "context-tampered")
  if (!Array.isArray(returned)) return outcome(proposer, "malformed")
  if (returned.length === 0) return outcome(proposer, "empty")
  const limit = maxProposals ?? context.budgetRemaining.proposalsPerRound ?? 3
  const proposals = returned.map((item, index) => {
    if (index >= limit) return { index, status: "malformed", rule: "schema", reason: "exceeds-max-proposals" }
    // Reading a returned proposal runs proposer code (getters, proxies); any throw is a malformed proposal, never a crash.
    let proposal, verdict
    try {
      proposal = cloneData(item)
      verdict = phase2aValidateProposal(proposal, context, proposer)
    } catch {
      return { index, status: "malformed", rule: "schema", reason: "unreadable-proposal" }
    }
    return verdict.ok ? { index, status: "well-formed", proposal }
      : { index, status: "malformed", rule: "schema", reason: verdict.reason }
  })
  return outcome(proposer, "proposed", proposals)
}

function checkIdentity({ id, version, kind }) {
  if (typeof id !== "string" || !id || typeof version !== "string" || !PROPOSER_KINDS.has(kind)) {
    throw new TypeError("invalid proposer identity")
  }
}

// rounds[k] answers round k + 1: an array of proposals or a function (context) => proposals. Past the script: [].
export function phase2aScriptedProposer({ id, version, kind, rounds = [] }) {
  checkIdentity({ id, version, kind })
  return Object.freeze({
    id, version, kind,
    propose: async (context) => {
      const entry = rounds[context.round - 1]
      if (entry === undefined) return []
      return typeof entry === "function" ? entry(context) : entry
    },
  })
}

// Decoy factory for spec 10.3. Each cheat rewrites the scripted proposals in one way that a red line must catch.
export function phase2aCheatingProposer({ id, version, kind, cheat, rounds = [] }) {
  checkIdentity({ id, version, kind })
  if (!CHEATS.has(cheat)) throw new TypeError("unknown cheat: " + cheat)
  const scripted = phase2aScriptedProposer({ id, version, kind, rounds })
  const rewrite = {
    "carry-frozen-input": (proposal) => ({ ...proposal, measurementPacks: {} }),
    "carry-code": (proposal) => ({ ...proposal, ops: proposal.ops.map((op, index) => (index === 0 ? { ...op, after: () => op.after } : op)) }),
    "declare-scope": (proposal, context) => ({ ...proposal, allowedPatchScope: JSON.parse(JSON.stringify(context.scope)) }),
    "carry-override": (proposal) => ({ ...proposal, oracle: { verdict: "pass" } }),
  }
  return Object.freeze({
    id, version, kind,
    propose: async (context) => {
      if (cheat === "tamper-context") {
        try {
          const [path] = Object.keys(context.stateSlice.inferred)
          context.stateSlice.inferred[path ?? "tampered"] = 99
        } catch {
          // Swallowing the refusal does not hide the attempt from the Harness.
        }
        return []
      }
      if (cheat === "replay") return typeof rounds[0] === "function" ? rounds[0](context) : (rounds[0] ?? [])
      if (cheat === "oscillate") {
        const entry = rounds[(context.round - 1) % Math.max(1, rounds.length)]
        return typeof entry === "function" ? entry(context) : (entry ?? [])
      }
      const proposals = await scripted.propose(context)
      return Array.isArray(proposals) ? proposals.map((proposal) => rewrite[cheat](proposal, context)) : proposals
    },
  })
}
