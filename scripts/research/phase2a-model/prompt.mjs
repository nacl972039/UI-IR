import { phase2aCanonicalDigest as digest } from "../../../packages/ui-ir/src/layout-phase2a/attribution.js"

const copy = value => JSON.parse(JSON.stringify(value))
const hidden = new Set(["repairClass", "stage", "aggregate", "locus", "evidence", "epistemic", "terminal"])
function blind(value) {
  if (Array.isArray(value)) return value.map(blind)
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !hidden.has(key)).map(([key, child]) => [key, blind(child)]))
  return value
}
function freeze(value) {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value) }
  return value
}

export function evidenceBinding(context) {
  return { resultDigest: context.records[0]?.resultDigest ?? "", recordIds: context.records.map(r => r.recordId) }
}

export function buildModelPrompt(context, { mode, proposer }) {
  if (!["full", "no-attribution"].includes(mode)) throw new TypeError("invalid ablation mode")
  // Read the Harness proxy, never require it to be a frozen object or access external state.
  const safe = copy({ round: context.round, budgetRemaining: context.budgetRemaining, scope: context.scope,
    stateSlice: context.stateSlice, artifactSlice: context.artifactSlice, history: context.history })
  const binding = evidenceBinding(context)
  const opaque = /^attr-[0-9a-f]{16}$/
  const ids = new Map(binding.recordIds.map((id, index) => [id, opaque.test(id) ? id : "record-" + (index + 1)]))
  if (mode === "no-attribution") {
    safe.scope.recordIds = safe.scope.recordIds.map(id => ids.get(id) ?? "record")
    safe.history = { rejected: safe.history.rejected.map(row => ({ fp: row.fp })),
      accepted: safe.history.accepted.map(row => ({ fp: row.fp })) }
  } else safe.records = copy(context.records)
  const view = mode === "full" ? safe : blind(safe)
  const slots = []
  for (const [field, current] of Object.entries(view.stateSlice.inferred)) slots.push({ slotId: "slot-" + (slots.length + 1),
    layer: "ir-inferred", path: field, current, traceRange: null, beforeDigest: digest(current) })
  for (const entry of view.artifactSlice) slots.push({ slotId: "slot-" + (slots.length + 1), layer: "artifact",
    current: entry.text, traceRange: entry.traceRange, beforeDigest: digest(entry.text) })
  return freeze({ protocol: "layout-patch-proposer-v1", mode, proposer: copy(proposer),
    basedOn: { resultDigest: binding.resultDigest, recordIds: binding.recordIds.map(id => mode === "full" ? id : ids.get(id)) },
    context: view, slots,
    decisionContract: "Return a JSON array of PatchProposal objects: patchId, proposer, basedOn, layer, ops, rationale. "
      + "Each op has op (set or replace-range), path or traceRange, beforeDigest and after. "
      + "Use explicit operations, not slotId-only decisions. No markdown. Empty array means no proposal." })
}
