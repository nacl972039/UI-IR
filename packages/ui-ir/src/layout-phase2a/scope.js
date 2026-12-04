// Phase 2A allowedPatchScope (spec section 4). The Harness computes it from patchable AttributionRecords; a Proposer
// never declares it. Two layers: artifact trace ranges and ir-inferred sidecar paths. Read-only.
import { phase2aWhitelistAllows } from "./families.js"
import { phase2aParsePath } from "./epistemic-map.js"

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

// F4 role filter (spec amendment A1): the overlapping pair may write its own F1 fields and anchor.insets (its Overlay
// position); the pair's parent may write only its gap. The parent's own anchor.insets positions the parent, not the pair.
const F4_PAIR_FIELDS = ["size.inline", "size.block", "padding", "anchor.insets"]
const F4_PARENT_FIELDS = ["gap"]

const under = (entry, fieldPath) => fieldPath === entry || fieldPath.startsWith(entry + ".")

function nodeOf(candidate, nodeId) {
  return candidate?.nodes?.find((node) => node.nodeId === nodeId) ?? null
}

// Pair of an overlap locus: static loci carry childIds; runtime loci carry field "overlap.<a>\u0000<b>".
function overlapPair(locus) {
  if (Array.isArray(locus.childIds) && locus.childIds.length === 2) return [...locus.childIds]
  const match = /^overlap\.([^\u0000]+)\u0000([^\u0000]+)$/.exec(typeof locus.field === "string" ? locus.field : "")
  return match ? [match[1], match[2]] : null
}

// Role predicates (nodeId, fieldPath) -> boolean for one locus, one per family. The family whitelist is applied on top.
function rolesOf(candidate, locus) {
  const roles = []
  const nodeLevel = typeof locus.nodeId === "string"
  const node = nodeLevel ? nodeOf(candidate, locus.nodeId) : null
  // N1 of a node-level locus: the node, its direct children and its parent (same neighborhood as the attributor).
  const n1 = node ? new Set([node.nodeId, ...(node.children ?? []), ...(node.parentId ? [node.parentId] : [])]) : new Set()
  for (const family of locus.families ?? []) {
    if (family === "F4") {
      const pair = overlapPair(locus)
      if (pair) {
        const parentId = nodeOf(candidate, pair[0])?.parentId ?? null
        roles.push([family, (nodeId, fieldPath) => (pair.includes(nodeId) && F4_PAIR_FIELDS.some((entry) => under(entry, fieldPath)))
          || (nodeId !== null && nodeId === parentId && F4_PARENT_FIELDS.some((entry) => under(entry, fieldPath)))])
      } else if (node) {
        roles.push([family, (nodeId, fieldPath) => nodeId === node.nodeId && F4_PARENT_FIELDS.some((entry) => under(entry, fieldPath))])
      }
      continue
    }
    if (!nodeLevel) roles.push([family, (nodeId) => nodeId === null])
    else if (node) roles.push([family, (nodeId) => nodeId !== null && n1.has(nodeId)])
  }
  return roles
}

export function phase2aComputeScope({ records = [], view = null, map = {} } = {}) {
  const artifact = new Map()
  const irInferred = new Set()
  const nodes = new Set()
  const recordIds = new Set()
  for (const record of records) {
    if (record?.patchable !== true) continue
    recordIds.add(record.recordId)
    if (record.repairClass === "implementation-defect") {
      for (const locus of record.locus ?? []) {
        const range = locus?.traceRange
        if (!isRecord(range) || !Number.isInteger(range.start) || !Number.isInteger(range.end) || typeof locus.nodeId !== "string") continue
        artifact.set(range.start + ":" + range.end, { nodeId: locus.nodeId, field: locus.field ?? null,
          property: typeof locus.property === "string" ? locus.property : null, traceRange: { start: range.start, end: range.end } })
        nodes.add(locus.nodeId)
      }
      continue
    }
    if (record.repairClass !== "inferred-conflict" && record.repairClass !== "inferred-runtime-defect") continue
    for (const locus of record.locus ?? []) {
      if (typeof locus?.candidateId !== "string") continue
      const candidate = view?.candidates?.find((item) => item.candidateId === locus.candidateId)
      if (!candidate) continue
      const roles = rolesOf(candidate, locus)
      for (const [path, entry] of Object.entries(map ?? {})) {
        if (entry?.status !== "inferred") continue
        const parsed = phase2aParsePath(path)
        if (!parsed || parsed.candidateId !== locus.candidateId) continue
        const admitted = roles.some(([family, role]) => role(parsed.nodeId, parsed.fieldPath)
          && phase2aWhitelistAllows(family, parsed.fieldPath))
        if (!admitted) continue
        irInferred.add(path)
        nodes.add(parsed.nodeId ?? "@")
      }
    }
  }
  return deepFreeze({
    artifact: [...artifact.values()].sort((left, right) => left.traceRange.start - right.traceRange.start),
    irInferred: [...irInferred].sort(),
    nodes: [...nodes].sort(),
    recordIds: [...recordIds].sort(),
  })
}
