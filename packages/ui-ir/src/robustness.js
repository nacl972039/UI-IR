import { bootstrapMeanConfidenceInterval } from "./protocol.js"

const REFERENCE_REQUIRED_FIELDS = Object.freeze([
  "caseId",
  "family",
  "target",
  "referenceSource",
  "oracleMethod",
  "generatorVersion",
  "screenshotDigest",
  "expectedSemanticObservations",
])

export const WEB_MUTATION_KINDS = Object.freeze([
  "text",
  "asset",
  "marker",
  "runtime-hook",
  "event-handler",
  "initial-state",
  "transition-target",
  "binding-target",
  "accessibility",
])

const MUTATION_CHANNELS = Object.freeze({
  text: "content",
  asset: "assets",
  marker: "structure",
  "runtime-hook": "state",
  "event-handler": "events",
  "initial-state": "state",
  "transition-target": "transitions",
  "binding-target": "bindings",
  accessibility: "accessibility",
})

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function clone(value) {
  if (value == null || typeof value !== "object") return value
  return typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value))
}

export function validateIndependentReference(reference) {
  const issues = []
  if (!isRecord(reference)) return { valid: false, issues: ["reference must be an object"] }
  for (const field of REFERENCE_REQUIRED_FIELDS) {
    const value = reference[field]
    if (value == null || (typeof value === "string" && value.trim() === "")) issues.push("reference." + field + " is required")
  }
  if (reference.target !== "web") issues.push("reference.target must be web")
  if (typeof reference.oracleMethod !== "string" || /projector|self[- ]?generated|projection/i.test(reference.oracleMethod)) {
    issues.push("reference.oracleMethod must describe an independent oracle")
  }
  if (!isRecord(reference.provenance) || !reference.provenance.sourceTool || !reference.provenance.sourceId || !reference.provenance.importedAt) {
    issues.push("reference.provenance requires sourceTool, sourceId, and importedAt")
  }
  if (!isRecord(reference.license) || !reference.license.status) issues.push("reference.license.status is required")
  if (!["approved", "redacted"].includes(reference.privacyStatus)) issues.push("reference.privacyStatus must be approved or redacted")
  return { valid: issues.length === 0, issues }
}

export function createIndependentReference(input = {}) {
  const reference = {
    ...clone(input),
    kind: "ui-ir-independent-web-reference",
    version: "1.1",
    expectedSemanticObservations: clone(input.expectedSemanticObservations || {}),
    provenance: clone(input.provenance || {}),
    license: clone(input.license || {}),
  }
  const validation = validateIndependentReference(reference)
  if (!validation.valid) throw new Error("invalid independent reference: " + validation.issues.join(", "))
  return reference
}

function defaultMutation(mutation, artifact) {
  const target = mutation.target == null ? null : String(mutation.target)
  const replacement = mutation.replacement == null ? "__UI_IR_MUTATED__" : String(mutation.replacement)
  switch (mutation.kind) {
    case "text":
      if (mutation.uiIrId) {
        const escapedId = String(mutation.uiIrId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        const visibleNode = new RegExp(`(<[^>]*data-ui-ir-id=["']${escapedId}["'][^>]*>)([^<]*)(</[^>]+>)`)
        return artifact.replace(visibleNode, "$1" + replacement + "$3")
      }
      if (target != null) {
        const visibleText = new RegExp(`(<[^>]*data-ui-ir-id=["'][^"']+["'][^>]*>)[^<]*${String(target).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^<]*</[^>]+>)`)
        return artifact.replace(visibleText, "$1" + replacement + "$2")
      }
      return artifact.replace(/(<[^>]*data-ui-ir-id=["'][^"']+["'][^>]*>)[^<]+(<\/[^>]+>)/, "$1" + replacement + "$2")
    case "asset":
      return target == null ? artifact.replace(/(src|href)="[^"]+"/, "$1=\"asset://mutated\"") : artifact.replace(target, replacement)
    case "marker":
      {
        const scripts = []
        const protectedArtifact = artifact.replace(/<script\b[\s\S]*?<\/script>/gi, (script) => {
          const index = scripts.push(script) - 1
          return "__UI_IR_SCRIPT_" + index + "__"
        })
        const mutated = protectedArtifact.replace(/(<(?!(?:script|style)\b)[^>]*\sdata-ui-ir-id=["'])[^"']+(["'][^>]*>)/i, "$1mutated-marker$2")
        return mutated.replace(/__UI_IR_SCRIPT_(\d+)__/g, (_match, index) => scripts[Number(index)])
      }
    case "runtime-hook":
      return artifact.replace(/window\.__UI_IR_RUNTIME__/g, "window.__UI_IR_RUNTIME_REMOVED__")
    case "event-handler":
      return artifact.replace(/addEventListener\(/g, "removedEventListener(")
    case "initial-state":
      return target == null ? artifact.replace(/(\"state:[^\"]+\")\s*:\s*true/g, '$1:false') : artifact.replace(target, replacement)
    case "transition-target":
      return target == null ? artifact.replace(/\"to\":\"[^\"]+\"/g, '\"to\":\"mutated-transition\"') : artifact.replace(target, replacement)
    case "binding-target":
      return target == null ? artifact.replace(/\"target\":\"(?:props|state)\.[^\"]+\"/g, '\"target\":\"mutated-binding\"') : artifact.replace(target, replacement)
    case "accessibility":
      return artifact.replace(/\s(?:aria-[a-z-]+|role)="[^"]*"/gi, "")
    default:
      throw new Error("unsupported Web mutation: " + mutation.kind)
  }
}

export function applyWebMutation(artifact, mutation = {}) {
  const kind = String(mutation.kind || "")
  if (!WEB_MUTATION_KINDS.includes(kind)) throw new Error("unsupported Web mutation: " + kind)
  const { mutate, ...serializableMutation } = mutation
  const normalized = {
    ...clone(serializableMutation),
    kind,
    expectedChannel: mutation.expectedChannel || MUTATION_CHANNELS[kind],
  }
  const input = String(artifact || "")
  const mutated = typeof mutate === "function" ? mutate(input) : defaultMutation(normalized, input)
  return { artifact: String(mutated), mutation: { ...normalized, applied: String(mutated) !== input } }
}

function lossFields(result) {
  const fields = new Set()
  for (const loss of Array.isArray(result?.losses) ? result.losses : []) {
    if (loss?.field) fields.add(String(loss.field))
    if (loss?.channel) fields.add(String(loss.channel))
  }
  for (const [channel, value] of Object.entries(result?.channels || {})) {
    const status = typeof value === "object" ? value?.status : value
    if (["fail", "lost", "unavailable"].includes(status)) fields.add(channel)
  }
  return fields
}

export function evaluateMutationDetection({ mutation, result } = {}) {
  const expectedChannel = mutation?.expectedChannel || MUTATION_CHANNELS[mutation?.kind]
  if (mutation?.applied === false) return { detected: false, falsePass: false, falseFail: false, notApplicable: true, expectedChannel }
  const fields = lossFields(result)
  const detected = fields.has(expectedChannel)
  const falsePass = !detected && result?.status === "pass"
  const falseFail = !detected && result?.status === "fail"
  return { detected, falsePass, falseFail, expectedChannel }
}

function ratio(numerator, denominator) {
  return denominator ? numerator / denominator : null
}

function mean(values) {
  const finite = values.filter((value) => Number.isFinite(value))
  return finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : null
}

function mutationBaseCaseId(entry, index) {
  return String(entry?.baseCaseId || entry?.mutation?.baseCaseId || entry?.caseId || "__mutation:" + index)
}

function mutationClusterSummary(entries, { bootstrapSamples = 1000, seed = "ui-ir-mutation-v1", confidence = 0.95 } = {}) {
  const clusters = new Map()
  for (const [index, entry] of entries.entries()) {
    const id = mutationBaseCaseId(entry, index)
    if (!clusters.has(id)) clusters.set(id, [])
    clusters.get(id).push(entry)
  }
  const clusterRates = (predicate) => Array.from(clusters.values()).map((cluster) => (
    ratio(cluster.filter(predicate).length, cluster.length)
  ))
  const fields = ["detectionRecall", "falsePassRate", "falseFailRate"]
  const values = {
    detectionRecall: clusterRates((entry) => entry.detection.detected),
    falsePassRate: clusterRates((entry) => entry.detection.falsePass),
    falseFailRate: clusterRates((entry) => entry.detection.falseFail),
  }
  const confidenceIntervals = Object.fromEntries(fields.map((field) => [field, bootstrapMeanConfidenceInterval(values[field], {
    samples: bootstrapSamples,
    seed: seed + ":" + field,
    confidence,
  })]))
  return {
    clusterCount: clusters.size,
    bootstrap: {
      unit: "baseCaseId",
      seed: String(seed),
      samples: Math.max(1, Math.floor(bootstrapSamples)),
      confidence,
    },
    detectionRecall: mean(values.detectionRecall),
    falsePassRate: mean(values.falsePassRate),
    falseFailRate: mean(values.falseFailRate),
    confidenceIntervals,
  }
}

export async function runMutationBattery({
  cases = [],
  mutations = [],
  runCase,
  bootstrapSamples = 1000,
  seed = "ui-ir-mutation-v1",
  confidence = 0.95,
} = {}) {
  if (typeof runCase !== "function") throw new Error("runCase callback is required")
  const entries = []
  for (const benchmarkCase of Array.isArray(cases) ? cases : []) {
    for (const mutation of Array.isArray(mutations) ? mutations : []) {
      const applied = applyWebMutation(benchmarkCase.artifact, mutation)
      const channelInactive = Array.isArray(benchmarkCase.activeChannels)
        && !benchmarkCase.activeChannels.includes(applied.mutation.expectedChannel)
      const channelOracleUnavailable = Array.isArray(benchmarkCase.observableChannels)
        && ["state", "events", "transitions", "bindings"].includes(applied.mutation.expectedChannel)
        && !benchmarkCase.observableChannels.includes(applied.mutation.expectedChannel)
      const normalizedMutation = channelInactive
        ? { ...applied.mutation, applied: false, notApplicableReason: "channel is inactive for this case" }
        : channelOracleUnavailable
          ? { ...applied.mutation, applied: false, notApplicableReason: "channel has no declared external oracle" }
        : applied.mutation
      const result = normalizedMutation.applied === false
        ? { status: "not-applicable", reason: "mutation did not match an observable artifact target" }
        : await runCase({ case: benchmarkCase, artifact: applied.artifact, mutation: normalizedMutation })
      const detection = evaluateMutationDetection({ mutation: normalizedMutation, result })
    entries.push({
      caseId: benchmarkCase.caseId,
      baseCaseId: benchmarkCase.baseCaseId || normalizedMutation.baseCaseId || benchmarkCase.caseId,
      mutation: normalizedMutation,
      result: clone(result),
      detection,
    })
    }
  }
  const byChannel = {}
  for (const entry of entries.filter((entry) => !entry.detection.notApplicable)) {
    const channel = entry.detection.expectedChannel || "unknown"
    if (!byChannel[channel]) byChannel[channel] = { mutationCount: 0, detectedCount: 0, falsePassCount: 0, falseFailCount: 0 }
    byChannel[channel].mutationCount += 1
    if (entry.detection.detected) byChannel[channel].detectedCount += 1
    if (entry.detection.falsePass) byChannel[channel].falsePassCount += 1
    if (entry.detection.falseFail) byChannel[channel].falseFailCount += 1
  }
  const applicableEntries = entries.filter((entry) => !entry.detection.notApplicable)
  const clusterEntries = applicableEntries.map((entry) => ({
    ...entry,
    mutation: { ...entry.mutation, baseCaseId: entry.baseCaseId },
  }))
  const clusterSummary = mutationClusterSummary(clusterEntries, { bootstrapSamples, seed, confidence })
  for (const [channel, summary] of Object.entries(byChannel)) {
    const channelEntries = clusterEntries.filter((entry) => entry.detection.expectedChannel === channel)
    const channelClusterSummary = mutationClusterSummary(channelEntries, { bootstrapSamples, seed: seed + ":" + channel, confidence })
    Object.assign(summary, channelClusterSummary)
  }
  const detectedCount = applicableEntries.filter((entry) => entry.detection.detected).length
  const falsePassCount = applicableEntries.filter((entry) => entry.detection.falsePass).length
  const falseFailCount = applicableEntries.filter((entry) => entry.detection.falseFail).length
  return {
    version: "1.1",
    caseCount: new Set(entries.map((entry) => entry.caseId)).size,
    mutationCount: entries.length,
    detectedCount,
    falsePassCount,
    falseFailCount,
    applicableMutationCount: applicableEntries.length,
    notApplicableCount: entries.length - applicableEntries.length,
    detectionRecall: clusterSummary.detectionRecall,
    falsePassRate: clusterSummary.falsePassRate,
    falseFailRate: clusterSummary.falseFailRate,
    clusterCount: clusterSummary.clusterCount,
    bootstrap: clusterSummary.bootstrap,
    confidenceIntervals: clusterSummary.confidenceIntervals,
    byChannel,
    entries,
  }
}
