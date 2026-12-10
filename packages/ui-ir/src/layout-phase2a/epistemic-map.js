// Phase 2A sidecar epistemic map M and projection pi(X, M) (spec section 1).
// Path syntax: "<candidateId>/<nodeId>/<fieldPath>" or "<candidateId>/@<fieldPath>" for candidate-level fields.
// The map lives beside the Phase 1 LayoutView; Phase 1 only ever sees the projected three-state wrappers.

const STATUS_RANK = Object.freeze({ unknown: 0, inferred: 1, explicit: 2 })
const WRAPPER_PATHS = Object.freeze([
  ["primitive"], ["size", "inline"], ["size", "block"], ["gap"], ["padding"],
  ["overflow", "inline"], ["overflow", "block"], ["content"],
])
const WRAPPER_ROOTS = new Set(["primitive", "size", "gap", "padding", "overflow", "content"])
const STRUCTURAL_NODE_KEYS = new Set(["nodeId", "parentId", "children", "constraints"])
const PROJECTION_FALLBACK_EVIDENCE = "phase2a:sidecar-inferred"
// Sources that describe the original input. An inferred entry from one of these must carry its own evidence;
// the projection fallback never covers it (spec 1.3, CP1-R3).
const ORIGINAL_SOURCES = new Set(["phase1-state", "inherited", "default-explicit"])
// Source names an overlay may never claim: the original-input sources and the repair source (CP1 re-review P2).
const RESERVED_OVERLAY_SOURCES = new Set([...ORIGINAL_SOURCES, "repair"])

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function getIn(object, keys) {
  let current = object
  for (const key of keys) {
    if (!isRecord(current) || !Object.hasOwn(current, key)) return undefined
    current = current[key]
  }
  return current
}

function leafPaths(value, prefix) {
  if (!isRecord(value) || Object.keys(value).length === 0) return [prefix]
  return Object.entries(value).flatMap(([key, child]) => leafPaths(child, prefix + "." + key))
}

export function phase2aParsePath(path) {
  if (typeof path !== "string") return null
  const first = path.indexOf("/")
  if (first <= 0) return null
  const candidateId = path.slice(0, first)
  const rest = path.slice(first + 1)
  if (rest.startsWith("@")) return rest.length > 1 ? { candidateId, nodeId: null, fieldPath: rest } : null
  const second = rest.indexOf("/")
  if (second <= 0 || second === rest.length - 1) return null
  return { candidateId, nodeId: rest.slice(0, second), fieldPath: rest.slice(second + 1) }
}

function wrapperProvenance(source, wrapper, field) {
  const provenance = { source, wrapper }
  if (Array.isArray(field.evidence) && field.evidence.length > 0) provenance.evidence = [...field.evidence]
  return provenance
}

function assertLegalState(field, where) {
  if (!Object.hasOwn(STATUS_RANK, field.state)) {
    throw new TypeError("illegal epistemic state at " + where + ": " + JSON.stringify(field.state ?? null))
  }
}

// Strictest-default initialization (spec 1.2).
export function phase2aInitEpistemicMap(view) {
  const map = {}
  for (const candidate of view?.candidates ?? []) {
    for (const node of candidate.nodes ?? []) {
      const base = candidate.candidateId + "/" + node.nodeId + "/"
      for (const keys of WRAPPER_PATHS) {
        const field = getIn(node, keys)
        if (!isRecord(field)) continue
        const wrapper = keys.join(".")
        // Fail closed (CP1-R3): an illegal or missing state is never rewritten to unknown.
        assertLegalState(field, base + wrapper)
        const status = field.state
        if (!Object.hasOwn(field, "value") || !isRecord(field.value)) {
          map[base + wrapper] = { status, provenance: wrapperProvenance("phase1-state", wrapper, field) }
          continue
        }
        for (const leaf of leafPaths(field.value, wrapper + ".value")) {
          map[base + leaf] = { status, provenance: wrapperProvenance("inherited", wrapper, field) }
        }
      }
      for (const [key, value] of Object.entries(node)) {
        if (STRUCTURAL_NODE_KEYS.has(key) || WRAPPER_ROOTS.has(key)) continue
        for (const leaf of leafPaths(value, key)) map[base + leaf] = { status: "explicit", provenance: { source: "default-explicit" } }
      }
    }
    for (const variant of candidate.responsive?.variants ?? []) {
      for (const [key, value] of Object.entries(variant)) {
        if (key === "id") continue
        for (const leaf of leafPaths(value, "@responsive.variants[" + variant.id + "]." + key)) {
          map[candidate.candidateId + "/" + leaf] = { status: "explicit", provenance: { source: "default-explicit" } }
        }
      }
    }
  }
  return deepFreeze(map)
}

// Sidecar overlay (spec 1.2 rule 3): only weakening to inferred/unknown, never to explicit, always with evidence.
export function phase2aApplyOverlay(map, entries) {
  const issues = []
  const next = { ...map }
  for (const [index, entry] of (entries ?? []).entries()) {
    const fail = (code) => issues.push({ code, index, path: entry?.path ?? null })
    const current = map[entry?.path]
    const provenance = entry?.provenance
    if (!Object.hasOwn(STATUS_RANK, entry?.status)) fail("overlay-invalid-status")
    else if (!current) fail("overlay-unknown-path")
    else if (entry.status === "explicit") fail("overlay-upgrade-to-explicit")
    else if (STATUS_RANK[entry.status] > STATUS_RANK[current.status]) fail("overlay-upgrade")
    else if (!isRecord(provenance) || typeof provenance.source !== "string" || !provenance.source) fail("overlay-provenance-missing")
    else if (!Array.isArray(provenance.evidence) || provenance.evidence.length === 0
      || provenance.evidence.some((item) => typeof item !== "string" || !item)) fail("overlay-evidence-missing")
    else if (RESERVED_OVERLAY_SOURCES.has(provenance.source)) fail("overlay-source-reserved")
    else if (entry.status === "unknown" && current.provenance?.source === "default-explicit") fail("overlay-bare-unknown-unprojectable")
    else next[entry.path] = { status: entry.status, provenance: structuredClone(provenance) }
  }
  if (issues.length > 0) return { ok: false, map, issues }
  return { ok: true, map: deepFreeze(next), issues }
}

function subEntries(map, base, wrapper) {
  const prefix = base + wrapper
  return Object.entries(map).filter(([path]) => path === prefix || path.startsWith(prefix + "."))
    .map(([, entry]) => entry)
}

// pi(X, M) (spec 1.3): each wrapper takes the weakest state of its sub-paths. Repair provenance stays in M.
export function phase2aProject(view, map) {
  for (const [path, entry] of Object.entries(map)) {
    if (!Object.hasOwn(STATUS_RANK, entry?.status)) {
      throw new TypeError("illegal epistemic status in map at " + path + ": " + JSON.stringify(entry?.status ?? null))
    }
  }
  const projected = structuredClone(view)
  for (const candidate of projected.candidates ?? []) {
    for (const node of candidate.nodes ?? []) {
      const base = candidate.candidateId + "/" + node.nodeId + "/"
      for (const keys of WRAPPER_PATHS) {
        const field = getIn(node, keys)
        if (!isRecord(field)) continue
        assertLegalState(field, base + keys.join("."))
        const entries = subEntries(map, base, keys.join("."))
        if (entries.length === 0) continue
        const state = entries.reduce((weakest, entry) =>
          STATUS_RANK[entry.status] < STATUS_RANK[weakest] ? entry.status : weakest, "explicit")
        if (state === field.state) continue
        field.state = state
        if (state === "inferred") {
          const inferred = entries.filter((entry) => entry.status === "inferred")
          const evidence = [...new Set(inferred
            .filter((entry) => entry.provenance?.source !== "repair")
            .flatMap((entry) => entry.provenance?.evidence ?? []))]
          // Fallback evidence only for fields weakened by a sidecar overlay or a repair (spec 1.3). An inferred
          // entry that claims an original source without evidence stays evidence-less, so Phase 1 still reports it.
          const uncoveredOriginal = inferred.some((entry) => ORIGINAL_SOURCES.has(entry.provenance?.source)
            && !(Array.isArray(entry.provenance?.evidence) && entry.provenance.evidence.length > 0))
          if (evidence.length > 0 && !uncoveredOriginal) field.evidence = evidence
          else if (uncoveredOriginal) delete field.evidence
          else field.evidence = [PROJECTION_FALLBACK_EVIDENCE]
        } else {
          delete field.evidence
        }
      }
    }
  }
  return projected
}
