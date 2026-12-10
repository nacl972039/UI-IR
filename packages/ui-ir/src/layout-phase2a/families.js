// Phase 2A sidecar: obligation families, per-kind dependencies, whitelists and the structure lock.
// Internal research module. It reads Phase 1 obligation objects and LayoutView candidates; it never mutates them.

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

// Spec section 2. Whitelist entries are field-path prefixes relative to a node ("size" covers "size.inline.value.valueLu");
// "[*]" matches one keyed array element. Candidate-level paths start with "@".
export const PHASE2A_FAMILIES = deepFreeze([
  { id: "F1", name: "size", kinds: ["size-policy", "size-bounds", "aspect-ratio"],
    n1: "node, parent, allocation siblings", artifactLayer: "node size and flex declarations, sibling flex weights",
    inferredWhitelist: ["size.inline", "size.block", "padding"] },
  { id: "F2", name: "sequence", kinds: ["ordered", "gap", "alignment"],
    n1: "container, direct children", artifactLayer: "container gap and alignment declarations",
    inferredWhitelist: ["gap", "padding", "primitive.value.alignment"] },
  { id: "F3", name: "layering", kinds: ["layer-order", "anchor"],
    n1: "layered node, anchor target, Overlay parent", artifactLayer: "layer order and anchor offset declarations",
    inferredWhitelist: ["anchor.insets", "anchor.edge"] },
  // Spec amendment A1 (CP1): F4 also admits anchor.insets.* as the Overlay position of the two nodes, so that
  // I2 can repair an overlap obligation through inferred insets. anchor.edge and anchor.targetId stay out.
  { id: "F4", name: "overlap", kinds: ["overlap"],
    n1: "node pair and their parent", artifactLayer: "size and position of both nodes, parent gap",
    inferredWhitelist: ["size.inline", "size.block", "padding", "gap", "anchor.insets"] },
  { id: "F5", name: "grid", kinds: ["track-equality", "cell-assignment", "grid-row-sizing"],
    n1: "Grid container and all cells", artifactLayer: "track and row sizing declarations",
    inferredWhitelist: ["primitive.value.columns", "primitive.value.rowSizing", "gap"] },
  { id: "F6", name: "overflow", kinds: ["overflow", "containment", "scroll-viewport", "content-extent"],
    n1: "node, nearest clipping or scrolling ancestor", artifactLayer: "two-axis overflow declarations, ancestor size",
    inferredWhitelist: ["overflow.inline", "overflow.block", "size.inline", "size.block", "padding"] },
  { id: "F7", name: "responsive", kinds: ["responsive-selection"],
    n1: "candidate variant table", artifactLayer: "breakpoint declarations",
    inferredWhitelist: ["@responsive.variants[*].minInlineLu", "@responsive.variants[*].maxInlineLu"] },
])

export const PHASE2A_FAMILY_BY_KIND = deepFreeze(Object.fromEntries(
  PHASE2A_FAMILIES.flatMap((family) => family.kinds.map((kind) => [kind, family.id]))))

// Not writable on any layer.
export const PHASE2A_STRUCTURE_LOCKED = deepFreeze([
  "primitive.value.kind", "children", "layerOrder", "primitive.value.layerOrder",
  "nodeId", "parentId", "candidateId", "constraints", "content",
])

// Selector keys are plain identifiers: no ".", "/", brackets or whitespace (CP1-R1).
const SELECTOR_KEY = "[A-Za-z0-9_-]+"
// Wrapper metadata is never a patch target, whatever the family (CP1-R1).
const METADATA_SEGMENTS = new Set(["state", "evidence", "provenance", "ambiguityGroupId"])

function prefixMatches(entry, path) {
  if (entry.includes("[*]")) {
    const pattern = entry.split("[*]").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\[" + SELECTOR_KEY + "\\]")
    return new RegExp("^" + pattern + "(\\..+)?$").test(path)
  }
  return path === entry || path.startsWith(entry + ".")
}

export function phase2aFamilyOf(kind) {
  return Object.hasOwn(PHASE2A_FAMILY_BY_KIND, kind) ? PHASE2A_FAMILY_BY_KIND[kind] : null
}

export function phase2aIsStructureLocked(fieldPath) {
  const path = String(fieldPath).replace(/^@/, "")
  // A keyed selector ("children[a]", "constraints[ov].value") is still inside the locked field.
  return PHASE2A_STRUCTURE_LOCKED.some((locked) => prefixMatches(locked, path) || path.startsWith(locked + "["))
}

export function phase2aWhitelistAllows(familyId, fieldPath) {
  const family = PHASE2A_FAMILIES.find((item) => item.id === familyId)
  if (!family || phase2aIsStructureLocked(fieldPath)) return false
  const segments = splitPath(fieldPath)
  if (segments === null || segments.some(({ key }) => METADATA_SEGMENTS.has(key))) return false
  return family.inferredWhitelist.some((entry) => prefixMatches(entry, fieldPath))
}

function splitPath(fieldPath) {
  const segments = []
  for (const part of String(fieldPath).replace(/^@/, "").split(".")) {
    const match = new RegExp("^([^[\\]\\s/]+)(?:\\[(" + SELECTOR_KEY + ")\\])?$").exec(part)
    if (!match) return null
    segments.push({ key: match[1], select: match[2] ?? null })
  }
  return segments
}

// Resolves "<fieldPath>" on a node, or "@<fieldPath>" on the candidate (nodeId null). Read-only.
export function phase2aResolveField(candidate, nodeId, fieldPath) {
  const missing = { exists: false, value: undefined }
  const candidateLevel = String(fieldPath).startsWith("@")
  let current = candidateLevel ? candidate : candidate?.nodes?.find((node) => node.nodeId === nodeId)
  const segments = splitPath(fieldPath)
  if (current === undefined || segments === null) return missing
  for (const { key, select } of segments) {
    if (current === null || typeof current !== "object" || !Object.hasOwn(current, key)) return missing
    current = current[key]
    if (select !== null) {
      if (!Array.isArray(current)) return missing
      current = current.find((item) => item?.id === select)
      if (current === undefined) return missing
    }
  }
  return { exists: true, value: current }
}

function nodeById(candidate, nodeId) {
  return candidate?.nodes?.find((node) => node.nodeId === nodeId) ?? null
}

function axesOf(obligation) {
  return obligation.axis === "inline" || obligation.axis === "block" ? [obligation.axis] : ["inline", "block"]
}

function optional(candidate, nodeId, fieldPath) {
  return phase2aResolveField(candidate, nodeId, fieldPath).exists ? [nodeId + "/" + fieldPath] : []
}

function pairNodes(obligation) {
  if (Array.isArray(obligation.childIds)) return obligation.childIds
  if (Array.isArray(obligation.value?.nodeIds)) return obligation.value.nodeIds
  return []
}

// deps(o): the LayoutView fields an obligation reads, as "<nodeId>/<fieldPath>" or "@<fieldPath>" (spec section 2).
const DEPS_BY_KIND = {
  "size-policy": (o) => axesOf(o).map((axis) => o.nodeId + "/size." + axis),
  "size-bounds": (o) => axesOf(o).map((axis) => o.nodeId + "/size." + axis),
  "aspect-ratio": (o) => ["inline", "block"].map((axis) => o.nodeId + "/size." + axis),
  // Ordering reads only the child order (CP1-R2); spacing belongs to the gap obligation.
  ordered: (o) => [o.nodeId + "/children"],
  gap: (o) => [o.nodeId + "/gap"],
  alignment: (o, c) => [o.nodeId + "/primitive.value.alignment", ...optional(c, o.nodeId, "primitive.value.axis")],
  "layer-order": (o) => [o.nodeId + "/primitive.value.layerOrder"],
  anchor: (o) => ["edge", "insets.block", "insets.inline", "targetId"].map((field) => o.nodeId + "/anchor." + field),
  overlap: (o, c) => {
    const parentId = o.childIds ? o.nodeId : nodeById(c, pairNodes(o)[0])?.parentId
    return [
      ...pairNodes(o).flatMap((id) => [
        id + "/size.inline", id + "/size.block",
        ...optional(c, id, "anchor.edge"),
        ...optional(c, id, "anchor.insets.inline"), ...optional(c, id, "anchor.insets.block"),
      ]),
      ...(parentId ? optional(c, parentId, "gap") : []),
    ]
  },
  "track-equality": (o, c) => [o.nodeId + "/primitive.value.columns", ...optional(c, o.nodeId, "gap")],
  "cell-assignment": (o) => [o.nodeId + "/children", o.nodeId + "/primitive.value.columns"],
  "grid-row-sizing": (o) => [o.nodeId + "/primitive.value.rowSizing"],
  overflow: (o) => axesOf(o).flatMap((axis) => [o.nodeId + "/overflow." + axis, o.nodeId + "/size." + axis]),
  containment: (o) => axesOf(o).flatMap((axis) => [o.nodeId + "/overflow." + axis, o.nodeId + "/size." + axis]),
  "scroll-viewport": (o) => axesOf(o).flatMap((axis) => [o.nodeId + "/overflow." + axis, o.nodeId + "/size." + axis]),
  "content-extent": (o) => axesOf(o).flatMap((axis) => [o.nodeId + "/overflow." + axis, o.nodeId + "/size." + axis]),
  "responsive-selection": (o, c) => (c?.responsive?.variants ?? []).flatMap((variant) =>
    ["minInlineLu", "maxInlineLu"].filter((key) => Object.hasOwn(variant, key))
      .map((key) => "@responsive.variants[" + variant.id + "]." + key)),
}

export function phase2aObligationDeps(obligation, candidate) {
  const derive = DEPS_BY_KIND[obligation?.kind]
  if (!derive) throw new TypeError("unmapped obligation kind: " + obligation?.kind)
  return [...new Set(derive(obligation, candidate))].sort()
}
