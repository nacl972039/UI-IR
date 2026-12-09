// CP1 only: immutable viewport-frame sidecar, instantiated before each certified baseline.
// This is not a responsive HTML lowering and introduces no patchable frame policy.
import { createHash } from "node:crypto"

const certifiedPlans = new WeakSet()
const certifiedFrames = new WeakSet()
const fail = reason => { throw new TypeError("viewport-plan:" + reason) }
const record = v => v !== null && typeof v === "object" && !Array.isArray(v)
const positive = v => Number.isSafeInteger(v) && v > 0
const id = v => typeof v === "string" && /^[a-zA-Z0-9_-]+$/.test(v)

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]"
  if (record(value)) return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}"
  return JSON.stringify(typeof value === "string" ? value.replace(/\r\n/g, "\n") : value)
}

const digest = value => "sha256:" + createHash("sha256").update(canonical(value)).digest("hex")

// CP2 evidence binding: identity of certified plans/frames and the same key-sorted canonical SHA-256 digest.
export const viewportCanonicalDigest = value => digest(value === undefined ? null : value)
export const isCertifiedViewportPlan = plan => certifiedPlans.has(plan)
export const isCertifiedViewportFrame = frame => certifiedFrames.has(frame)

function plain(value, seen = new Set()) {
  if (value === null || ["string", "boolean"].includes(typeof value)) return
  if (typeof value === "number" && Number.isFinite(value)) return
  if (typeof value !== "object" || seen.has(value)) fail("non-json-data")
  seen.add(value)
  const array = Array.isArray(value)
  if (!array && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) fail("nonplain-record")
  const keys = Reflect.ownKeys(value).filter(k => !(array && k === "length"))
  if (array && (keys.length !== value.length || keys.some((k, i) => k !== String(i)))) fail("non-dense-array")
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(value, key)
    if (typeof key !== "string" || !d.enumerable || !Object.hasOwn(d, "value")) fail("non-data-property")
    plain(d.value, seen)
  }
  seen.delete(value)
}

function exact(value, keys, label) {
  if (!record(value) || Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k))) fail(label)
}

function freeze(value) {
  if (value !== null && typeof value === "object") {
    for (const v of Object.values(value)) freeze(v)
    Object.freeze(value)
  }
  return value
}

export function createViewportPlan(input) {
  plain(input)
  exact(input, ["version", "order", "environments", "toleranceProfile", "frame"], "shape")
  if (input.version !== "ViewportPlanV1") fail("version")
  const { order, environments, frame, toleranceProfile } = input
  if (!Array.isArray(order) || !order.length || order.some(v => !id(v)) || new Set(order).size !== order.length) fail("order")
  if (!Array.isArray(environments) || environments.length !== order.length) fail("environment-bijection")
  const ids = new Set()
  for (const e of environments) {
    if (!record(e) || !id(e.id) || ids.has(e.id) || !order.includes(e.id)) fail("environment-bijection")
    ids.add(e.id)
    if (e.target !== "web" || e.targetUnit !== "css-px" || e.pixelsPerLu !== 1 || e.dpr !== 1
      || typeof e.adapterVersion !== "string" || !e.adapterVersion
      || !record(e.typographyProfile) || typeof e.typographyProfile.locale !== "string" || !e.typographyProfile.locale) fail("unsupported-environment")
    exact(e.viewportLu, ["inline", "block"], "viewport")
    if (!positive(e.viewportLu.inline) || !positive(e.viewportLu.block)) fail("viewport-dimensions")
  }
  exact(toleranceProfile, ["id", "maxToleranceLuByRelation"], "tolerance-profile")
  const caps = toleranceProfile.maxToleranceLuByRelation
  if (typeof toleranceProfile.id !== "string" || !toleranceProfile.id || !record(caps) || !Object.keys(caps).length
    || Object.values(caps).some(v => typeof v !== "number" || !Number.isFinite(v) || v < 0)) fail("tolerance-values")
  exact(frame, ["kind", "candidateId", "nodeId", "insetInlineStartLu", "insetInlineEndLu"], "frame-shape")
  if (frame.kind !== "viewport-frame" || !id(frame.candidateId) || !id(frame.nodeId)
    || [frame.insetInlineStartLu, frame.insetInlineEndLu].some(v => !Number.isSafeInteger(v) || v < 0)) fail("frame-policy")
  if (environments.some(e => e.viewportLu.inline - frame.insetInlineStartLu - frame.insetInlineEndLu <= 0)) fail("nonpositive-frame")
  const snapshot = structuredClone(input)
  snapshot.environments = snapshot.order.map(key => snapshot.environments.find(e => e.id === key))
  const plan = freeze({ ...snapshot, toleranceDigest: digest(snapshot.toleranceProfile), digest: digest(snapshot) })
  certifiedPlans.add(plan)
  return plan
}

export function instantiateViewportFrame({ plan, view, environmentId }) {
  if (!certifiedPlans.has(plan)) fail("uncertified-plan")
  const environment = plan.environments.find(e => e.id === environmentId)
  if (!environment) fail("unknown-environment")
  plain(view)
  if (!Array.isArray(view.candidates) || view.candidates.length !== 1) fail("single-candidate-required")
  const local = structuredClone(view), { frame } = plan
  const candidate = local.candidates[0]
  const root = candidate.nodes?.find(n => n.nodeId === frame.nodeId)
  if (candidate.candidateId !== frame.candidateId || !root || root.parentId != null) fail("frame-root")
  // Only a deliberately absent/unknown inline slot opts into this sidecar. Never replace inferred/authored widths.
  if (root.size?.inline !== undefined) {
    if (root.size.inline.state !== "unknown" || Object.keys(root.size.inline).length !== 1) fail("authored-inline")
  }
  if (!record(root.size)) fail("missing-size")
  const rootInlineLu = environment.viewportLu.inline - frame.insetInlineStartLu - frame.insetInlineEndLu
  root.size.inline = { state: "explicit", value: { kind: "fixed", valueLu: rootInlineLu } }
  local.environments = [structuredClone(environment)]
  const instance = freeze({ layoutView: local, visual: null, binding: {
    kind: "viewport-frame", planDigest: plan.digest, sourceViewDigest: digest(view), environmentId,
    path: frame.candidateId + "/" + frame.nodeId + "/size.inline.value.valueLu", rootInlineLu, patchable: false,
  } })
  certifiedFrames.add(instance)
  return instance
}

// Future read-only observation hook: geometry verdicts and Phi never depend on its result.
// afterViewportGeometry({ environmentId, geometry }) -> Promise<null | VisualObservationSlot>
export async function afterViewportGeometry({ environmentId, geometry }) {
  void environmentId
  void geometry
  return null
}
