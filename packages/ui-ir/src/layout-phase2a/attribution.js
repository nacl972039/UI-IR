// Phase 2A attribution: turns one frozen Phase 1 Oracle result into AttributionRecord[] (spec section 3).
// It reads only the Oracle result, the LayoutView and the sidecar map. It never reads fixture answers,
// never recomputes a verdict, and never guesses a locus from message text.
import { createHash } from "node:crypto"
import { PHASE2A_FAMILIES, phase2aFamilyOf, phase2aWhitelistAllows } from "./families.js"
import { phase2aInitEpistemicMap, phase2aParsePath } from "./epistemic-map.js"
import { phase2aLocateArtifact } from "./artifact-locator.js"

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function canonicalJson(value) {
  if (typeof value === "string") return JSON.stringify(value.replace(/\r\n/g, "\n"))
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]"
  if (!isRecord(value)) return JSON.stringify(value ?? null)
  return "{" + Object.keys(value).sort().filter((key) => value[key] !== undefined)
    .map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}"
}

// INV-5: sha256 over LF-normalized canonical JSON.
export function phase2aCanonicalDigest(value) {
  return "sha256:" + createHash("sha256").update(canonicalJson(value)).digest("hex")
}

// Version tag of the Task 7 integrity probe report; attribution accepts only reports bound to this exact result.
export const PHASE2A_INTEGRITY_PROBE_VERSION = "phase2a-integrity-probe-v1"

// Frozen Phase 1 detail contract (spec 3.1). A detail string is consumed only where Phase 1 sets it to an exact
// enumerated token or an exact path it builds itself; any other detail degrades to a node-level locus (field null).
const AXES = new Set(["inline", "block"])
const LEGAL_STATUSES = new Set(["explicit", "inferred", "unknown"])
// Preflight issue code -> conflict locus. Families are assigned only to conflict codes (they drive the N1 scope).
// axisPrefix: detail is exactly "inline" | "block". field: a constant that never depends on detail.
const CONFLICT_CODES = {
  "hug-fill-cycle": { axisPrefix: "size", families: ["F1"] },
  "scroll-axis-unbounded-fill": { axisPrefix: "overflow", families: ["F6", "F1"] },
  "scroll-axis-unbounded-fraction": { axisPrefix: "overflow", families: ["F6", "F1"] },
  "static-overflow-conflict": { field: null, families: ["F1", "F2", "F6"] },
  "uniform-grid-unbounded-equal-rows": { field: "primitive.value.rowSizing", families: ["F5"] },
  "responsive-overlap": { field: "@responsive.variants", families: ["F7"] },
}
// Codes whose detail is exactly "nodes.<nodeId>.<wrapperPath>" (validateEpistemicField).
const PATH_DETAIL_CODES = new Set(["critical-unknown", "invalid-explicit-field", "inference-evidence-missing"])
const WRAPPER_DETAIL_PATHS = ["primitive", "size.inline", "size.block", "gap", "padding", "overflow.inline", "overflow.block"]
// critical-unknown with a nodeId: detail is exactly "size" or "overflow" (the whole wrapper is missing).
const NODE_WRAPPER_DETAILS = new Set(["size", "overflow"])
// Codes whose detail is exactly an environment id.
const ENVIRONMENT_DETAIL_CODES = new Set(["responsive-gap", "responsive-environment-missing-inline"])
const METADATA_KEYS = new Set(["state", "evidence", "provenance", "ambiguityGroupId"])
const UNDERDETERMINED_CODES = new Set(["critical-unknown", "invalid-explicit-field", "inference-evidence-missing",
  "responsive-gap", "responsive-environment-missing-inline"])
const HARNESS_CONFIG_REASONS = new Set(["target-required-or-unsupported", "capability-input-missing",
  "incomplete-degradation-contract", "invalid-capability-evaluations"])

// Exact match of "nodes.<nodeId>.<wrapperPath>" against the candidate's own node ids: no pattern parsing.
function wrapperFromPathDetail(view, issue) {
  for (const node of candidateOf(view, issue.candidateId)?.nodes ?? []) {
    for (const wrapper of WRAPPER_DETAIL_PATHS) {
      if (issue.detail === "nodes." + node.nodeId + "." + wrapper) return { nodeId: node.nodeId, field: wrapper }
    }
  }
  return null
}

function issueLocus(issue, view) {
  const candidateId = issue.candidateId ?? null
  const conflict = CONFLICT_CODES[issue.code]
  if (conflict) {
    const field = conflict.axisPrefix ? (AXES.has(issue.detail) ? conflict.axisPrefix + "." + issue.detail : null) : conflict.field
    const candidateLevel = typeof field === "string" && field.startsWith("@")
    return { candidateId, nodeId: candidateLevel ? null : issue.nodeId ?? null, field, code: issue.code, families: [...conflict.families] }
  }
  if (PATH_DETAIL_CODES.has(issue.code) && issue.nodeId == null) {
    const hit = wrapperFromPathDetail(view, issue)
    if (hit) return { candidateId, nodeId: hit.nodeId, field: hit.field, code: issue.code, families: [] }
  }
  if (issue.code === "critical-unknown" && issue.nodeId && NODE_WRAPPER_DETAILS.has(issue.detail)) {
    return { candidateId, nodeId: issue.nodeId, field: issue.detail, code: issue.code, families: [] }
  }
  if (String(issue.code).startsWith("responsive-")) {
    const locus = { candidateId, nodeId: null, field: "@responsive.variants", code: issue.code, families: [] }
    if (ENVIRONMENT_DETAIL_CODES.has(issue.code) && (view?.environments ?? []).some((env) => env.id === issue.detail)) {
      locus.environmentId = issue.detail
    }
    return locus
  }
  return { candidateId, nodeId: issue.nodeId ?? null, field: null, code: issue.code, families: [] }
}

// A conflict locus is usable when it names a node (field may be null: node-level) or a candidate-level field.
function conflictLocatable(locus) {
  return locus.families.length > 0
    && (locus.nodeId !== null || (typeof locus.field === "string" && locus.field.startsWith("@")))
}

function primitiveKind(node) {
  return node?.primitive?.value?.kind ?? null
}

function exactlyOne(items) {
  return items.length === 1 ? items[0] : null
}

// Grounded infeasibility reasons -> structured locus resolved from the LayoutView declarations that the reason
// names (spec 3.1). More than one matching declaration is ambiguous and stays unlocatable: no guessing.
const GROUNDED_REASONS = {
  "explicit-no-overflow-constraint": (candidate) => {
    const covered = (candidate?.nodes ?? []).filter((node) => primitiveKind(node) === "Linear"
      && (node.children ?? []).length > 0
      && [...(candidate.constraints ?? []), ...(node.constraints ?? [])]
        .some((constraint) => constraint?.kind === "no-overflow" && (!constraint.nodeId || constraint.nodeId === node.nodeId)))
    const node = exactlyOne(covered)
    return node ? { nodeId: node.nodeId, field: null, families: ["F1", "F2", "F6"] } : null
  },
  "size-equality-constraint": (candidate) => {
    const constraint = exactlyOne((candidate?.constraints ?? []).filter((item) => item?.kind === "size-equals"))
    if (!constraint?.nodeId) return null
    // A missing axis is the frozen Oracle's own default (constraint.axis ?? "inline"); any other value that is
    // not exactly inline | block degrades to a node-level locus instead of building an unchecked field.
    const axis = constraint.axis === undefined ? "inline" : constraint.axis
    return { nodeId: constraint.nodeId, field: AXES.has(axis) ? "size." + axis : null, families: ["F1"] }
  },
  "uniform-grid-negative-column-track": (candidate) => {
    const node = exactlyOne((candidate?.nodes ?? []).filter((item) => primitiveKind(item) === "UniformGrid"))
    return node ? { nodeId: node.nodeId, field: "primitive.value.columns", families: ["F5"] } : null
  },
  "uniform-grid-equal-rows-unbounded": (candidate) => {
    const node = exactlyOne((candidate?.nodes ?? []).filter((item) => primitiveKind(item) === "UniformGrid"))
    return node ? { nodeId: node.nodeId, field: "primitive.value.rowSizing", families: ["F5"] } : null
  },
  "uniform-grid-equal-rows-negative-track": (candidate) => {
    const node = exactlyOne((candidate?.nodes ?? []).filter((item) => primitiveKind(item) === "UniformGrid"))
    return node ? { nodeId: node.nodeId, field: "primitive.value.rowSizing", families: ["F5"] } : null
  },
}

function groundedFailureLocus(view, item, candidateId) {
  const base = { environmentId: item.environmentId ?? null, candidateId, code: item.reason ?? item.status }
  const hit = GROUNDED_REASONS[item.reason]?.(candidateOf(view, candidateId)) ?? null
  if (hit) return { ...base, ...hit }
  return { ...base, nodeId: item.nodeId ?? null, field: null, families: [] }
}

function valueLeaves(value, prefix, out) {
  if (isRecord(value)) {
    const keys = Object.keys(value).filter((key) => !METADATA_KEYS.has(key))
    if (keys.length === 0) out.set(prefix, "{}")
    for (const key of keys) valueLeaves(value[key], prefix + "." + key, out)
    return
  }
  out.set(prefix, canonicalJson(value))
}

// Declared-value leaves of one candidate, keyed "<nodeId>/<fieldPath>" or "@<fieldPath>"; metadata excluded.
function candidateLeaves(candidate) {
  const out = new Map()
  for (const node of candidate?.nodes ?? []) {
    for (const [key, value] of Object.entries(node)) {
      if (key === "nodeId") continue
      const leaves = new Map()
      valueLeaves(value, key, leaves)
      for (const [path, leaf] of leaves) out.set(node.nodeId + "/" + path, leaf)
    }
  }
  for (const key of ["responsive", "constraints"]) {
    if (candidate && Object.hasOwn(candidate, key)) {
      const leaves = new Map()
      valueLeaves(candidate[key], "@" + key, leaves)
      for (const [path, leaf] of leaves) out.set(path, leaf)
    }
  }
  return out
}

function differingPaths(view, candidateIds) {
  const leaves = candidateIds.map((id) => candidateLeaves(candidateOf(view, id)))
  const paths = new Set(leaves.flatMap((map) => [...map.keys()]))
  return [...paths].filter((path) => new Set(leaves.map((map) => map.get(path) ?? "<absent>")).size > 1).sort()
}

function deriveStage(result) {
  const preflight = result.semantic?.preflight
  const grounded = result.semantic?.grounded
  if (!preflight) return "declaration"
  if (preflight.status !== "static-pass") return "preflight"
  if (!grounded || grounded.status !== "resolved") return "grounded"
  if (!result.declaration || result.declaration.declarationVerdict !== "pass") return "declaration"
  if (!result.artifact || result.artifact.status !== "pass") return "artifact"
  return "runtime"
}

function candidateOf(view, candidateId) {
  return view?.candidates?.find((candidate) => candidate.candidateId === candidateId) ?? null
}

// N1 of a static conflict at node P: P, its direct children and its parent; candidate level when P is null.
function neighborhood(view, locus) {
  const candidate = candidateOf(view, locus.candidateId)
  if (!candidate || locus.nodeId === null) return { candidateLevel: true, nodeIds: [] }
  const node = candidate.nodes?.find((item) => item.nodeId === locus.nodeId)
  if (!node) return { candidateLevel: false, nodeIds: [] }
  return { candidateLevel: false, nodeIds: [...new Set([node.nodeId, ...(node.children ?? []), ...(node.parentId ? [node.parentId] : [])])] }
}

function epistemicFor(map, view, loci, conflict) {
  const selected = new Map()
  for (const locus of loci) {
    if (!locus.candidateId) continue
    if (!locus.field && !(conflict && locus.nodeId)) continue
    const base = locus.nodeId === null ? locus.candidateId + "/" : locus.candidateId + "/" + locus.nodeId + "/"
    for (const [path, entry] of Object.entries(map)) {
      const parsed = phase2aParsePath(path)
      if (!parsed || parsed.candidateId !== locus.candidateId) continue
      const own = Boolean(locus.field) && (path === base + locus.field || path.startsWith(base + locus.field + ".")
        || path.startsWith(base + locus.field + "["))
      let inScope = false
      if (conflict) {
        const n1 = neighborhood(view, locus)
        const nodeOk = n1.candidateLevel ? parsed.nodeId === null : n1.nodeIds.includes(parsed.nodeId)
        inScope = nodeOk && locus.families.some((family) => phase2aWhitelistAllows(family, parsed.fieldPath))
      }
      if (own || inScope) selected.set(path, { path, status: entry.status, provenance: structuredClone(entry.provenance) })
    }
  }
  return [...selected.values()].sort((left, right) => left.path.localeCompare(right.path))
}

function runtimeLoci(runtime) {
  const groups = Array.isArray(runtime.byEnvironment) ? runtime.byEnvironment
    : isRecord(runtime.byEnvironment) ? Object.values(runtime.byEnvironment) : [runtime]
  const loci = []
  for (const group of groups) {
    const environmentId = group?.evidence?.environmentId ?? runtime.evidence?.environmentId ?? null
    for (const assertion of group?.assertions ?? []) {
      if (assertion.status !== "violated") continue
      loci.push({ environmentId, nodeId: assertion.nodeId ?? null, field: assertion.field ?? null,
        obligationKind: assertion.kind, family: phase2aFamilyOf(assertion.kind),
        residual: assertion.residual, tolerance: assertion.epsilonLu ?? null,
        observed: Number.isFinite(assertion.actualLu) ? assertion.actualLu : null })
    }
  }
  return loci
}

const TERMINAL = {
  none: { action: "none" },
  "explicit-conflict": { action: "human-adjudication" },
  "critical-unknown": { action: "clarification-request" },
  "missing-evidence": { action: "remeasure" },
  "evidence-unavailable": { action: "report-unavailable" },
  "capability-gap": { action: "report-capability-gap" },
  "harness-config": { action: "report-harness-config" },
  unlocatable: { action: "report-unlocatable" },
  "artifact-unlocatable": { action: "report-artifact-unlocatable" },
  "runtime-violated-unclassified": { action: "pending", pending: "integrity-probe" },
  "environment-integrity-violation": { action: "report-environment-integrity-violation" },
  "semantic-engine-divergence": { action: "human-review" },
  "inferred-runtime-defect": { action: "none" },
  // CP3 fix 3 (P1-C): written by the loop, never by the attributor, when the Oracle result is not bound to A.
  "artifact-binding-mismatch": { action: "report-artifact-binding-mismatch" },
}

// Closed sets of spec 3.2 / 3.3 / 7: every repairClass the Harness may report, and the patchable subset.
export const PHASE2A_PATCHABLE_CLASSES = Object.freeze(["inferred-conflict", "implementation-defect", "inferred-runtime-defect"])
export const PHASE2A_REPAIR_CLASSES = Object.freeze([...new Set([...Object.keys(TERMINAL), ...PHASE2A_PATCHABLE_CLASSES])].sort())

// Integrity probe binding (spec 3.3): only a report of this probe version over this exact result digest counts.
function integrityEvidence(result, integrity) {
  if (integrity === undefined || integrity === null) return null
  if (!isRecord(integrity) || integrity.version !== PHASE2A_INTEGRITY_PROBE_VERSION
    || integrity.resultDigest !== phase2aCanonicalDigest(result)
    || !["consistent", "violated", "unavailable"].includes(integrity.status)) return { status: "binding-mismatch" }
  return { status: integrity.status, reason: integrity.reason ?? null,
    violationCount: Array.isArray(integrity.violations) ? integrity.violations.length : 0,
    environmentIds: (Array.isArray(integrity.environments) ? integrity.environments : []).map((env) => env?.environmentId ?? null) }
}

// Runtime violated split (spec 3.3): probe violated -> environment-integrity-violation; probe consistent -> inferred
// N1 fields give inferred-runtime-defect, otherwise semantic-engine-divergence; anything else stays unclassified.
function runtimeVerdict(result, runtime, view, map, context) {
  const locus = runtimeLoci(runtime)
  const integrity = integrityEvidence(result, context.integrity)
  const evidence = { code: "runtime-violated", ...(integrity ? { integrity } : {}) }
  if (integrity?.status === "violated") return { repairClass: "environment-integrity-violation", locus, evidence }
  if (integrity?.status !== "consistent") return { repairClass: "runtime-violated-unclassified", locus, evidence }
  const candidateId = result.semantic?.grounded?.representativeCandidateId ?? null
  const scoped = locus.map((item) => ({ ...item, candidateId, families: item.family ? [item.family] : [] }))
  const epistemic = epistemicFor(map, view, scoped.filter((item) => item.candidateId && item.nodeId && item.families.length > 0), true)
  const inferred = epistemic.filter((entry) => entry.status === "inferred")
  if (inferred.length === 0) return { repairClass: "semantic-engine-divergence", locus: scoped, epistemic, evidence }
  return { repairClass: "inferred-runtime-defect", locus: scoped, epistemic, evidence,
    scope: inferred.map((entry) => ({ layer: "ir-inferred", path: entry.path })) }
}

// Artifact stage (spec 3.2, 3.4, 6.1): the Oracle verdict stands; the locator only adds loci. An empty difference
// never overrides artifact: violated. harnessDerivedViolationCount is the locator's count, not an Oracle count.
function artifactVerdict(result, view, context) {
  const code = result.artifact.issues?.[0] ?? "violated"
  const unlocatable = (locatorReason) => ({ repairClass: "artifact-unlocatable", locus: [],
    evidence: { code, locatorReason, harnessDerivedViolationCount: 0 } })
  if (context.lossBudget === undefined) return unlocatable("loss-budget-missing")
  if (typeof result.lowering?.source !== "string") return unlocatable("lowering-source-missing")
  const located = phase2aLocateArtifact({
    representative: result.semantic?.grounded?.representative ?? null,
    declaration: result.declaration ?? null,
    target: result.lowering.target,
    environment: view?.environments?.[0] ?? null,
    lossBudget: context.lossBudget,
    source: result.lowering.source,
  })
  if (located.diffs.length === 0) return unlocatable(located.reason ?? "empty-difference")
  const locus = located.diffs.map((item) => ({ nodeId: item.nodeId, field: item.field, property: item.property,
    traceRange: item.traceRange, actualDigest: item.actualDigest }))
  return { repairClass: "implementation-defect", locus,
    evidence: { code, harnessDerivedViolationCount: located.diffs.length },
    scope: locus.map((item) => ({ layer: "artifact", nodeId: item.nodeId, field: item.field, traceRange: item.traceRange })) }
}

function classify(result, stage, view, map, context) {
  const semantic = result.semantic ?? {}
  if (result.aggregate === "pass" || result.aggregate === "degraded-verified") {
    return { repairClass: "none", locus: [], evidence: { code: result.aggregate } }
  }
  const conflictVerdict = (conflictLoci, code) => {
    const epistemic = epistemicFor(map, view, conflictLoci, true)
    const inferred = epistemic.filter((entry) => entry.status === "inferred")
    return { repairClass: inferred.length > 0 ? "inferred-conflict" : "explicit-conflict", locus: conflictLoci,
      epistemic, evidence: { code },
      scope: inferred.map((entry) => ({ layer: "ir-inferred", path: entry.path })) }
  }
  if (stage === "preflight") {
    const issues = semantic.preflight.issues ?? []
    const locus = issues.map((issue) => issueLocus(issue, view))
    const status = semantic.preflight.status
    if (status === "unsatisfiable") {
      const conflictLoci = locus.filter((item) => CONFLICT_CODES[item.code])
      if (conflictLoci.length === 0 || !conflictLoci.every(conflictLocatable)) {
        return { repairClass: "unlocatable", locus, evidence: { code: issues[0]?.code ?? status } }
      }
      return conflictVerdict(conflictLoci, conflictLoci[0].code)
    }
    if (status === "underdetermined") {
      const unknownLoci = locus.filter((item) => UNDERDETERMINED_CODES.has(item.code))
      return { repairClass: "critical-unknown", locus: unknownLoci, evidence: { code: unknownLoci[0]?.code ?? status } }
    }
    return { repairClass: "harness-config", locus, evidence: { code: "invalid-input", detail: issues[0]?.code ?? status } }
  }
  if (stage === "grounded") {
    const grounded = semantic.grounded ?? {}
    if (grounded.status === "inconclusive") {
      const failing = (grounded.outcomes ?? []).flatMap((outcome) => (outcome.environments ?? [])
        .filter((item) => item.status !== "feasible")
        .map((item) => ({ environmentId: item.environmentId ?? null, candidateId: item.candidateId ?? outcome.candidateId,
          nodeId: item.nodeId ?? null, field: item.nodeId ? "measurement" : null, code: item.reason ?? item.status })))
      return { repairClass: "missing-evidence", locus: failing, evidence: { code: grounded.reason ?? "inconclusive" } }
    }
    if (grounded.status === "underdetermined") {
      // The competing feasible candidates and the declared values on which they differ (spec 3.1).
      const feasibleCandidateIds = [...(grounded.feasibleCandidateIds ?? [])].sort()
      return { repairClass: "critical-unknown", evidence: { code: "grounded-underdetermined" },
        locus: [{ candidateId: null, nodeId: null, field: null, code: "grounded-underdetermined",
          feasibleCandidateIds, differingPaths: differingPaths(view, feasibleCandidateIds) }] }
    }
    if (grounded.status === "unsatisfiable") {
      // Each infeasible (candidate, environment) is located from the declarations its reason names (spec 3.1).
      const loci = (grounded.outcomes ?? []).flatMap((outcome) => (outcome.environments ?? [])
        .filter((item) => item.status === "infeasible")
        .map((item) => groundedFailureLocus(view, item, item.candidateId ?? outcome.candidateId ?? null)))
      const code = loci[0]?.code ?? "unsatisfiable"
      if (loci.length === 0 || !loci.every(conflictLocatable)) return { repairClass: "unlocatable", locus: loci, evidence: { code } }
      return conflictVerdict(loci, code)
    }
    return { repairClass: "harness-config", locus: [], evidence: { code: "invalid-input", detail: grounded.status ?? "grounded-missing" } }
  }
  if (stage === "declaration") {
    const reason = result.declaration?.reason ?? null
    return { repairClass: HARNESS_CONFIG_REASONS.has(reason) || !result.declaration ? "harness-config" : "capability-gap",
      locus: [], evidence: { code: reason ?? result.declaration?.status ?? "declaration-missing" } }
  }
  if (stage === "artifact") {
    if (result.artifact?.status === "violated") return artifactVerdict(result, view, context)
    return { repairClass: "evidence-unavailable", locus: [], evidence: { code: result.artifact?.reason ?? "artifact-unavailable" } }
  }
  const runtime = result.runtime ?? {}
  if (runtime.status === "violated") return runtimeVerdict(result, runtime, view, map, context)
  return { repairClass: "evidence-unavailable", locus: [], evidence: { code: runtime.reason ?? runtime.status ?? "runtime-missing" } }
}

export function phase2aAttribute(result, context = {}) {
  const view = context.view ?? null
  const map = context.map ?? phase2aInitEpistemicMap(view)
  // Fail closed on any hand-built map (CP1 re-review P2): every entry, wrapper or not, must carry a legal status.
  for (const [path, entry] of Object.entries(map ?? {})) {
    if (!LEGAL_STATUSES.has(entry?.status)) {
      throw new TypeError("illegal epistemic status in map at " + path + ": " + JSON.stringify(entry?.status ?? null))
    }
  }
  const stage = deriveStage(result)
  const verdict = classify(result, stage, view, map, context)
  const epistemic = verdict.epistemic ?? epistemicFor(map, view, verdict.locus.filter((item) => item.candidateId), false)
  const scope = verdict.scope ?? []
  const patchable = ["inferred-conflict", "implementation-defect", "inferred-runtime-defect"].includes(verdict.repairClass)
    && scope.length > 0
  const terminalSpec = TERMINAL[verdict.repairClass]
  const record = {
    oracleRun: {
      inputDigest: phase2aCanonicalDigest(view),
      oracleSourceDigest: context.oracleSourceDigest ?? null,
      resultDigest: phase2aCanonicalDigest(result),
    },
    stage,
    aggregate: result.aggregate,
    locus: verdict.locus,
    evidence: verdict.evidence,
    epistemic,
    repairClass: verdict.repairClass,
    patchable,
    pending: terminalSpec?.pending ?? null,
    allowedPatchScope: patchable ? scope : [],
    terminal: patchable ? null : { action: terminalSpec?.action ?? "report", payload: { locus: verdict.locus } },
    knownFamilies: PHASE2A_FAMILIES.map((family) => family.id),
  }
  record.recordId = "attr-" + phase2aCanonicalDigest({ stage, repairClass: record.repairClass, locus: record.locus }).slice(7, 23)
  return [record]
}
