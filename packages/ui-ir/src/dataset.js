import { aggregateEvidenceRuns, aggregatePairedEvidenceRuns, UI_IR_RESEARCH_PROTOCOL_VERSION } from "./protocol.js"

export const UI_IR_DATASET_VERSION = "1.0"
export const UI_IR_DATASET_SPLITS = Object.freeze(["development", "regression", "held-out"])
export const UI_IR_DATASET_PRIVACY_STATUSES = Object.freeze(["approved", "redacted"])
export const UI_IR_DATASET_ELIGIBILITY_STATUSES = Object.freeze(["eligible", "blocked"])
export const UI_IR_FAILURE_CATEGORIES = Object.freeze([
  "schema-gap",
  "projector-gap",
  "extractor-gap",
  "runtime-toolchain-gap",
  "input-data-gap",
])
const DEFAULT_ABLATION_CHANNELS = Object.freeze(["slots", "state", "events", "transitions", "bindings", "accessibility"])

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const clone = (value) => value == null || typeof value !== "object"
  ? value
  : typeof structuredClone === "function" ? structuredClone(value) : JSON.parse(JSON.stringify(value))

function normalizeEntry(entry = {}) {
  return {
    datasetVersion: UI_IR_DATASET_VERSION,
    caseId: String(entry.caseId || ""),
    family: String(entry.family || ""),
    target: String(entry.target || ""),
    split: String(entry.split || ""),
    sourcePath: entry.sourcePath == null ? "" : String(entry.sourcePath),
    expectedArtifactPath: entry.expectedArtifactPath == null ? null : String(entry.expectedArtifactPath),
    expectedWorkflowPath: entry.expectedWorkflowPath == null ? null : String(entry.expectedWorkflowPath),
    expectedScreenshotPath: entry.expectedScreenshotPath == null ? null : String(entry.expectedScreenshotPath),
    independentReferencePath: entry.independentReferencePath == null ? null : String(entry.independentReferencePath),
    referenceProvenance: clone(entry.referenceProvenance || null),
    activeChannels: Array.from(new Set((Array.isArray(entry.activeChannels) ? entry.activeChannels : []).map(String))),
    provenance: clone(entry.provenance || {}),
    license: clone(entry.license || {}),
    privacyStatus: String(entry.privacyStatus || "blocked"),
    eligibilityStatus: String(entry.eligibilityStatus || "eligible"),
  }
}

export function createDatasetManifest(entries = [], metadata = {}) {
  return {
    version: UI_IR_DATASET_VERSION,
    protocolVersion: UI_IR_RESEARCH_PROTOCOL_VERSION,
    kind: "ui-ir-dataset-manifest",
    name: String(metadata.name || "ui-ir-dataset"),
    generatedAt: metadata.generatedAt == null ? null : String(metadata.generatedAt),
    cases: (Array.isArray(entries) ? entries : []).map(normalizeEntry),
  }
}

export function validateDatasetManifest(manifest) {
  const issues = []
  if (!isRecord(manifest)) return { valid: false, issues: ["manifest must be an object"] }
  if (manifest.version !== UI_IR_DATASET_VERSION) issues.push("version must be " + UI_IR_DATASET_VERSION)
  if (manifest.kind !== "ui-ir-dataset-manifest") issues.push("kind must be ui-ir-dataset-manifest")
  if (!Array.isArray(manifest.cases)) return { valid: false, issues: [...issues, "cases must be an array"] }

  const seen = new Map()
  for (const [index, entry] of manifest.cases.entries()) {
    const path = "cases[" + index + "]"
    if (!isRecord(entry)) {
      issues.push(path + " must be an object")
      continue
    }
    if (entry.datasetVersion !== UI_IR_DATASET_VERSION) issues.push(path + ".datasetVersion is unsupported")
    if (typeof entry.caseId !== "string" || !entry.caseId) issues.push(path + ".caseId must be non-empty")
    if (seen.has(entry.caseId)) issues.push(path + ".caseId duplicates " + seen.get(entry.caseId))
    else seen.set(entry.caseId, path)
    for (const field of ["family", "target", "sourcePath"]) {
      if (typeof entry[field] !== "string" || !entry[field]) issues.push(path + "." + field + " must be non-empty")
    }
    if (!UI_IR_DATASET_SPLITS.includes(entry.split)) issues.push(path + ".split is invalid")
    if (!Array.isArray(entry.activeChannels)) issues.push(path + ".activeChannels must be an array")
    if (!isRecord(entry.provenance) || Object.keys(entry.provenance).length === 0) issues.push(path + ".provenance must be non-empty")
    else {
      for (const field of ["sourceTool", "sourceId", "importedAt"]) {
        if (typeof entry.provenance[field] !== "string" || !entry.provenance[field]) issues.push(path + ".provenance." + field + " must be non-empty")
      }
    }
    if (!isRecord(entry.license) || Object.keys(entry.license).length === 0) issues.push(path + ".license must be non-empty")
    if (!UI_IR_DATASET_PRIVACY_STATUSES.includes(entry.privacyStatus)) issues.push(path + ".privacyStatus must be approved or redacted")
    if (!UI_IR_DATASET_ELIGIBILITY_STATUSES.includes(entry.eligibilityStatus)) issues.push(path + ".eligibilityStatus must be eligible or blocked")
    if (entry.independentReferencePath != null) {
      if (typeof entry.independentReferencePath !== "string" || !entry.independentReferencePath) issues.push(path + ".independentReferencePath must be non-empty")
      if (!isRecord(entry.referenceProvenance) || !entry.referenceProvenance.sourceId || !entry.referenceProvenance.oracleMethod) {
        issues.push(path + ".referenceProvenance requires sourceId and oracleMethod")
      }
      if (/projector|self[- ]?generated|projection/i.test(String(entry.referenceProvenance?.oracleMethod || ""))) {
        issues.push(path + ".referenceProvenance.oracleMethod must be independent")
      }
    }
  }
  const regressionSources = new Map()
  for (const [index, entry] of manifest.cases.entries()) {
    if (entry?.split !== "regression") continue
    const keys = [entry?.sourcePath, entry?.provenance?.sourceId].filter(Boolean).map(String)
    for (const key of keys) regressionSources.set(key, "cases[" + index + "]")
  }
  for (const [index, entry] of manifest.cases.entries()) {
    if (entry?.split !== "held-out") continue
    const keys = [entry?.sourcePath, entry?.provenance?.sourceId].filter(Boolean).map(String)
    const duplicate = keys.find((key) => regressionSources.has(key))
    if (duplicate) issues.push("cases[" + index + "].held-out source overlaps regression " + regressionSources.get(duplicate) + " via " + duplicate)
  }
  return { valid: issues.length === 0, issues }
}

function groupBy(entries, key) {
  const groups = {}
  for (const entry of entries) {
    const value = entry?.[key]
    if (value == null || value === "") continue
    if (!groups[value]) groups[value] = []
    groups[value].push(entry)
  }
  return groups
}

function aggregateGroup(runs, options) {
  return aggregateEvidenceRuns(runs, options)
}

export function classifyEvidenceRun(run) {
  if (UI_IR_FAILURE_CATEGORIES.includes(run?.failureCategory)) return run.failureCategory
  if (run?.inputValidation?.valid === false || run?.datasetValidation?.valid === false) return "input-data-gap"
  if (run?.declarationVerdict === "fail") return "schema-gap"
  if (run?.artifactVerdict === "fail") return "projector-gap"
  if (run?.extractionStatus === "fail") return "extractor-gap"
  if (run?.runtimeVerdict?.status === "unavailable" || ["compileSuccess", "renderSuccess", "visualStatus", "accessibility", "provenanceIntegrity"].some((field) => run?.metrics?.[field] === "unavailable")) return "runtime-toolchain-gap"
  return null
}

export function summarizeDatasetEvidence(manifest, runs = [], options = {}) {
  const validation = validateDatasetManifest(manifest)
  if (!validation.valid) throw new Error("invalid dataset manifest: " + validation.issues.join(", "))
  const entries = Array.isArray(runs) ? runs : []
  const index = new Map(manifest.cases.map((entry) => [entry.caseId, entry]))
  const eligibleCaseIds = new Set(manifest.cases.filter((entry) => entry.eligibilityStatus !== "blocked").map((entry) => entry.caseId))
  const normalized = entries.filter((run) => run?.ablationChannel !== "not-applicable" && (!run?.caseId || eligibleCaseIds.has(run.caseId))).map((run) => ({
    ...run,
    family: run.family || index.get(run.caseId)?.family || "unknown",
    target: run.target || index.get(run.caseId)?.target || "unknown",
    split: run.split || index.get(run.caseId)?.split || "unknown",
    ablationChannel: run.ablationChannel || index.get(run.caseId)?.provenance?.ablationChannel || null,
    baseCaseId: run.baseCaseId || index.get(run.caseId)?.provenance?.baseCaseId || null,
    failureCategory: classifyEvidenceRun(run),
  }))
  const aggregate = (items) => aggregateGroup(items, options)
  const failureAttribution = Object.fromEntries(UI_IR_FAILURE_CATEGORIES.map((category) => [category, normalized.filter((run) => run.failureCategory === category).length]))
  return {
    version: UI_IR_DATASET_VERSION,
    protocolVersion: UI_IR_RESEARCH_PROTOCOL_VERSION,
    datasetName: manifest.name,
    overall: aggregate(normalized),
    family: Object.fromEntries(Object.entries(groupBy(normalized, "family")).map(([key, value]) => [key, aggregate(value)])),
    target: Object.fromEntries(Object.entries(groupBy(normalized, "target")).map(([key, value]) => [key, aggregate(value)])),
    split: Object.fromEntries(Object.entries(groupBy(normalized, "split")).map(([key, value]) => [key, aggregate(value)])),
    ablation: Object.fromEntries(Object.entries(groupBy(normalized.filter((run) => run.ablationChannel), "ablationChannel")).map(([key, value]) => [key, aggregate(value)])),
    paired: aggregatePairedEvidenceRuns(normalized, {
      ...options,
      ablationChannels: options.ablationChannels || DEFAULT_ABLATION_CHANNELS,
    }),
    failureAttribution,
    excludedCases: manifest.cases.filter((entry) => entry.eligibilityStatus === "blocked").map((entry) => entry.caseId),
    notApplicableCases: manifest.cases.filter((entry) => entry.provenance?.ablationChannel === "not-applicable").map((entry) => entry.caseId),
  }
}

export async function runDatasetExperiment(manifest, options = {}) {
  const validation = validateDatasetManifest(manifest)
  if (!validation.valid) throw new Error("invalid dataset manifest: " + validation.issues.join(", "))
  if (typeof options.runCase !== "function") throw new Error("runCase callback is required")
  const runs = []
  const excludedCases = manifest.cases.filter((entry) => entry.eligibilityStatus === "blocked").map((entry) => entry.caseId)
  const notApplicableCases = manifest.cases.filter((entry) => entry.provenance?.ablationChannel === "not-applicable").map((entry) => entry.caseId)
  for (const entry of manifest.cases.filter((candidate) => candidate.eligibilityStatus !== "blocked" && !notApplicableCases.includes(candidate.caseId))) {
    const run = await options.runCase(entry)
    if (run && typeof run === "object") runs.push({
      ...run,
      caseId: run.caseId || entry.caseId,
      baseCaseId: run.baseCaseId || entry.provenance?.baseCaseId || null,
      family: run.family || entry.family,
      target: run.target || entry.target,
      split: run.split || entry.split,
      ablationChannel: run.ablationChannel || entry.provenance?.ablationChannel || null,
    })
  }
  const summary = summarizeDatasetEvidence(manifest, runs, options)
  return {
    version: UI_IR_DATASET_VERSION,
    manifest,
    runs,
    excludedCases,
    notApplicableCases,
    summary,
    paired: summary.paired,
    markdown: renderDatasetSummaryMarkdown(summary),
  }
}

export function renderDatasetSummaryMarkdown(summary) {
  const lines = [
    "# UI-IR Dataset Summary",
    "",
    "- Dataset: " + String(summary?.datasetName || "ui-ir-dataset"),
    "- Protocol: " + String(summary?.protocolVersion || UI_IR_RESEARCH_PROTOCOL_VERSION),
    "- Runs: " + String(summary?.overall?.runCount || 0),
    "",
    "## Overall",
    "",
    "| Group | Runs | Critical loss rate | Unavailable rate |",
    "| --- | ---: | ---: | ---: |",
    "| overall | " + String(summary?.overall?.runCount || 0) + " | " + String(summary?.overall?.criticalLossRate ?? "n/a") + " | " + String(summary?.overall?.unavailableRate ?? "n/a") + " |",
    "",
    "## Paired Ablation",
    "",
    "| Channel | Pairs | Usable | Unavailable | Delta retention | Delta behavior |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ]
  for (const [channel, value] of Object.entries(summary?.paired?.channels || {})) {
    lines.push("| " + channel + " | " + String(value.pairCount || 0) + " | " + String(value.usablePairCount || 0) + " | " + String(value.unavailablePairCount || 0) + " | " + String(value.macro?.delta?.channelRetentionRate ?? "n/a") + " | " + String(value.macro?.delta?.behaviorScenarioPassRate ?? "n/a") + " |")
  }
  lines.push("", "## Failure Attribution", "", "| Category | Runs |", "| --- | ---: |")
  for (const [category, count] of Object.entries(summary?.failureAttribution || {})) lines.push("| " + category + " | " + String(count) + " |")
  if (summary?.mutationSummary) {
    const mutation = summary.mutationSummary
    lines.push(
      "",
      "## Mutation Detection",
      "",
      "| Metric | Value |",
      "| --- | ---: |",
      "| mutations | " + String(mutation.mutationCount ?? "n/a") + " |",
      "| detection recall | " + String(mutation.detectionRecall ?? "n/a") + " |",
      "| false-pass rate | " + String(mutation.falsePassRate ?? "n/a") + " |",
    )
  }
  for (const [name, groups] of [["Family", summary?.family], ["Target", summary?.target], ["Split", summary?.split], ["Ablation", summary?.ablation]]) {
    lines.push("", "## " + name, "", "| Group | Runs | Critical loss rate |", "| --- | ---: | ---: |")
    for (const [key, value] of Object.entries(groups || {})) lines.push("| " + key + " | " + String(value.runCount || 0) + " | " + String(value.criticalLossRate ?? "n/a") + " |")
  }
  return lines.join("\n") + "\n"
}
