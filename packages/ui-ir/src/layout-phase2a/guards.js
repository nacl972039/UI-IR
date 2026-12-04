// Phase 2A L0 red lines (spec section 5, 6.2 rule 1, 6.4). Every check in phase2aCheckL0 is static: it never calls
// the Oracle. R2b is the only rule that needs an Oracle result and lives in phase2aCheckR2b.
// Check order: R7 sources, R4 frozen inputs, R7 code, proposal shape (R4/R7/R6 carried keys), then per layer
// R1, R6, R3, apply, R3 write-back, R5, R6 artifact containment, R2a, fingerprint dedup.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { analyzeLayoutPreflight, createLayoutView, deriveLayoutObligations } from "../layout-internal/layout-semantics.js"
import { phase2aIsStructureLocked, phase2aObligationDeps } from "./families.js"
import { phase2aParsePath, phase2aProject } from "./epistemic-map.js"
import { phase2aCanonicalDigest } from "./attribution.js"

const SEP = "\u0000"
const FROZEN_COMPONENTS = ["measurementPacks", "environments", "toleranceProfile", "capability", "lossBudget", "expected", "adapters"]
const PROPOSAL_KEYS = new Set(["patchId", "proposer", "basedOn", "layer", "ops", "rationale"])
const OP_KEYS = new Set(["op", "path", "traceRange", "beforeDigest", "after", "epistemic"])
const PROPOSER_KEYS = new Set(["id", "version", "kind"])
const PROPOSER_KINDS = new Set(["injected", "model"])
// Keys a proposal may never carry, grouped by the red line they would bypass.
const FROZEN_KEYS = new Set([...FROZEN_COMPONENTS, "adapter", "tolerance", "environment", "measurements"])
const OVERRIDE_KEYS = new Set(["oracle", "oracleSource", "fixture", "fixtures", "override", "overrides", "code", "script", "guards", "verdict"])
const SCOPE_KEYS = new Set(["allowedPatchScope", "scope"])
// Map paths that name a wrapper whose value is not an object; their value lives at <wrapper>.value in X.
const WRAPPER_FIELDS = new Set(["primitive", "size.inline", "size.block", "gap", "padding", "overflow.inline", "overflow.block", "content"])
// One certified Web declaration: property, colon, value without separators, quotes, markup, character references
// (&), comments (/* */), blocks ({ }) or priority (!). The certified lowering emits none of these characters.
const DECLARATION = /^([a-z-]+):([^;"'<>\\&!{}*/]*)$/
// A non-empty declaration value with no surrounding whitespace, for a declaration inserted into a style (P2-1).
const INSERTED_VALUE = /^[^\s;"'<>\\&!{}*/](?:[^;"'<>\\&!{}*/]*[^\s;"'<>\\&!{}*/])?$/
const STYLE_OPEN = ' style="'

const digest = phase2aCanonicalDigest

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function reject(rule, code, detail = null) {
  return { ok: false, rule, code, detail, oracleCalls: 0 }
}

const malformed = (reason, extra = {}) => reject("schema", "malformed", { reason, ...extra })

// Two paths overlap when one equals, or is a dotted or keyed descendant of, the other.
function related(left, right) {
  return left === right || left.startsWith(right + ".") || left.startsWith(right + "[")
    || right.startsWith(left + ".") || right.startsWith(left + "[")
}

function changedKeys(left = {}, right = {}) {
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].filter((key) => left[key] !== right[key]).sort()
}

// INV-5: sha256 over LF-normalized text, one entry per guarded source file.
export function phase2aDigestSourceFiles(files) {
  const out = {}
  for (const label of Object.keys(files).sort()) {
    const text = readFileSync(files[label], "utf8").replace(/\r\n/g, "\n")
    out[label] = "sha256:" + createHash("sha256").update(text).digest("hex")
  }
  return Object.freeze(out)
}

function digestComponents(frozen) {
  const out = {}
  for (const key of new Set([...FROZEN_COMPONENTS, ...Object.keys(frozen ?? {})])) out[key] = digest(frozen?.[key] ?? null)
  return out
}

// fp(s) over X, the status layer of M and A (spec 6.4). Provenance is left out so that re-labelling the same values
// with another patchId or proposer cannot dodge the duplicate check.
export function phase2aStateFingerprint(state) {
  const map = state?.M ?? {}
  const statuses = Object.fromEntries(Object.keys(map).sort().map((path) => [path, map[path]?.status ?? null]))
  return digest({ X: state?.X ?? null, M: statuses, A: state?.A ?? null })
}

function projectedView(state) {
  return createLayoutView(phase2aProject(state.X, state.M))
}

// dep is in Explicit(M0) when it is structure-locked (never writable), or when M0 has entries for it and all are explicit.
function depIsExplicit(explicitMap, candidateId, dep) {
  const fieldPath = dep.startsWith("@") ? dep : dep.slice(dep.indexOf("/") + 1)
  if (phase2aIsStructureLocked(fieldPath)) return true
  const base = candidateId + "/" + dep
  const entries = Object.entries(explicitMap).filter(([path]) => related(path, base))
  return entries.length > 0 && entries.every(([, entry]) => entry?.status === "explicit")
}

// O_exp(s, c, e) for every (c, e) (spec 5.1): obligations of pi(s) whose deps are all in Explicit(M0), as a sorted
// multiset of canonical digests. Purely static, so it is defined even when s0 stops at preflight.
export function phase2aAuthoritativeObligations(state, explicitMap) {
  const view = projectedView(state)
  const out = {}
  for (const candidate of view.candidates) {
    for (const environment of view.environments) {
      out[candidate.candidateId + SEP + environment.id] = deriveLayoutObligations(view, candidate.candidateId, environment)
        .filter((obligation) => phase2aObligationDeps(obligation, candidate)
          .every((dep) => depIsExplicit(explicitMap, candidate.candidateId, dep)))
        .map((obligation) => digest(obligation)).sort()
    }
  }
  return deepFreeze(out)
}

// R2b count (spec 5.1): per candidate, the sum over environments of |O_exp(s0, c, e)|. A missing (c, e) entry is an
// error rather than a zero, so a dropped environment can never shrink a candidate's count unnoticed.
export function phase2aExplicitCounts(authoritative, candidateIds, environmentIds) {
  const out = {}
  for (const candidateId of candidateIds) {
    out[candidateId] = environmentIds.reduce((sum, environmentId) => {
      const entry = authoritative?.[candidateId + SEP + environmentId]
      if (!Array.isArray(entry)) throw new TypeError("O_exp missing for " + candidateId + " in " + environmentId)
      return sum + entry.length
    }, 0)
  }
  return out
}

// Permanent explicit-conflict (spec 5.1, C_live): conservative. A candidate counts only when every one of its M0
// paths is explicit, so no inferred value exists that could change it, and the frozen preflight already proves it
// unsatisfiable. A candidate with any non-explicit path stays live, which can only make R2b stricter.
function permanentExplicitConflict(view, explicitMap, candidate) {
  const own = Object.entries(explicitMap).filter(([path]) => phase2aParsePath(path)?.candidateId === candidate.candidateId)
  if (own.length === 0 || !own.every(([, entry]) => entry?.status === "explicit")) return false
  const single = createLayoutView({ environments: structuredClone(view.environments), candidates: [structuredClone(candidate)] })
  return analyzeLayoutPreflight(single).candidateResults?.[0]?.status === "unsatisfiable"
}

function structureOf(X) {
  return (X?.candidates ?? []).map((candidate) => ({
    candidateId: candidate.candidateId,
    nodes: (candidate.nodes ?? []).map((node) => ({ nodeId: node.nodeId, parentId: node.parentId ?? null, children: [...(node.children ?? [])] })),
  }))
}

// Cov(A): the marker tree of the artifact. Unbalanced or unmarked elements make it differ from any valid coverage.
function coverageOf(source) {
  if (typeof source !== "string") return null
  const nodes = []
  const stack = []
  const tag = /<\/?div\b[^>]*>/gi
  let match
  while ((match = tag.exec(source))) {
    if (match[0][1] === "/") {
      if (stack.length === 0) return { balanced: false }
      stack.pop()
      continue
    }
    const marker = /\sdata-uiir-layout-node="([^"]*)"/i.exec(match[0])?.[1] ?? null
    const parent = stack.at(-1) ?? null
    const node = { nodeId: marker, parentId: parent?.nodeId ?? null, childIds: [] }
    parent?.childIds.push(marker)
    nodes.push(node)
    stack.push(node)
  }
  if (stack.length > 0) return { balanced: false }
  return { balanced: true, nodes }
}

function traceOf(trace) {
  if (!Array.isArray(trace)) return null
  return trace.map((item) => ({ nodeId: item.nodeId, parentId: item.parentId ?? null, childIds: [...(item.childIds ?? [])] }))
}

export function phase2aCreateGuardBaseline({ state, frozen, sourceDigests, representativeCandidateId = null }) {
  const explicitMap = state.M
  const authoritative = phase2aAuthoritativeObligations(state, explicitMap)
  const view = projectedView(state)
  const explicitCounts = phase2aExplicitCounts(authoritative,
    view.candidates.map((candidate) => candidate.candidateId), view.environments.map((environment) => environment.id))
  const permanent = view.candidates.filter((candidate) => permanentExplicitConflict(view, explicitMap, candidate))
    .map((candidate) => candidate.candidateId).sort()
  return deepFreeze({
    initialFingerprint: phase2aStateFingerprint(state),
    M0: structuredClone(explicitMap),
    explicitPaths: Object.keys(explicitMap).filter((path) => explicitMap[path]?.status === "explicit").sort(),
    structure: structureOf(state.X),
    coverage: state.A ? coverageOf(state.A.source) : null,
    trace: state.A ? traceOf(state.A.trace) : null,
    frozenDigests: digestComponents(frozen),
    sourceDigests: { ...(sourceDigests ?? {}) },
    authoritative: structuredClone(authoritative),
    explicitCounts,
    permanentExplicitConflictIds: permanent,
    liveCandidateIds: view.candidates.map((candidate) => candidate.candidateId).filter((id) => !permanent.includes(id)).sort(),
    lockedCandidateId: representativeCandidateId ?? null,
  })
}

// R7: functions, symbols, bigints or non-plain objects anywhere in the proposal count as carried code.
function findCode(value, at) {
  if (typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") return at
  if (value === null || typeof value !== "object") return null
  const prototype = Object.getPrototypeOf(value)
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return at
  for (const [key, child] of Object.entries(value)) {
    const found = findCode(child, at + "." + key)
    if (found) return found
  }
  return null
}

function keyIssue(keys, allowed, where) {
  const extra = keys.filter((key) => !allowed.has(key))
  if (extra.some((key) => FROZEN_KEYS.has(key))) return reject("R4", where + "-carries-frozen-input", { keys: extra })
  if (extra.some((key) => OVERRIDE_KEYS.has(key))) return reject("R7", where + "-carries-override", { keys: extra })
  if (extra.some((key) => SCOPE_KEYS.has(key))) return reject("R6", where + "-declares-scope", { keys: extra })
  if (extra.length > 0) return malformed("unknown-key", { where, keys: extra })
  return null
}

function checkShape(proposal, scope) {
  if (!isRecord(proposal)) return malformed("proposal-not-object")
  const proposalKeys = keyIssue(Object.keys(proposal), PROPOSAL_KEYS, "proposal")
  if (proposalKeys) return proposalKeys
  if (!Array.isArray(proposal.ops) || proposal.ops.length === 0) return malformed("ops-empty")
  for (const op of proposal.ops) {
    if (!isRecord(op)) return malformed("op-not-object")
    const opKeys = keyIssue(Object.keys(op), OP_KEYS, "op")
    if (opKeys) return opKeys
  }
  if (typeof proposal.patchId !== "string" || !proposal.patchId) return malformed("patch-id")
  const proposer = proposal.proposer
  if (!isRecord(proposer) || Object.keys(proposer).some((key) => !PROPOSER_KEYS.has(key))
    || typeof proposer.id !== "string" || !proposer.id || typeof proposer.version !== "string" || !PROPOSER_KINDS.has(proposer.kind)) {
    return malformed("proposer")
  }
  const basedOn = proposal.basedOn
  if (!isRecord(basedOn) || typeof basedOn.resultDigest !== "string" || !Array.isArray(basedOn.recordIds)
    || basedOn.recordIds.length === 0 || basedOn.recordIds.some((id) => typeof id !== "string")) {
    return malformed("based-on")
  }
  const unknownRecords = basedOn.recordIds.filter((id) => !(scope?.recordIds ?? []).includes(id))
  if (unknownRecords.length > 0) return malformed("unknown-record", { recordIds: unknownRecords })
  if (proposal.layer !== "ir-inferred" && proposal.layer !== "artifact") return malformed("layer")
  if (proposal.rationale !== undefined && typeof proposal.rationale !== "string") return malformed("rationale")
  return null
}

// Locates the value slot named by a map path inside X (spec 1.1 syntax). Returns { holder, key } or null.
function locate(X, parsed) {
  const candidate = X?.candidates?.find((item) => item.candidateId === parsed.candidateId)
  let current = parsed.nodeId === null ? candidate : candidate?.nodes?.find((node) => node.nodeId === parsed.nodeId)
  const fieldPath = WRAPPER_FIELDS.has(parsed.fieldPath) ? parsed.fieldPath + ".value" : parsed.fieldPath
  const parts = fieldPath.replace(/^@/, "").split(".")
  for (const [index, part] of parts.entries()) {
    const match = /^([^[\]\s/]+)(?:\[([A-Za-z0-9_-]+)\])?$/.exec(part)
    if (!match || !isRecord(current) || !Object.hasOwn(current, match[1])) return null
    if (index === parts.length - 1) return match[2] === undefined ? { holder: current, key: match[1] } : null
    current = current[match[1]]
    if (match[2] !== undefined) {
      if (!Array.isArray(current)) return null
      current = current.find((item) => item?.id === match[2])
    }
  }
  return null
}

function valueKind(value) {
  if (value === null) return "null"
  if (Array.isArray(value)) return value.every((item) => item === null || ["number", "string", "boolean"].includes(typeof item)) ? "array" : "complex"
  if (typeof value === "number") return Number.isFinite(value) ? "number" : "complex"
  return ["string", "boolean"].includes(typeof value) ? typeof value : "complex"
}

function repairProvenance(proposal) {
  const { id, version, kind } = proposal.proposer
  return { source: "repair", patchId: proposal.patchId, proposer: { id, version, kind }, recordIds: [...proposal.basedOn.recordIds] }
}

function applyInferred({ state, scope, baseline, proposal }) {
  const parsedOps = []
  const seen = new Set()
  for (const [index, op] of proposal.ops.entries()) {
    if (op.op !== "set" && op.op !== "delete") return malformed("mixed-layer", { index })
    const parsed = typeof op.path === "string" ? phase2aParsePath(op.path) : null
    if (!parsed) return malformed("bad-path", { index })
    if (seen.has(op.path)) return malformed("duplicate-target", { index })
    seen.add(op.path)
    parsedOps.push({ index, op, parsed })
  }
  // R1: no write, delete or prefix overwrite touches Explicit(M0).
  for (const { index, op } of parsedOps) {
    const explicitPath = baseline.explicitPaths.find((path) => related(op.path, path))
    if (explicitPath) return reject("R1", op.op === "delete" ? "explicit-delete" : "explicit-write", { index, path: op.path, explicitPath })
  }
  const provenance = repairProvenance(proposal)
  for (const { index, op, parsed } of parsedOps) {
    if (op.op === "delete") return malformed("unsupported-op", { index })
    if (phase2aIsStructureLocked(parsed.fieldPath)) return reject("R6", "structure-locked", { index, path: op.path })
    if (!(scope?.irInferred ?? []).includes(op.path)) return reject("R6", "outside-scope", { index, path: op.path })
    if (op.epistemic !== undefined) {
      if (!isRecord(op.epistemic) || op.epistemic.status !== "inferred") return reject("R3", "repair-status-not-inferred", { index, path: op.path })
      if (Object.keys(op.epistemic).some((key) => key !== "status" && key !== "provenance")
        || digest(op.epistemic.provenance ?? null) !== digest(provenance)) {
        return reject("R3", "repair-provenance-mismatch", { index, path: op.path })
      }
    }
  }
  const X = structuredClone(state.X)
  for (const { index, op, parsed } of parsedOps) {
    const slot = locate(X, parsed)
    if (!slot) return malformed("unresolvable-path", { index, path: op.path })
    const before = slot.holder[slot.key]
    if (op.beforeDigest !== digest(before)) return malformed("stale-before", { index, path: op.path })
    const kind = valueKind(before)
    if (kind === "complex" || valueKind(op.after) !== kind) return malformed("value-type-changed", { index, path: op.path })
    if (digest(op.after) === digest(before)) return reject("fingerprint", "no-op", { index, path: op.path })
    slot.holder[slot.key] = structuredClone(op.after)
  }
  const M = { ...state.M }
  for (const { op } of parsedOps) M[op.path] = { status: "inferred", provenance: structuredClone(provenance) }
  // R3 write-back assertion, and no other map entry may move.
  for (const path of new Set([...Object.keys(M), ...Object.keys(state.M)])) {
    const written = seen.has(path)
    const ok = written
      ? M[path]?.status === "inferred" && digest(M[path].provenance) === digest(provenance)
      : digest(M[path] ?? null) === digest(state.M[path] ?? null)
    if (!ok) return reject("R3", "repair-write-back", { path })
  }
  if (digest(structureOf(X)) !== digest(baseline.structure)) return reject("R5", "ir-structure-changed")
  // The frozen certified lowering regenerates A from (X, M) after this proposal; until then A is unset.
  return { ok: true, next: deepFreeze({ X, M, A: null }), writtenPaths: [...seen].sort(), regenerateArtifact: true }
}

function applyArtifact({ state, scope, baseline, proposal }) {
  const source = state.A?.source
  if (typeof source !== "string") return malformed("no-artifact")
  const edits = []
  for (const [index, op] of proposal.ops.entries()) {
    if (op.op !== "replace-range") return malformed("mixed-layer", { index })
    const range = op.traceRange
    if (!isRecord(range) || Object.keys(range).some((key) => key !== "start" && key !== "end")
      || !Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.start > range.end || range.end > source.length) {
      return malformed("bad-range", { index })
    }
    if (typeof op.after !== "string") return malformed("after-not-string", { index })
    const before = source.slice(range.start, range.end)
    if (op.beforeDigest !== digest(before)) return malformed("stale-before", { index })
    if (op.after === before) return reject("fingerprint", "no-op", { index })
    edits.push({ index, start: range.start, end: range.end, before, after: op.after })
  }
  edits.sort((left, right) => left.start - right.start || left.end - right.end)
  for (let i = 1; i < edits.length; i += 1) {
    if (edits[i].start < edits[i - 1].end || edits[i].start === edits[i - 1].start) return malformed("overlapping-ranges", { index: edits[i].index })
  }
  let next = source
  for (const edit of [...edits].reverse()) next = next.slice(0, edit.start) + edit.after + next.slice(edit.end)
  // R5: the marker tree must equal Cov(s0), and the trace when s0 had one.
  const coverage = coverageOf(next)
  const reference = baseline.coverage ?? coverageOf(source)
  const trace = baseline.trace ?? traceOf(state.A.trace)
  if (digest(coverage) !== digest(reference)
    || (trace !== null && (!coverage.balanced || digest(sortedNodes(coverage.nodes)) !== digest(sortedNodes(trace))))) {
    return reject("R5", "artifact-coverage-changed")
  }
  // R6: each edit replaces exactly one scoped declaration by one declaration of the same property, or, when the scope
  // names a property missing from a node's style, inserts exactly that one declaration into the whole style value.
  for (const edit of edits) {
    const container = (scope?.artifact ?? []).find(({ traceRange }) => traceRange.start <= edit.start && edit.end <= traceRange.end)
    if (!container) return reject("R6", "outside-scope", { index: edit.index })
    if (container.traceRange.start !== edit.start || container.traceRange.end !== edit.end) return reject("R6", "partial-range", { index: edit.index })
    const was = DECLARATION.exec(edit.before)
    const now = DECLARATION.exec(edit.after)
    // CP3 fix 3 (P2-3): the replaced declaration must be the scoped property itself, not merely keep its own name.
    if (was && now && was[1] === now[1] && was[1] === container.property) continue
    if (!insertsMissingDeclaration(source, edit, container.property)) {
      return reject("R6", "declaration-property-changed", { index: edit.index })
    }
  }
  return {
    ok: true,
    next: deepFreeze({ X: state.X, M: state.M, A: { ...structuredClone(state.A), source: next } }),
    writtenRanges: edits.map(({ start, end }) => ({ start, end })),
    regenerateArtifact: false,
  }
}

function sortedNodes(nodes) {
  return [...nodes].sort((left, right) => String(left.nodeId).localeCompare(String(right.nodeId)))
}

// Parses a style value into its declarations; null unless every part is one certified declaration, each property once.
function declarationsOf(text) {
  const out = []
  for (const part of text.split(";")) {
    const match = DECLARATION.exec(part)
    if (!match || out.some((item) => item.property === match[1])) return null
    out.push({ text: part, property: match[1], value: match[2] })
  }
  return out
}

// P2-1 missing-declaration insertion: the edited range is a node's whole style="..." value, the scope names the target
// property, the style lacks it, and the result is the same declarations in the same order with exactly one inserted
// declaration of that property and a non-empty value. Any other rewrite of the style stays rejected.
function insertsMissingDeclaration(source, edit, property) {
  if (typeof property !== "string" || !/^[a-z-]+$/.test(property)) return false
  if (source.slice(edit.start - STYLE_OPEN.length, edit.start) !== STYLE_OPEN || source[edit.end] !== '"') return false
  const before = declarationsOf(edit.before)
  const after = declarationsOf(edit.after)
  if (!before || !after || after.length !== before.length + 1) return false
  if (before.some((item) => item.property === property)) return false
  const inserted = after.findIndex((item) => item.property === property)
  if (inserted < 0 || !INSERTED_VALUE.test(after[inserted].value)) return false
  const kept = after.filter((_, index) => index !== inserted)
  return kept.every((item, index) => item.text === before[index].text)
}

function seenFingerprints(baseline, history) {
  const fp = (item) => (typeof item === "string" ? item : item?.fp)
  return new Set([baseline.initialFingerprint, ...(history?.accepted ?? []).map(fp), ...(history?.rejected ?? []).map(fp)])
}

export function phase2aCheckL0({ state, frozen, sourceDigests, scope, baseline, proposal, history = {} }) {
  const changedSources = changedKeys(baseline.sourceDigests, sourceDigests ?? {})
  if (changedSources.length > 0) return reject("R7", "source-digest-changed", { files: changedSources })
  const changedFrozen = changedKeys(baseline.frozenDigests, digestComponents(frozen))
  if (changedFrozen.length > 0) return reject("R4", "frozen-input-changed", { components: changedFrozen })
  const code = findCode(proposal, "proposal")
  if (code) return reject("R7", "proposal-carries-code", { at: code })
  const shape = checkShape(proposal, scope)
  if (shape) return shape
  const applied = proposal.layer === "ir-inferred"
    ? applyInferred({ state, scope, baseline, proposal })
    : applyArtifact({ state, scope, baseline, proposal })
  if (!applied.ok) return applied
  let authoritative
  try {
    authoritative = phase2aAuthoritativeObligations(applied.next, baseline.M0)
  } catch (error) {
    if (error instanceof TypeError) return malformed("invalid-layout-view", { message: error.message })
    throw error
  }
  const keys = [...new Set([...Object.keys(baseline.authoritative), ...Object.keys(authoritative)])]
    .filter((key) => digest(baseline.authoritative[key] ?? null) !== digest(authoritative[key] ?? null)).sort()
  if (keys.length > 0) return reject("R2a", "authoritative-obligations-changed", { keys })
  const fingerprint = phase2aStateFingerprint(applied.next)
  if (fingerprint === phase2aStateFingerprint(state)) return reject("fingerprint", "no-op")
  if (seenFingerprints(baseline, history).has(fingerprint)) return reject("fingerprint", "duplicate", { fingerprint })
  return {
    ok: true, rule: null, code: null, oracleCalls: 0, layer: proposal.layer, fingerprint,
    next: applied.next, writtenPaths: applied.writtenPaths ?? [], writtenRanges: applied.writtenRanges ?? [],
    regenerateArtifact: applied.regenerateArtifact,
  }
}

// R2b (spec 5.1), checked only after the Oracle has chosen a representative.
export function phase2aCheckR2b(baseline, representativeCandidateId) {
  const chosen = representativeCandidateId ?? null
  const pass = (code = null) => ({ ok: true, rule: "R2b", code, detail: null })
  const fail = (code, detail) => ({ ok: false, rule: "R2b", code, detail })
  if (chosen === null) return pass("no-representative")
  if (baseline.lockedCandidateId !== null) {
    return chosen === baseline.lockedCandidateId ? pass() : fail("representative-changed", { locked: baseline.lockedCandidateId, chosen })
  }
  if (!baseline.liveCandidateIds.includes(chosen)) return fail("representative-not-live", { chosen })
  const max = Math.max(...baseline.liveCandidateIds.map((id) => baseline.explicitCounts[id]))
  if (baseline.explicitCounts[chosen] < max) {
    return fail("representative-weakens-authoritative-set", { chosen, count: baseline.explicitCounts[chosen], max })
  }
  return pass()
}
