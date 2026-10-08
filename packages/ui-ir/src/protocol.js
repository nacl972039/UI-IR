export const UI_IR_RESEARCH_PROTOCOL_VERSION = "1.0"

export const UI_IR_SEMANTIC_CHANNELS = Object.freeze([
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

const VERDICTS = new Set(["pass", "fail", "unavailable", "unknown"])
const CHANNEL_STATUSES = new Set(["retained", "lost", "unknown", "unobserved", "unavailable"])

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export function canonicalJson(value) {
  if (value === undefined) return "null"
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return "[" + value.map((entry) => canonicalJson(entry)).join(",") + "]"
  return "{" + Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort()
    .map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key]))
    .join(",") + "}"
}

export function fnv1a32(value) {
  const text = String(value ?? "")
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return "fnv1a32-" + (hash >>> 0).toString(16).padStart(8, "0")
}

function digestJson(value) {
  return { algorithm: "fnv1a32", value: fnv1a32(canonicalJson(value)) }
}

function digestArtifact(value) {
  if (value == null) return null
  if (typeof value === "string") return { algorithm: "fnv1a32", value: fnv1a32(value) }
  return { algorithm: "fnv1a32", value: fnv1a32(String(value)) }
}

function uniqueStrings(values) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => String(value || "")).filter(Boolean)))
}

function inferChannels(document) {
  const channels = new Set()
  if (document?.screen) channels.add("structure")
  if (document?.tokens && Object.keys(document.tokens).length > 0) channels.add("tokens")
  if (Array.isArray(document?.assets) && document.assets.length > 0) channels.add("assets")
  for (const field of ["states", "events", "transitions", "bindings"]) {
    if (Array.isArray(document?.[field]) && document[field].length > 0) channels.add(field === "states" ? "state" : field)
  }
  const visit = (node) => {
    if (!isRecord(node)) return
    if (node.kind === "Content" || typeof node.text === "string") channels.add("content")
    if (node.slots && isRecord(node.slots)) channels.add("slots")
    if (node.accessibility && isRecord(node.accessibility)) channels.add("accessibility")
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child)
    for (const slot of Object.values(node.slots || {})) {
      for (const child of Array.isArray(slot) ? slot : []) visit(child)
    }
  }
  visit(document?.screen)
  return UI_IR_SEMANTIC_CHANNELS.filter((channel) => channels.has(channel))
}

function normalizeDigest(digest, path, issues) {
  if (digest == null) return
  if (!isRecord(digest)) {
    issues.push(path + " must be an object")
    return
  }
  if (digest.algorithm !== "fnv1a32") issues.push(path + ".algorithm must be fnv1a32")
  if (typeof digest.value !== "string" || !/^fnv1a32-[0-9a-f]{8}$/.test(digest.value)) {
    issues.push(path + ".value must be a fnv1a32 digest")
  }
}

export function createBenchmarkManifest({
  caseId,
  family,
  target,
  document,
  artifact,
  activeChannels,
  workflow,
  viewport,
  environment,
  requiredRuntimeChannels,
  lossBudget,
  provenance,
  generatedAt,
} = {}) {
  if (!caseId || !family || !target) throw new Error("caseId, family, and target are required")
  const manifest = {
    version: UI_IR_RESEARCH_PROTOCOL_VERSION,
    kind: "ui-ir-benchmark-manifest",
    caseId: String(caseId),
    family: String(family),
    target: String(target),
    activeChannels: uniqueStrings(activeChannels == null ? inferChannels(document) : activeChannels),
    source: {
      kind: "ui-ir",
      digest: digestJson(document),
    },
    artifact: {
      kind: "projected-artifact",
      digest: digestArtifact(artifact),
    },
    workflow: clone(workflow || { steps: [], assertions: [] }),
    viewport: {
      width: Number(viewport?.width || 390),
      height: Number(viewport?.height || 844),
      deviceScaleFactor: Number(viewport?.deviceScaleFactor || 1),
    },
    environment: {
      browser: environment?.browser || "chromium",
      browserVersion: environment?.browserVersion || null,
      nodeVersion: environment?.nodeVersion || null,
      os: environment?.os || null,
      arch: environment?.arch || null,
      network: environment?.network || "offline",
      resources: environment?.resources || "offline",
      animations: environment?.animations || "disabled",
      fontFamily: environment?.fontFamily ?? null,
      screenshotWait: environment?.screenshotWait || "load",
    },
    requiredRuntimeChannels: uniqueStrings(requiredRuntimeChannels),
    lossBudget: clone(lossBudget || { allowed: [], records: [] }),
    provenance: clone(provenance || {}),
  }
  if (generatedAt != null) manifest.generatedAt = String(generatedAt)
  return manifest
}

export function validateBenchmarkManifest(manifest) {
  const issues = []
  if (!isRecord(manifest)) return { valid: false, issues: ["manifest must be an object"] }
  if (manifest.version !== UI_IR_RESEARCH_PROTOCOL_VERSION) issues.push("version must be " + UI_IR_RESEARCH_PROTOCOL_VERSION)
  if (manifest.kind !== "ui-ir-benchmark-manifest") issues.push("kind must be ui-ir-benchmark-manifest")
  for (const field of ["caseId", "family", "target"]) {
    if (typeof manifest[field] !== "string" || !manifest[field]) issues.push(field + " must be a non-empty string")
  }
  if (!Array.isArray(manifest.activeChannels)) issues.push("activeChannels must be an array")
  if (!Array.isArray(manifest.requiredRuntimeChannels)) issues.push("requiredRuntimeChannels must be an array")
  if (!isRecord(manifest.source)) issues.push("source must be an object")
  else normalizeDigest(manifest.source.digest, "source.digest", issues)
  if (!isRecord(manifest.artifact)) issues.push("artifact must be an object")
  else normalizeDigest(manifest.artifact.digest, "artifact.digest", issues)
  if (!isRecord(manifest.workflow) || !Array.isArray(manifest.workflow.steps) || !Array.isArray(manifest.workflow.assertions)) {
    issues.push("workflow must contain steps and assertions arrays")
  }
  if (!isRecord(manifest.viewport)) issues.push("viewport must be an object")
  if (!isRecord(manifest.environment)) issues.push("environment must be an object")
  return { valid: issues.length === 0, issues }
}

function normalizeVerdict(value) {
  return VERDICTS.has(value) ? value : "unknown"
}

function normalizeChannelStatus(value) {
  return CHANNEL_STATUSES.has(value) ? value : "unknown"
}

function criticalLossCount(losses) {
  return (Array.isArray(losses) ? losses : []).filter((loss) => loss?.severity === "critical" && loss.allowed !== true).length
}

export function createEvidenceRun({
  manifest,
  declarationVerdict = "unknown",
  artifactVerdict = "unknown",
  runtimeVerdict = { status: "unavailable", reason: "runtime observation was not supplied" },
  channels = {},
  losses = [],
  evidence = {},
} = {}) {
  const manifestResult = validateBenchmarkManifest(manifest)
  if (!manifestResult.valid) throw new Error("invalid benchmark manifest: " + manifestResult.issues.join(", "))
  const normalizedRuntime = isRecord(runtimeVerdict) ? { ...runtimeVerdict, status: normalizeVerdict(runtimeVerdict.status) } : { status: normalizeVerdict(runtimeVerdict) }
  const normalizedChannels = Object.fromEntries(Object.entries(channels || {}).map(([key, value]) => [key, normalizeChannelStatus(value)]))
  const normalizedLosses = clone(Array.isArray(losses) ? losses : [])
  const channelUnavailable = Object.values(normalizedChannels).some((value) => value === "unknown" || value === "unobserved" || value === "unavailable")
  const visualStatus = evidence.visual?.status
  const status = [declarationVerdict, artifactVerdict, normalizedRuntime.status].some((value) => value === "fail") || visualStatus === "fail"
    ? "fail"
    : [declarationVerdict, artifactVerdict, normalizedRuntime.status].every((value) => value === "pass") && !channelUnavailable && visualStatus !== "unavailable"
      ? "pass"
      : "inconclusive"
  return {
    version: UI_IR_RESEARCH_PROTOCOL_VERSION,
    kind: "ui-ir-evidence-run",
    caseId: manifest.caseId,
    family: manifest.family,
    target: manifest.target,
    status,
    declarationVerdict: normalizeVerdict(declarationVerdict),
    artifactVerdict: normalizeVerdict(artifactVerdict),
    runtimeVerdict: normalizedRuntime,
    channels: normalizedChannels,
    losses: normalizedLosses,
    criticalLossCount: criticalLossCount(normalizedLosses),
    evidence: {
      source: { digest: clone(manifest.source.digest) },
      artifact: { digest: clone(manifest.artifact.digest) },
      runtime: clone(evidence.runtime || null),
      workflow: clone(evidence.workflow || null),
      visual: clone(evidence.visual || null),
      verification: clone(evidence.verification || null),
      environment: clone(evidence.environment || manifest.environment || null),
    },
    metrics: {},
  }
}

function mean(values) {
  const filtered = values.filter((value) => Number.isFinite(value))
  return filtered.length ? filtered.reduce((sum, value) => sum + value, 0) / filtered.length : null
}

function statusValue(value) {
  return value === "pass" || value === "fail" || value === "unavailable" ? value : "unknown"
}

function runClusterId(run, index = 0) {
  if (run?.baseCaseId != null && String(run.baseCaseId)) return String(run.baseCaseId)
  const caseId = String(run?.caseId || "")
  return caseId.replace(/\.ablation\.[^.]+$/, "") || caseId || "__run:" + index
}

function clusterEntries(entries) {
  const clusters = new Map()
  for (const [index, entry] of entries.entries()) {
    const id = runClusterId(entry, index)
    if (!clusters.has(id)) clusters.set(id, [])
    clusters.get(id).push(entry)
  }
  return clusters
}

function clusterMetricValues(entries, field) {
  return Array.from(clusterEntries(entries).values())
    .map((cluster) => mean(cluster.map((entry) => entry?.metrics?.[field])))
    .filter((value) => Number.isFinite(value))
}

function runIsUnavailable(run) {
  return run?.status === "unavailable" || run?.runtimeVerdict?.status === "unavailable"
}

function runHasUnavailableMetric(run) {
  if (run?.status === "fail" || run?.runtimeVerdict?.status === "fail") return false
  const metrics = run?.metrics || {}
  return ["channelRetentionRate", "behaviorScenarioPassRate", "visualPixelDiffRate"].some((field) => metrics[field] === null)
    || ["compileSuccess", "renderSuccess", "visualStatus", "accessibility", "provenanceIntegrity"].some((field) => metrics[field] === "unavailable")
}

function mutationObservation(run) {
  const mutation = run?.mutation || run?.metrics?.mutation
  if (!isRecord(mutation) || mutation.expected !== true) return null
  return { detected: mutation.detected === true, passed: run?.status === "pass" || run?.metrics?.overallStatus === "pass" }
}

function researchRates(entries) {
  if (!entries.length) return { coverageRate: null, conditionalPassRate: null, unavailableRate: null, falsePassRate: null, detectionRecall: null }
  const clusters = Array.from(clusterEntries(entries).values())
  const unavailableClusters = clusters.filter((cluster) => cluster.some((run) => runIsUnavailable(run) || runHasUnavailableMetric(run)))
  const available = clusters.filter((cluster) => !cluster.some((run) => runIsUnavailable(run) || runHasUnavailableMetric(run)))
  const mutationCases = entries.map(mutationObservation).filter(Boolean)
  const detected = mutationCases.filter((mutation) => mutation.detected).length
  const falsePasses = mutationCases.filter((mutation) => !mutation.detected && mutation.passed).length
  return {
    coverageRate: available.length / clusters.length,
    conditionalPassRate: available.length ? available.filter((cluster) => cluster.every((entry) => entry?.status === "pass" || entry?.runtimeVerdict?.status === "pass")).length / available.length : null,
    unavailableRate: unavailableClusters.length / clusters.length,
    falsePassRate: mutationCases.length ? falsePasses / mutationCases.length : 0,
    detectionRecall: mutationCases.length ? detected / mutationCases.length : null,
  }
}

export function createMetricVector({
  evidenceRun,
  compile = "unavailable",
  render = "unavailable",
  scenarioResults = [],
  visual = {},
  accessibility = "unavailable",
  provenanceIntegrity = "unavailable",
} = {}) {
  const channels = evidenceRun?.channels || {}
  const channelValues = Object.values(channels)
  const retained = channelValues.filter((value) => value === "retained").length
  const channelRetentionRate = channelValues.length ? retained / channelValues.length : null
  const scenarios = Array.isArray(scenarioResults) ? scenarioResults : []
  const passedScenarios = scenarios.filter((scenario) => scenario?.status === "pass").length
  return {
    compileSuccess: statusValue(compile),
    renderSuccess: statusValue(render),
    channelRetentionRate,
    behaviorScenarioPassRate: scenarios.length ? passedScenarios / scenarios.length : null,
    visualStatus: statusValue(visual?.status),
    visualPixelDiffRate: Number.isFinite(visual?.pixelDiffRate) ? visual.pixelDiffRate : null,
    accessibility: statusValue(accessibility),
    criticalLossCount: Number.isFinite(evidenceRun?.criticalLossCount) ? evidenceRun.criticalLossCount : 0,
    provenanceIntegrity: statusValue(provenanceIntegrity),
  }
}

function seedNumber(seed) {
  const digest = fnv1a32(String(seed ?? "bootstrap"))
  return Number.parseInt(digest.slice(-8), 16) >>> 0
}

export function bootstrapMeanConfidenceInterval(values, { samples = 1000, seed = "bootstrap", confidence = 0.95 } = {}) {
  const source = values.filter((value) => Number.isFinite(value))
  if (!source.length) return null
  const count = Math.max(1, Math.floor(samples))
  const means = []
  let state = seedNumber(seed) || 1
  for (let sample = 0; sample < count; sample += 1) {
    let total = 0
    for (let index = 0; index < source.length; index += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      total += source[state % source.length]
    }
    means.push(total / source.length)
  }
  means.sort((left, right) => left - right)
  const alpha = Math.max(0, Math.min(1, 1 - confidence))
  const quantile = (probability) => means[Math.min(means.length - 1, Math.max(0, Math.floor(probability * means.length)))]
  return { lower: quantile(alpha / 2), upper: quantile(1 - alpha / 2), confidence, samples: count }
}

export function aggregateEvidenceRuns(runs = [], { bootstrapSamples = 1000, seed = "bootstrap" } = {}) {
  const entries = Array.isArray(runs) ? runs : []
  const clusters = clusterEntries(entries)
  const clusterRuns = Array.from(clusters.values()).map((cluster) => ({
    runs: cluster,
    metrics: Object.fromEntries(["channelRetentionRate", "behaviorScenarioPassRate", "visualPixelDiffRate", "criticalLossCount"]
      .map((field) => [field, mean(cluster.map((run) => run?.metrics?.[field]))])),
    statuses: Object.fromEntries(["compileSuccess", "renderSuccess", "visualStatus", "accessibility", "provenanceIntegrity"]
      .map((field) => [field, cluster.map((run) => run?.metrics?.[field]).find((value) => value === "pass" || value === "fail" || value === "unavailable" || value === "unknown") || null])),
  }))
  const metrics = clusterRuns.map((cluster) => cluster.metrics)
  const macro = {
    channelRetentionRate: mean(metrics.map((metric) => metric.channelRetentionRate)),
    behaviorScenarioPassRate: mean(metrics.map((metric) => metric.behaviorScenarioPassRate)),
    visualPixelDiffRate: mean(metrics.map((metric) => metric.visualPixelDiffRate)),
    criticalLossCount: mean(metrics.map((metric) => metric.criticalLossCount)),
  }
  const confidenceIntervals = {}
  for (const field of ["channelRetentionRate", "behaviorScenarioPassRate", "visualPixelDiffRate"]) {
    confidenceIntervals[field] = bootstrapMeanConfidenceInterval(metrics.map((metric) => metric[field]), { samples: bootstrapSamples, seed: seed + ":" + field })
  }
  const statusFields = ["compileSuccess", "renderSuccess", "visualStatus", "accessibility", "provenanceIntegrity"]
  const statusRates = Object.fromEntries(statusFields.map((field) => {
    const values = clusterRuns.map((cluster) => cluster.statuses[field]).filter((value) => value === "pass" || value === "fail" || value === "unavailable" || value === "unknown")
    const counts = Object.fromEntries(["pass", "fail", "unavailable", "unknown"].map((status) => [status, values.filter((value) => value === status).length]))
    return [field, { ...counts, total: values.length }]
  }))
  const research = researchRates(entries)
  const baselines = {}
  for (const baseline of new Set(entries.map((run) => run?.baseline).filter(Boolean))) {
    const baselineEntries = entries.filter((run) => run.baseline === baseline)
    baselines[baseline] = { ...researchRates(baselineEntries), runCount: baselineEntries.length, clusterCount: clusterEntries(baselineEntries).size }
  }
  return {
    version: UI_IR_RESEARCH_PROTOCOL_VERSION,
    runCount: entries.length,
    clusterCount: clusters.size,
    macro,
    confidenceIntervals,
    statusRates,
    criticalLossRate: clusters.size ? Array.from(clusters.values()).filter((cluster) => cluster.some((run) => Number(run?.criticalLossCount || run?.metrics?.criticalLossCount || 0) > 0)).length / clusters.size : null,
    ...research,
    baselines,
  }
}

const PAIRED_METRICS = Object.freeze(["channelRetentionRate", "behaviorScenarioPassRate", "visualPixelDiffRate", "criticalLossCount"])

function pairedBaseCaseId(run, ablationChannel) {
  return runClusterId(run)
}

function pairedStatusUnavailable(run) {
  return run?.runtimeVerdict?.status === "unavailable" || run?.status === "unavailable"
}

function pairedMetricSummary(pairs, options) {
  const macro = { full: {}, ablation: {}, delta: {} }
  const confidenceIntervals = {}
  for (const field of PAIRED_METRICS) {
    const fullValues = pairs.map((pair) => pair.full?.metrics?.[field])
    const ablationValues = pairs.map((pair) => pair.ablation?.metrics?.[field])
    const deltas = pairs.map((pair) => {
      const full = pair.full?.metrics?.[field]
      const ablation = pair.ablation?.metrics?.[field]
      return Number.isFinite(full) && Number.isFinite(ablation) ? ablation - full : null
    })
    macro.full[field] = mean(fullValues)
    macro.ablation[field] = mean(ablationValues)
    macro.delta[field] = mean(deltas)
    confidenceIntervals[field] = bootstrapMeanConfidenceInterval(deltas, {
      samples: options.bootstrapSamples,
      seed: options.seed + ":" + field,
      confidence: options.confidence,
    })
  }
  return { macro, confidenceIntervals }
}

function mergeClusterRuns(runs) {
  const entries = Array.isArray(runs) ? runs : []
  const available = entries.filter((run) => !pairedStatusUnavailable(run))
  if (!available.length) return { status: "unavailable", runtimeVerdict: { status: "unavailable" }, metrics: {} }
  const fields = new Set(available.flatMap((run) => Object.keys(run?.metrics || {})))
  return {
    status: available.some((run) => run?.status === "fail") ? "fail" : "pass",
    runtimeVerdict: { status: available.some((run) => run?.runtimeVerdict?.status === "fail") ? "fail" : "pass" },
    metrics: Object.fromEntries(Array.from(fields).map((field) => [field, mean(available.map((run) => run?.metrics?.[field]))])),
  }
}

export function aggregatePairedEvidenceRuns(runs = [], options = {}) {
  const {
    bootstrapSamples = 2000,
    seed = "ui-ir-web-v1",
    confidence = 0.95,
    ablationChannels: requestedAblationChannels,
  } = options || {}
  const entries = (Array.isArray(runs) ? runs : []).filter((run) => run?.ablationChannel !== "not-applicable")
  const fullByBase = new Map()
  const ablationsByChannel = new Map()
  for (const run of entries) {
    const channel = run?.ablationChannel == null || run.ablationChannel === "" ? null : String(run.ablationChannel)
    const baseCaseId = pairedBaseCaseId(run, channel)
    if (!baseCaseId) continue
    if (channel == null) {
      if (!fullByBase.has(baseCaseId)) fullByBase.set(baseCaseId, [])
      fullByBase.get(baseCaseId).push(run)
    }
    else {
      if (!ablationsByChannel.has(channel)) ablationsByChannel.set(channel, new Map())
      const channelRuns = ablationsByChannel.get(channel)
      if (!channelRuns.has(baseCaseId)) channelRuns.set(baseCaseId, [])
      channelRuns.get(baseCaseId).push(run)
    }
  }

  const normalizedOptions = { bootstrapSamples: Math.max(1, Math.floor(bootstrapSamples)), seed: String(seed), confidence: Number.isFinite(confidence) ? confidence : 0.95 }
  const unavailablePairs = []
  const channelSummaries = {}
  const allPairs = []
  const explicitChannels = Array.isArray(requestedAblationChannels)
  const channels = Array.from(new Set([
    ...(explicitChannels ? requestedAblationChannels : []),
    ...ablationsByChannel.keys(),
  ].map(String))).sort()
  for (const channel of channels) {
    const variants = ablationsByChannel.get(channel) || new Map()
    const baseCaseIds = (explicitChannels
      ? Array.from(new Set([...fullByBase.keys(), ...variants.keys()]))
      : Array.from(variants.keys())
    ).sort()
    const pairs = []
    for (const baseCaseId of baseCaseIds) {
      const fullRuns = fullByBase.get(baseCaseId)
      const ablationRuns = variants.get(baseCaseId)
      const full = fullRuns ? mergeClusterRuns(fullRuns) : null
      const ablation = ablationRuns ? mergeClusterRuns(ablationRuns) : null
      if (!full) {
        unavailablePairs.push({ baseCaseId, ablationChannel: channel, reason: "full run is missing" })
        continue
      }
      if (!ablation) {
        unavailablePairs.push({ baseCaseId, ablationChannel: channel, reason: "ablation run is missing" })
        continue
      }
      if (pairedStatusUnavailable(full) || pairedStatusUnavailable(ablation)) {
        unavailablePairs.push({ baseCaseId, ablationChannel: channel, reason: "runtime evidence is unavailable" })
        continue
      }
      const pair = { baseCaseId, ablationChannel: channel, full, ablation }
      pairs.push(pair)
      allPairs.push(pair)
    }
    const summary = pairedMetricSummary(pairs, { ...normalizedOptions, seed: normalizedOptions.seed + ":" + channel })
    const pairCount = baseCaseIds.length
    const unavailablePairCount = pairCount - pairs.length
    channelSummaries[channel] = {
      pairCount,
      usablePairCount: pairs.length,
      unavailablePairCount,
      coverageRate: pairCount ? pairs.length / pairCount : null,
      unavailableRate: pairCount ? unavailablePairCount / pairCount : null,
      conditionalPassRate: pairs.length ? pairs.filter((pair) => pair.full.status === "pass" && pair.ablation.status === "pass").length / pairs.length : null,
      criticalLossRate: pairs.length ? pairs.filter((pair) => Number(pair.ablation?.metrics?.criticalLossCount || 0) > 0).length / pairs.length : null,
      unavailablePairs: unavailablePairs.filter((pair) => pair.ablationChannel === channel),
      ...summary,
    }
  }

  const overall = pairedMetricSummary(allPairs, normalizedOptions)
  const pairedResearch = researchRates(allPairs.map((pair) => pair.ablation))
  return {
    version: UI_IR_RESEARCH_PROTOCOL_VERSION,
    runCount: entries.length,
    pairCount: allPairs.length,
    clusterCount: allPairs.length,
    coverageRate: channels.length ? mean(channels.map((channel) => channelSummaries[channel].coverageRate)) : null,
    unavailableRate: channels.length ? mean(channels.map((channel) => channelSummaries[channel].unavailableRate)) : null,
    conditionalPassRate: pairedResearch.conditionalPassRate,
    criticalLossRate: allPairs.length ? allPairs.filter((pair) => Number(pair.ablation?.metrics?.criticalLossCount || 0) > 0).length / allPairs.length : null,
    falsePassRate: pairedResearch.falsePassRate,
    detectionRecall: pairedResearch.detectionRecall,
    unavailablePairCount: unavailablePairs.length,
    unavailablePairs,
    channels: channelSummaries,
    macro: overall.macro,
    confidenceIntervals: overall.confidenceIntervals,
  }
}
