import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { bootstrapMeanConfidenceInterval } from "../../packages/ui-ir/src/protocol.js"
import { collectUiIrNodes } from "../../packages/ui-ir/src/semantic.js"
import { createWebResearchCases } from "../../packages/ui-ir/src/benchmarks.js"
import { runWebEvidenceCase } from "../../packages/ui-ir/src/web-evidence.js"
import { applyWebMutation, evaluateMutationDetection } from "../../packages/ui-ir/src/robustness.js"
import { renderWebHtml } from "../../packages/ui-ir/src/research-export.js"
import { writeEvidenceArchive } from "../../src/ui-ir/research-archive.js"

export const R31_EXPERIMENT_VERSION = "1.2"
export const R31_CONTENT_MUTATION_TEXT = "__UI_IR_R3_1_MUTATED__"
export const R31_DEFAULT_OUTPUT_ROOT = "outputs/research-robustness-r3.1-content-observable-v1.2"

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    if (!value.startsWith("--")) continue
    const key = value.slice(2)
    args[key] = argv[index + 1]?.startsWith("--") || argv[index + 1] == null ? true : argv[++index]
  }
  return args
}

async function readJson(filePath, label) {
  if (!filePath) throw new Error("--" + label + " is required")
  return JSON.parse(await readFile(path.resolve(String(filePath)), "utf8"))
}

function eligibleEntries(manifest) {
  return (Array.isArray(manifest?.cases) ? manifest.cases : []).filter((entry) => (
    entry?.target === "web"
    && entry?.eligibilityStatus !== "blocked"
    && entry?.provenance?.ablationChannel == null
  ))
}

function sourceCaseMap(cases) {
  return cases instanceof Map
    ? cases
    : new Map((Array.isArray(cases) ? cases : []).map((value) => [value.caseId, value]))
}

function contentText(node) {
  return String(node?.props?.content ?? node?.text ?? "")
}

function isContentNode(node) {
  return node?.kind === "Content"
    || node?.legacyType === "Text"
    || node?.type === "Text"
}

export function createR31Document(document) {
  const next = clone(document || {})
  const capabilities = isRecord(next.capabilities) ? next.capabilities : {}
  const web = Array.isArray(capabilities.web) ? capabilities.web : []
  next.capabilities = { ...capabilities, web: Array.from(new Set([...web, "slots"])) }
  return next
}

export function resolveVisibleContentTarget(document) {
  const records = collectUiIrNodes(document?.screen)
  const record = records.find((entry) => isContentNode(entry.node) && contentText(entry.node).trim() !== "")
  if (!record?.node?.id) {
    return { status: "unavailable", reason: "no non-empty Content node was found" }
  }
  return {
    status: "resolved",
    nodeId: String(record.node.id),
    text: contentText(record.node),
    path: record.path,
    slot: record.slot ?? null,
  }
}

function escapeSelectorValue(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')
}

export function createR31ContentWorkflow(target) {
  if (!target || target.status !== "resolved") return { steps: [], assertions: [] }
  const selector = '[data-ui-ir-id="' + escapeSelectorValue(target.nodeId) + '"]'
  return {
    steps: [],
    assertions: [{
      id: "content-visible",
      channel: "content",
      observable: { type: "text", selector },
      expected: target.text,
    }],
  }
}

function normalizeEvidenceResult(result) {
  const reportLosses = Array.isArray(result?.report?.losses) ? result.report.losses : []
  const runtimeLosses = Array.isArray(result?.evidenceRun?.losses) ? result.evidenceRun.losses : []
  const workflowLosses = Array.isArray(result?.workflow?.losses) ? result.workflow.losses : []
  const channels = {}
  for (const [channel, value] of Object.entries(result?.report?.channels || {})) {
    channels[channel] = typeof value === "object" ? value?.status : value
  }
  for (const [channel, value] of Object.entries(result?.evidenceRun?.channels || {})) {
    channels[channel] = typeof value === "object" ? value?.status : value
  }
  for (const [channel, value] of Object.entries(result?.workflow?.channels || {})) {
    const status = typeof value === "object" ? value?.status : value
    if (status) channels[channel] = status
  }
  return {
    status: result?.evidenceRun?.status || result?.report?.verdict || result?.status || "unavailable",
    channels,
    losses: [...reportLosses, ...runtimeLosses, ...workflowLosses],
    workflow: result?.workflow || {},
    evidenceRun: result?.evidenceRun || {},
    report: result?.report || {},
  }
}

function contentAssertion(result) {
  for (const scenario of Array.isArray(result?.workflow?.scenarios) ? result.workflow.scenarios : []) {
    const assertion = (Array.isArray(scenario.assertions) ? scenario.assertions : []).find((item) => item.channel === "content")
    if (assertion) return assertion
  }
  return null
}

function lossKey(loss) {
  return String(loss?.channel || loss?.field || loss?.path || "")
}

function slotsLosses(result) {
  return result.losses.filter((loss) => /(^|[.:])slots($|[.:])/.test(lossKey(loss)))
}

function summarizeObservation(result) {
  const normalized = normalizeEvidenceResult(result)
  return {
    status: normalized.status,
    channels: normalized.channels,
    workflowStatus: normalized.workflow?.status || "unavailable",
    workflowChannels: normalized.workflow?.channels || {},
    browserAvailable: normalized.workflow?.evidence?.browserAvailable === true,
    contentAssertion: contentAssertion(normalized),
    losses: normalized.losses,
  }
}

function collateralLosses(result) {
  const normalized = normalizeEvidenceResult(result)
  const slotLossList = slotsLosses(normalized)
  const seen = new Set()
  const other = normalized.losses.filter((loss) => {
    if (lossKey(loss) === "content" || slotLossList.includes(loss)) return false
    const key = JSON.stringify(loss)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { slots: slotLossList, other }
}

function attributionFor({ target, mutation, baseline, mutated, detection }) {
  const baselineContent = baseline.contentAssertion
  const mutatedContent = mutated.contentAssertion
  const browserAvailable = baseline.browserAvailable && mutated.browserAvailable
  const slotLosses = slotsLosses(mutated)
  const contentObserved = baselineContent?.passed === true
    && mutatedContent?.passed === false
    && mutated.channels.content === "fail"
  const mutationApplied = mutation.applied === true
  const targetResolved = target.status === "resolved"
  let contentAttribution = "inconclusive"
  if (!browserAvailable) contentAttribution = "unavailable"
  else if (targetResolved && mutationApplied && slotLosses.length === 0 && contentObserved) contentAttribution = "confirmed"
  return {
    mutationApplication: !targetResolved ? "unavailable" : mutationApplied ? "confirmed" : "repair-failure",
    contentChannelAttribution: contentAttribution,
    slotsCollateralLoss: !browserAvailable ? "unavailable" : slotLosses.length ? "observed" : "absent",
    runtimeWorkflowEvidence: browserAvailable && baselineContent?.passed === true && mutatedContent ? "sufficient" : "insufficient",
    detection: detection.detected ? "detected" : detection.falsePass ? "false-pass" : detection.falseFail ? "false-fail" : "not-detected",
  }
}

async function archiveMutationResult(result, benchmarkCase, mutation, archiveRootDir) {
  if (!archiveRootDir || !result?.manifest || !result?.evidenceRun || !result?.metrics) return null
  const artifacts = [
    { kind: "source-ui-ir", filename: "source-ui-ir.json", mime: "application/json", text: JSON.stringify(benchmarkCase.sourceDoc || {}, null, 2) },
    { kind: "projected-artifact", filename: "projected-artifact.html", mime: "text/html", text: result.projection?.artifact || "" },
    { kind: "mutation", filename: "mutation.json", mime: "application/json", text: JSON.stringify(mutation, null, 2) },
    { kind: "workflow-observation", filename: "workflow-observation.json", mime: "application/json", text: JSON.stringify(result.workflow || {}, null, 2) },
    { kind: "runtime-observation", filename: "runtime-observation.json", mime: "application/json", text: JSON.stringify(result.evidenceRun.evidence?.runtime || {}, null, 2) },
    { kind: "verification-report", filename: "verification-report.json", mime: "application/json", text: JSON.stringify(result.report || {}, null, 2) },
  ]
  return writeEvidenceArchive({
    manifest: result.manifest,
    evidenceRun: result.evidenceRun,
    metrics: result.metrics,
    environment: result.evidenceRun.evidence?.environment,
    artifacts,
  }, { rootDir: archiveRootDir })
}

function clusterSummary(entries, options = {}) {
  const clusters = new Map()
  for (const entry of entries) {
    const id = String(entry.baseCaseId || entry.caseId)
    if (!clusters.has(id)) clusters.set(id, [])
    clusters.get(id).push(entry)
  }
  const rates = (predicate) => Array.from(clusters.values()).map((cluster) => {
    const applicable = cluster.filter((entry) => !entry.detection.notApplicable)
    return applicable.length ? applicable.filter(predicate).length / applicable.length : null
  }).filter((value) => value != null)
  const bootstrap = (field, values) => bootstrapMeanConfidenceInterval(values, {
    samples: options.bootstrapSamples,
    seed: String(options.seed || "ui-ir-r3.1-content-observable") + ":" + field,
    confidence: options.confidence,
  })
  const detectionRates = rates((entry) => entry.detection.detected)
  const falsePassRates = rates((entry) => entry.detection.falsePass)
  const falseFailRates = rates((entry) => entry.detection.falseFail)
  return {
    clusterCount: clusters.size,
    bootstrap: {
      unit: "baseCaseId",
      seed: String(options.seed || "ui-ir-r3.1-content-observable"),
      samples: Math.max(1, Math.floor(options.bootstrapSamples ?? 256)),
      confidence: options.confidence ?? 0.95,
    },
    detectionRecall: detectionRates.length ? detectionRates.reduce((sum, value) => sum + value, 0) / detectionRates.length : null,
    falsePassRate: falsePassRates.length ? falsePassRates.reduce((sum, value) => sum + value, 0) / falsePassRates.length : null,
    falseFailRate: falseFailRates.length ? falseFailRates.reduce((sum, value) => sum + value, 0) / falseFailRates.length : null,
    confidenceIntervals: {
      detectionRecall: bootstrap("detectionRecall", detectionRates),
      falsePassRate: bootstrap("falsePassRate", falsePassRates),
      falseFailRate: bootstrap("falseFailRate", falseFailRates),
    },
  }
}

export async function runR31ContentExperiment({
  manifest,
  cases = [],
  runEvidence = runWebEvidenceCase,
  outputRoot = R31_DEFAULT_OUTPUT_ROOT,
  baseDir = process.cwd(),
  options = {},
} = {}) {
  const caseMap = sourceCaseMap(cases)
  const eligible = eligibleEntries(manifest)
    .map((entry) => ({ entry, spec: caseMap.get(entry.caseId) }))
    .filter(({ spec }) => spec?.sourceDoc)
  const expectedCaseIds = new Set([...createWebResearchCases({})].map((entry) => entry.caseId))
  const actualCaseIds = eligible.map(({ entry }) => entry.caseId)
  const actualCaseIdSet = new Set(actualCaseIds)
  const caseSetMatches = eligible.length === 12
    && actualCaseIdSet.size === 12
    && [...expectedCaseIds].every((caseId) => actualCaseIdSet.has(caseId))
  if (!caseSetMatches) throw new Error("R3.1 requires exactly 12 eligible Web cases from the registered benchmark set")
  const archiveRootDir = path.resolve(outputRoot, "mutations")
  await mkdir(path.dirname(archiveRootDir), { recursive: true })
  try {
    await mkdir(archiveRootDir)
  } catch (error) {
    if (error?.code === "EEXIST") throw new Error("refusing to overwrite existing R3.1 mutation archive: " + archiveRootDir)
    throw error
  }
  const entries = []

  for (const { entry, spec } of eligible) {
    const document = createR31Document(spec.sourceDoc)
    const artifact = renderWebHtml(document, { traceable: true, runtime: "workflow", renderSlots: true })
    const target = resolveVisibleContentTarget(document)
    const workflow = createR31ContentWorkflow(target)
    const baseCaseId = spec.baseCaseId || entry.caseId
    if (target.status !== "resolved") {
      const mutation = { kind: "text", expectedChannel: "content", expected: true, applied: false, baseCaseId, notApplicableReason: target.reason }
      entries.push({ caseId: entry.caseId, baseCaseId, mutation, detection: evaluateMutationDetection({ mutation, result: { status: "not-applicable" } }), targetResolution: target, attribution: { contentChannelAttribution: "unavailable" } })
      continue
    }

    const baselineResult = await runEvidence(document, workflow, {
      ...options,
      oracle: "external",
      caseId: entry.caseId + ".r3.1.baseline",
      family: entry.family || spec.family,
      projectedArtifact: artifact,
      baseDir,
    })
    const baseline = summarizeObservation(baselineResult)
    const mutationInput = { kind: "text", expectedChannel: "content", uiIrId: target.nodeId, replacement: R31_CONTENT_MUTATION_TEXT, expected: true, baseCaseId }
    const applied = applyWebMutation(artifact, mutationInput)
    const mutatedResult = await runEvidence(document, workflow, {
      ...options,
      oracle: "external",
      caseId: entry.caseId + ".mutation.text",
      family: entry.family || spec.family,
      projectedArtifact: applied.artifact,
      baseDir,
    })
    const mutated = summarizeObservation(mutatedResult)
    const detection = evaluateMutationDetection({ mutation: applied.mutation, result: normalizeEvidenceResult(mutatedResult) })
    const attribution = attributionFor({ target, mutation: applied.mutation, baseline, mutated, detection })
    const mutation = {
      ...applied.mutation,
      experimentVersion: R31_EXPERIMENT_VERSION,
      targetResolution: target,
      mutationApplication: attribution.mutationApplication,
      contentOracle: {
        type: "external-observable",
        selector: workflow.assertions[0]?.observable?.selector || null,
        baseline: baseline.contentAssertion,
        mutated: mutated.contentAssertion,
      },
      collateralLosses: collateralLosses(mutatedResult),
      attribution,
      detection,
    }
    const archive = await archiveMutationResult(mutatedResult, { ...spec, sourceDoc: document }, mutation, archiveRootDir)
    entries.push({
      caseId: entry.caseId,
      baseCaseId,
      mutation,
      detection,
      targetResolution: target,
      baseline,
      mutated,
      attribution,
      archive: archive ? { directory: archive.directory, manifestPath: archive.manifestPath } : null,
    })
  }

  const applicableEntries = entries.filter((entry) => !entry.detection.notApplicable)
  const attributionCounts = {}
  for (const entry of entries) {
    const key = entry.attribution?.contentChannelAttribution || "unknown"
    attributionCounts[key] = (attributionCounts[key] || 0) + 1
  }
  const summary = clusterSummary(entries, options)
  return {
    experimentVersion: R31_EXPERIMENT_VERSION,
    experiment: "r3.1-content-observable",
    status: entries.length === eligible.length ? "completed" : "partial",
    experimentVerdict: attributionCounts.confirmed === entries.length ? "measurement-repair-confirmed" : attributionCounts.unavailable ? "unavailable" : "inconclusive",
    caseCount: new Set(entries.map((entry) => entry.caseId)).size,
    mutationCount: entries.length,
    applicableMutationCount: applicableEntries.length,
    notApplicableCount: entries.length - applicableEntries.length,
    detectedCount: applicableEntries.filter((entry) => entry.detection.detected).length,
    falsePassCount: applicableEntries.filter((entry) => entry.detection.falsePass).length,
    falseFailCount: applicableEntries.filter((entry) => entry.detection.falseFail).length,
    attributionCounts,
    ...summary,
    entries,
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const manifestPath = args.manifest || "docs/research/datasets/ui-ir-v1/manifest.json"
  const outputRoot = path.resolve(String(args.output || R31_DEFAULT_OUTPUT_ROOT))
  const manifest = await readJson(manifestPath, "manifest")
  const cases = args.cases ? await readJson(args.cases, "cases") : [...createWebResearchCases({})]
  const summary = await runR31ContentExperiment({
    manifest,
    cases,
    outputRoot,
    baseDir: process.cwd(),
    options: {
      bootstrapSamples: args.bootstrapSamples ? Number(args.bootstrapSamples) : 256,
      seed: args.seed || "ui-ir-r3.1-content-observable",
      confidence: args.confidence ? Number(args.confidence) : 0.95,
    },
  })
  await mkdir(outputRoot, { recursive: true })
  const experimentManifest = {
    version: R31_EXPERIMENT_VERSION,
    experiment: "r3.1-content-observable",
    parentExperiment: "research-robustness-v1.1",
    target: "web",
    scope: "12 eligible Web cases, content-only text mutations",
    oracle: "external-observable visible DOM text assertion",
    projection: "slot-aware Web research projection",
    mutation: { kind: "text", expectedChannel: "content", target: "source Content node uiIrId" },
    historicalOutputsReadOnly: true,
    summaryPath: "run-summary.json",
  }
  await writeFile(path.join(outputRoot, "experiment-manifest.json"), JSON.stringify(experimentManifest, null, 2) + "\n", "utf8")
  await writeFile(path.join(outputRoot, "run-summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf8")
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n")
  return summary
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ""
if (invokedPath && invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(String(error?.stack || error?.message || error) + "\n")
    process.exitCode = 1
  })
}
