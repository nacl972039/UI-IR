import { importUiIrDocument } from "./importers.js"
import { validateUiIrDocument } from "./core.js"

export const HARNESS_STATUSES = Object.freeze([
  "accepted",
  "needs-clarification",
  "rejected",
  "inconclusive",
])

export const EXPECTED_CHANNELS = Object.freeze([
  "structure",
  "tokens",
  "content",
  "assets",
  "slots",
  "state",
  "events",
  "transitions",
  "bindings",
  "accessibility",
])

export const LOSS_STAGES = Object.freeze([
  "generation",
  "irCompleteness",
  "projection",
  "runtime",
  "verifier",
])

export function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function isNonEmptyArray(value) {
  return Array.isArray(value) && value.length > 0
}

const SCREEN_BEHAVIOR_FIELDS = Object.freeze([
  ["states", "state"],
  ["events", "events"],
  ["transitions", "transitions"],
  ["bindings", "bindings"],
])

function emptyPromotion() {
  return { promotedChannels: [], promotedRecords: [] }
}

function promoteScreenBehaviorArrays(document) {
  const promotedChannels = []
  const promotedRecords = []
  if (!isRecord(document) || !isRecord(document.screen)) {
    return { document: clone(document), ...emptyPromotion() }
  }
  const next = clone(document)
  for (const [field, channel] of SCREEN_BEHAVIOR_FIELDS) {
    if (isNonEmptyArray(next[field])) continue
    if (!isNonEmptyArray(next.screen[field])) continue
    next[field] = clone(next.screen[field])
    promotedChannels.push(channel)
    promotedRecords.push({
      path: "screen." + field,
      field: "promoted-from",
      reason: field + " nested under screen was promoted to the document and recorded",
      severity: "warn",
    })
  }
  return { document: next, promotedChannels, promotedRecords }
}

function uniqueStrings(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value)).filter(Boolean))]
}

export function normalizeExpectedChannels(input) {
  const requested = input?.expectedChannels || input?.requiredChannels || []
  const channels = uniqueStrings(requested)
  if (!channels.includes("behavior")) return channels.filter((channel) => EXPECTED_CHANNELS.includes(channel))
  return uniqueStrings([
    ...channels.filter((channel) => channel !== "behavior"),
    "state",
    "events",
    "transitions",
    "bindings",
  ]).filter((channel) => EXPECTED_CHANNELS.includes(channel))
}

function parseProposal(rawProposal) {
  if (isRecord(rawProposal) || Array.isArray(rawProposal)) return { value: clone(rawProposal), error: null }
  if (typeof rawProposal !== "string") return { value: null, error: "proposal must be a JSON object or JSON string" }
  try {
    return { value: JSON.parse(rawProposal), error: null }
  } catch (error) {
    return { value: null, error: "proposal is not valid JSON: " + error.message }
  }
}

function sourceShapePresent(value) {
  return isRecord(value) && isRecord(value.screen)
}

function proposalShapeIssues(value) {
  const issues = []
  const ignoredPaths = []
  const isCanonicalDocument = value?.kind === "ui-ir"

  if (!isRecord(value.screen)) {
    issues.push({
      path: "proposal.screen",
      field: "canonical-entry",
      reason: "proposal must contain a top-level screen object",
      severity: "critical",
    })
    if (isRecord(value.root)) {
      ignoredPaths.push("root")
      issues.push({
        path: "root",
        field: "canonical-entry",
        reason: "top-level root is unsupported for generic UI-IR proposals",
        severity: "critical",
      })
    }
    if (isRecord(value.nodes)) {
      ignoredPaths.push("nodes")
      issues.push({
        path: "nodes",
        field: "canonical-entry",
        reason: "top-level nodes is unsupported for generic UI-IR proposals",
        severity: "critical",
      })
    }
    return { issues, ignoredPaths }
  }

  if (!isCanonicalDocument && isRecord(value.screen.root)) {
    issues.push({
      path: "screen.root",
      field: "canonical-entry",
      reason: "screen itself must be the Screen entry; screen.root is an unsupported wrapper",
      severity: "critical",
    })
    ignoredPaths.push("screen.root")
  }
  if (!isCanonicalDocument && Object.prototype.hasOwnProperty.call(value.screen, "nodes")) {
    issues.push({
      path: "screen.nodes",
      field: "canonical-entry",
      reason: "screen itself must be the Screen entry; screen.nodes is an unsupported wrapper",
      severity: "critical",
    })
    ignoredPaths.push("screen.nodes")
  }
  if (!isCanonicalDocument && isRecord(value.root)) {
    issues.push({
      path: "root",
      field: "canonical-entry",
      reason: "top-level root is unsupported for generic UI-IR proposals",
      severity: "critical",
    })
    ignoredPaths.push("root")
  }
  if (!isCanonicalDocument && isRecord(value.nodes)) {
    issues.push({
      path: "nodes",
      field: "canonical-entry",
      reason: "top-level nodes is unsupported for generic UI-IR proposals",
      severity: "critical",
    })
    ignoredPaths.push("nodes")
  }

  return { issues, ignoredPaths }
}

export function validateStructuralProposal(rawProposal) {
  const parsed = parseProposal(rawProposal)
  const issues = []
  let normalized = null

  if (parsed.error) {
    issues.push({ path: "proposal", field: "proposal", reason: parsed.error, severity: "critical" })
    return { valid: false, issues, parsed: null, normalized: null, inputKind: "invalid", ...emptyPromotion() }
  }

  if (!isRecord(parsed.value)) {
    issues.push({ path: "proposal", field: "proposal", reason: "proposal must be an object", severity: "critical" })
    return { valid: false, issues, parsed: parsed.value, normalized: null, inputKind: "invalid", ...emptyPromotion() }
  }

  const shape = proposalShapeIssues(parsed.value)
  issues.push(...shape.issues)
  if (!sourceShapePresent(parsed.value) && shape.issues.length === 0) {
    issues.push({
      path: "proposal",
      field: "canonical-entry",
      reason: "proposal must contain a top-level screen object",
      severity: "critical",
    })
  }

  if (issues.length > 0) {
    return {
      valid: false,
      issues,
      ignoredPaths: shape.ignoredPaths,
      parsed: parsed.value,
      normalized: null,
      inputKind: parsed.value.kind === "ui-ir" ? "canonical" : "source-document",
      ...emptyPromotion(),
    }
  }

  const promotion = promoteScreenBehaviorArrays(parsed.value)
  try {
    normalized = importUiIrDocument(promotion.document)
    const report = validateUiIrDocument(normalized)
    for (const issue of report.issues) {
      issues.push({ path: "normalized." + issue.split(" ")[0], field: "structure", reason: issue, severity: "critical" })
    }
    for (const { node, path } of collectNodes(normalized.screen)) {
      if (path === "screen") continue
      if (node.id == null || node.id === "") {
        issues.push({
          path: "normalized." + path,
          field: "node-id",
          reason: "every non-root node must have a stable id",
          severity: "critical",
        })
      }
    }
  } catch (error) {
    issues.push({
      path: "proposal",
      field: "structure",
      reason: "proposal normalization failed: " + error.message,
      severity: "critical",
    })
  }

  return {
    valid: issues.length === 0,
    issues,
    parsed: parsed.value,
    normalized,
    ignoredPaths: shape.ignoredPaths,
    inputKind: parsed.value.kind === "ui-ir" ? "canonical" : "source-document",
    promotedChannels: promotion.promotedChannels,
    promotedRecords: promotion.promotedRecords,
  }
}

function collectNodes(node, out = [], path = "screen") {
  if (!isRecord(node)) return out
  out.push({ node, path })
  for (const [index, child] of (Array.isArray(node.children) ? node.children : []).entries()) {
    collectNodes(child, out, path + ".children[" + index + "]")
  }
  for (const [name, values] of Object.entries(node.slots || {})) {
    for (const [index, child] of (Array.isArray(values) ? values : []).entries()) {
      collectNodes(child, out, path + ".slots." + name + "[" + index + "]")
    }
  }
  return out
}

function rawNodeEntries(node, out = []) {
  if (!isRecord(node)) return out
  out.push(node)
  for (const child of Array.isArray(node.children) ? node.children : []) {
    if (isRecord(child)) rawNodeEntries(child, out)
  }
  for (const values of Object.values(node.slots || {})) {
    for (const child of Array.isArray(values) ? values : []) {
      if (isRecord(child)) rawNodeEntries(child, out)
    }
  }
  return out
}

function declaredChannelPresence(input) {
  const nodes = rawNodeEntries(input?.screen)
  const hasNode = (predicate) => nodes.some(predicate)
  return {
    structure: isRecord(input?.screen),
    tokens: isRecord(input?.tokens) && Object.keys(input.tokens).length > 0,
    content: hasNode((node) => typeof node.text === "string" || typeof node.props?.content === "string" || ["Text", "Content", "text", "paragraph", "header"].includes(String(node.type || node.kind || ""))),
    assets: Array.isArray(input?.assets) && input.assets.length > 0
      || hasNode((node) => ["Image", "Icon", "Asset", "image", "icon"].includes(String(node.type || node.kind || ""))),
    slots: hasNode((node) => isRecord(node.slots) && Object.values(node.slots).some((values) => Array.isArray(values) && values.length > 0)),
    state: isNonEmptyArray(input?.states) || isNonEmptyArray(input?.screen?.states),
    events: isNonEmptyArray(input?.events) || isNonEmptyArray(input?.screen?.events),
    transitions: isNonEmptyArray(input?.transitions) || isNonEmptyArray(input?.screen?.transitions),
    bindings: isNonEmptyArray(input?.bindings) || isNonEmptyArray(input?.screen?.bindings),
    accessibility: hasNode((node) => isRecord(node.accessibility)),
  }
}

function channelPresence(document) {
  const nodes = collectNodes(document?.screen)
  return {
    structure: Boolean(document?.screen),
    tokens: isRecord(document?.tokens) && Object.keys(document.tokens).length > 0,
    content: nodes.some(({ node }) => node.kind === "Content" || typeof node.text === "string" || typeof node.props?.content === "string"),
    assets: Array.isArray(document?.assets) && document.assets.length > 0,
    slots: nodes.some(({ node }) => Object.values(node.slots || {}).some((values) => Array.isArray(values) && values.length > 0)),
    state: Array.isArray(document?.states) && document.states.length > 0,
    events: Array.isArray(document?.events) && document.events.length > 0,
    transitions: Array.isArray(document?.transitions) && document.transitions.length > 0,
    bindings: Array.isArray(document?.bindings) && document.bindings.length > 0,
    accessibility: nodes.some(({ node }) => isRecord(node.accessibility)),
  }
}

function collectClarificationRecords(input) {
  const records = []
  const ambiguities = Array.isArray(input?.ambiguities) ? input.ambiguities : []
  for (const [index, ambiguity] of ambiguities.entries()) {
    const item = isRecord(ambiguity) ? ambiguity : { question: String(ambiguity) }
    records.push({
      id: "clarification:" + index,
      path: item.path || "input",
      question: item.question || "Please clarify the unresolved UI requirement.",
      reason: item.reason || "input contains an unresolved ambiguity",
      status: "open",
    })
  }
  if (input?.needsClarification === true && records.length === 0) {
    records.push({
      id: "clarification:input",
      path: "input",
      question: "Please clarify the unresolved UI requirement before accepting the proposal.",
      reason: "input explicitly requires clarification",
      status: "open",
    })
  }
  return records
}

function mapReferenceId(value, prefix) {
  if (typeof value !== "string") return null
  if (value.startsWith(prefix)) return value
  return value
}

function collectDuplicateIds(entries, kind, conflicts) {
  const seen = new Set()
  const duplicates = new Set()
  for (const entry of Array.isArray(entries) ? entries : []) {
    const id = String(entry?.id || "")
    if (!id) continue
    if (seen.has(id)) duplicates.add(id)
    seen.add(id)
  }
  for (const id of duplicates) {
    conflicts.push({
      kind: "duplicate-" + kind,
      path: kind + "." + id,
      reason: kind + " id is duplicated: " + id,
    })
  }
}

function validateSemanticCompleteness(document, input, proposalInput = {}) {
  const presence = channelPresence(document)
  const declaredPresence = declaredChannelPresence(proposalInput)
  const expectedChannels = normalizeExpectedChannels(input)
  const derivedChannels = expectedChannels.filter((channel) => presence[channel] && !declaredPresence[channel])
  const missingChannels = expectedChannels.filter((channel) => !declaredPresence[channel])
  const issues = missingChannels.map((channel) => ({
    path: "document." + channel,
    field: channel,
    reason: "required semantic channel is missing from the normalized proposal",
    severity: "critical",
  }))
  const conflicts = []
  const nodes = collectNodes(document?.screen)
  const nodeIds = new Set()
  const duplicateIds = new Set()
  for (const { node, path } of nodes) {
    const id = node.id == null ? null : String(node.id)
    if (id) {
      if (nodeIds.has(id)) duplicateIds.add(id)
      nodeIds.add(id)
    }
    if (isRecord(node.slots)) {
      for (const [name, values] of Object.entries(node.slots)) {
        if (!Array.isArray(values)) {
          conflicts.push({
            kind: "slot-shape",
            path: path + ".slots." + name,
            reason: "slot value must be an array",
          })
        }
      }
    }
  }
  for (const id of duplicateIds) {
    conflicts.push({ kind: "duplicate-id", path: "screen", reason: "node id is duplicated: " + id })
  }

  collectDuplicateIds(document?.states, "state", conflicts)
  collectDuplicateIds(document?.events, "event", conflicts)
  collectDuplicateIds(document?.bindings, "binding", conflicts)

  const stateIds = new Set((Array.isArray(document?.states) ? document.states : []).map((entry) => String(entry?.id || "")).filter(Boolean))
  const eventIds = new Set((Array.isArray(document?.events) ? document.events : []).map((entry) => String(entry?.id || "")).filter(Boolean))
  const transitionIds = new Set()
  for (const transition of Array.isArray(document?.transitions) ? document.transitions : []) {
    const transitionId = String(transition?.id || "")
    if (transitionId && transitionIds.has(transitionId)) {
      conflicts.push({ kind: "duplicate-transition", path: "transitions." + transitionId, reason: "transition id is duplicated" })
    }
    if (transitionId) transitionIds.add(transitionId)
    if (transition?.event && !eventIds.has(mapReferenceId(transition.event, "event:"))) {
      conflicts.push({
        kind: "transition-reference",
        path: "transitions." + (transitionId || "unknown") + ".event",
        reason: "transition references a missing event: " + transition.event,
      })
    }
    for (const field of ["from", "to"]) {
      if (transition?.[field] && !stateIds.has(mapReferenceId(transition[field], "state:"))) {
        conflicts.push({
          kind: "transition-reference",
          path: "transitions." + (transitionId || "unknown") + "." + field,
          reason: "transition references a missing state: " + transition[field],
        })
      }
    }
  }

  for (const binding of Array.isArray(document?.bindings) ? document.bindings : []) {
    const bindingId = String(binding?.id || "unknown")
    if (binding?.nodeId && !nodeIds.has(String(binding.nodeId))) {
      conflicts.push({
        kind: "binding-reference",
        path: "bindings." + bindingId + ".nodeId",
        reason: "binding references a missing node: " + binding.nodeId,
      })
    }
    const source = String(binding?.source || "")
    const stateMatch = source.match(/^state:([^.:]+)/)
    const eventMatch = source.match(/^event:([^.:]+)/)
    if (stateMatch && ![...stateIds].some((id) => id === "state:" + stateMatch[1] || id.startsWith("state:" + stateMatch[1] + ":"))) {
      conflicts.push({
        kind: "binding-reference",
        path: "bindings." + bindingId + ".source",
        reason: "binding references a missing state: " + source,
      })
    }
    if (eventMatch && ![...eventIds].some((id) => id === "event:" + eventMatch[1] || id.startsWith("event:" + eventMatch[1] + ":"))) {
      conflicts.push({
        kind: "binding-reference",
        path: "bindings." + bindingId + ".source",
        reason: "binding references a missing event: " + source,
      })
    }
  }

  for (const conflict of Array.isArray(input?.conflicts) ? input.conflicts : []) {
    const item = isRecord(conflict) ? conflict : { reason: String(conflict) }
    conflicts.push({
      kind: item.kind || "input-conflict",
      path: item.path || "input",
      reason: item.reason || "input contains a conflict",
    })
  }

  const clarificationRecords = collectClarificationRecords(input)
  const semanticChannelCompleteness = expectedChannels.length
    ? Math.max(0, (expectedChannels.length - missingChannels.length) / expectedChannels.length)
    : conflicts.length === 0 ? 1 : 0
  return {
    valid: missingChannels.length === 0 && conflicts.length === 0 && clarificationRecords.length === 0,
    expectedChannels,
    presentChannels: Object.entries(presence).filter(([, present]) => present).map(([channel]) => channel),
    declaredChannels: Object.entries(declaredPresence).filter(([, present]) => present).map(([channel]) => channel),
    derivedChannels,
    missingChannels,
    semanticChannelCompleteness,
    semanticValidity: missingChannels.length === 0 && conflicts.length === 0 && clarificationRecords.length === 0 ? 1 : 0,
    semanticConflictCount: conflicts.length,
    conflicts,
    clarificationRecords,
    issues: [
      ...issues,
      ...conflicts.map((conflict) => ({
        path: conflict.path,
        field: conflict.kind,
        reason: conflict.reason,
        severity: "critical",
      })),
      ...clarificationRecords.map((record) => ({
        path: record.path,
        field: "clarification",
        reason: record.reason,
        severity: "warn",
      })),
    ],
  }
}

export function analyzeProposal(rawProposal, input) {
  const structural = validateStructuralProposal(rawProposal)
  const semantic = structural.normalized
    ? validateSemanticCompleteness(structural.normalized, input, structural.parsed)
    : {
        valid: false,
        expectedChannels: normalizeExpectedChannels(input),
        presentChannels: [],
        missingChannels: [],
        conflicts: [],
        clarificationRecords: [],
        issues: [],
      }
  return {
    raw: clone(rawProposal),
    parsed: clone(structural.parsed),
    normalized: clone(structural.normalized),
    structural: {
      valid: structural.valid,
      issues: clone(structural.issues),
      ignoredPaths: clone(structural.ignoredPaths || []),
      inputKind: structural.inputKind,
      promotedChannels: clone(structural.promotedChannels || []),
      promotedRecords: clone(structural.promotedRecords || []),
    },
    semantic: clone(semantic),
  }
}

export function proposalStatus(validation) {
  if (validation.semantic.clarificationRecords.length > 0 && validation.structural.valid) return "needs-clarification"
  if (!validation.structural.valid || !validation.semantic.valid) return "rejected"
  return "accepted"
}

export function loss(stage, issue, extra = {}) {
  return {
    stage,
    path: issue.path || stage,
    field: issue.field || "unknown",
    reason: issue.reason || "unclassified harness issue",
    severity: issue.severity || "critical",
    ...clone(extra),
  }
}

function emptyLossReport() {
  return Object.fromEntries(LOSS_STAGES.map((stage) => [stage, []]))
}

export function collectProposalLosses(validation) {
  const report = emptyLossReport()
  for (const issue of validation.structural.issues) report.generation.push(loss("generation", issue))
  for (const record of validation.structural.promotedRecords || []) {
    report.generation.push(loss("generation", record))
  }
  for (const issue of validation.semantic.issues) {
    if (issue.field === "clarification") continue
    report.irCompleteness.push(loss("irCompleteness", issue))
  }
  return report
}

function channelRetention(verification) {
  const channels = Object.values(verification?.channels || {})
  if (!channels.length) return null
  const retained = channels.filter((entry) => entry?.status === "retained").length
  return retained / channels.length
}

function runtimePassRate(verification) {
  const runtime = verification?.runtimeVerdict
  if (!runtime) return null
  if (runtime.status === "pass") return 1
  if (runtime.status === "fail") return 0
  return null
}

export function addPipelineLosses(report, pipeline) {
  if (!pipeline) return
  for (const item of pipeline.verification?.losses || []) {
    const target = item.severity === "warn" || item.field === "runtime" ? report.runtime : report.projection
    target.push(loss(item.field === "runtime" ? "runtime" : "projection", item))
  }
  for (const item of pipeline.roundTrip?.channelDelta ? Object.values(pipeline.roundTrip.channelDelta) : []) {
    if (!isRecord(item) || !["lost", "unknown", "unobserved"].includes(item.status)) continue
    const target = item.status === "lost" ? report.projection : report.verifier
    target.push(loss(item.status === "lost" ? "projection" : "verifier", {
      path: "roundTrip." + item.status,
      field: item.channel || "unknown",
      reason: item.reason || "round-trip channel evidence is " + item.status,
      severity: item.status === "lost" ? "critical" : "warn",
    }))
  }
  if (pipeline.roundTripError) {
    report.verifier.push(loss("verifier", {
      path: "roundTrip",
      field: "roundTrip",
      reason: pipeline.roundTripError,
      severity: "warn",
    }))
  }
}

export function buildMetrics({ validation, status, repairAttempts, clarificationRecords, pipeline, startedAt, usage }) {
  const expectedCount = validation.semantic.expectedChannels.length
  const missingCount = validation.semantic.missingChannels.length
  const conflictCount = validation.semantic.conflicts.length
  return {
    schemaValidity: validation.structural.valid ? 1 : 0,
    semanticCompleteness: expectedCount ? Math.max(0, (expectedCount - missingCount) / expectedCount) : validation.semantic.valid ? 1 : 0,
    semanticChannelCompleteness: expectedCount ? Math.max(0, (expectedCount - missingCount) / expectedCount) : validation.semantic.valid ? 1 : 0,
    semanticValidity: validation.semantic.valid ? 1 : 0,
    semanticConflictCount: conflictCount,
    clarificationRate: clarificationRecords.length ? 1 : 0,
    repairSuccess: repairAttempts.some((attempt) => attempt.success) ? 1 : 0,
    acceptedProposal: status === "accepted" || status === "inconclusive" ? 1 : 0,
    acceptedUiIrProposal: status === "accepted" || status === "inconclusive" ? 1 : 0,
    projectorChannelRetention: channelRetention(pipeline?.verification),
    runtimeWorkflowPassRate: runtimePassRate(pipeline?.verification),
    criticalLossCount: (pipeline?.verification?.criticalLossCount || 0) + validation.semantic.conflicts.length,
    falsePassRate: null,
    falseFailRate: null,
    tokenCost: Number.isFinite(usage?.totalTokens) ? usage.totalTokens : null,
    latencyMs: Number.isFinite(startedAt) ? Date.now() - startedAt : null,
    retryCount: repairAttempts.length,
  }
}

function mean(values) {
  const finite = values.filter((value) => Number.isFinite(value))
  return finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : null
}

function rate(runs, field) {
  const values = runs.map((run) => run?.metrics?.[field]).filter((value) => Number.isFinite(value))
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

function lossRate(runs, stage) {
  return runs.length
    ? runs.filter((run) => Array.isArray(run?.lossReport?.[stage]) && run.lossReport[stage].length > 0).length / runs.length
    : null
}

export function aggregateLossMetrics(runs = []) {
  const entries = Array.isArray(runs) ? runs : []
  return {
    schemaValidityRate: rate(entries, "schemaValidity"),
    semanticCompletenessRate: rate(entries, "semanticCompleteness"),
    clarificationRate: rate(entries, "clarificationRate"),
    repairSuccessRate: rate(entries, "repairSuccess"),
    acceptedProposalRate: rate(entries, "acceptedProposal"),
    projectorChannelRetentionRate: rate(entries, "projectorChannelRetention"),
    runtimeWorkflowPassRate: rate(entries, "runtimeWorkflowPassRate"),
    criticalLossRate: entries.length
      ? entries.filter((run) => Number(run?.metrics?.criticalLossCount || 0) > 0).length / entries.length
      : null,
    falsePassRate: mean(entries.map((run) => run?.metrics?.falsePassRate)),
    falseFailRate: mean(entries.map((run) => run?.metrics?.falseFailRate)),
    tokenCost: mean(entries.map((run) => run?.metrics?.tokenCost)),
    latencyMs: mean(entries.map((run) => run?.metrics?.latencyMs)),
    retryCount: mean(entries.map((run) => run?.metrics?.retryCount)),
    lossRates: Object.fromEntries(LOSS_STAGES.map((stage) => [stage, lossRate(entries, stage)])),
  }
}
