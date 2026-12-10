import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createWebResearchCases, createWebResearchWorkflow } from "../../packages/ui-ir/src/benchmarks.js"
import { runWebEvidenceCase } from "../../packages/ui-ir/src/web-evidence.js"
import {
  WEB_MUTATION_KINDS,
  evaluateMutationDetection,
  runMutationBattery,
} from "../../packages/ui-ir/src/robustness.js"
import { projectUiIrWithEvidence } from "../../packages/ui-ir/src/evidence.js"
import { writeEvidenceArchive } from "../../src/ui-ir/research-archive.js"

export const WEB_MUTATION_RUNNER_VERSION = "1.1"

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

function normalizeEvidenceResult(result) {
  const reportLosses = Array.isArray(result?.report?.losses) ? result.report.losses : []
  const runtimeLosses = Array.isArray(result?.evidenceRun?.losses) ? result.evidenceRun.losses : []
  const channels = { ...(result?.evidenceRun?.channels || result?.report?.channels || {}) }
  for (const [channel, value] of Object.entries(result?.workflow?.channels || {})) {
    const workflowStatus = typeof value === "object" ? value?.status : value
    if (workflowStatus === "fail") channels[channel] = "fail"
    else if (!(channel in channels)) channels[channel] = workflowStatus
  }
  return {
    status: result?.evidenceRun?.status || result?.report?.verdict || result?.status || "inconclusive",
    losses: [...reportLosses, ...runtimeLosses, ...(Array.isArray(result?.workflow?.losses) ? result.workflow.losses : [])],
    channels,
    metrics: result?.metrics || result?.evidenceRun?.metrics || {},
  }
}

async function referenceForEntry(entry, options) {
  const referencePath = entry?.expectedScreenshotPath
  if (!referencePath) return null
  try {
    return await readFile(path.resolve(options.baseDir || process.cwd(), referencePath))
  }
  catch {
    return null
  }
}

async function archiveMutationResult(result, benchmarkCase, mutation, archiveRootDir) {
  if (!archiveRootDir || !result?.manifest || !result?.evidenceRun || !result?.metrics) return null
  const visualArtifacts = result.visual?.artifacts || {}
  const artifacts = [
    { kind: "source-ui-ir", filename: "source-ui-ir.json", mime: "application/json", text: JSON.stringify(benchmarkCase.sourceDoc || {}, null, 2) },
    { kind: "projected-artifact", filename: "projected-artifact.html", mime: "text/html", text: result.projection?.artifact || benchmarkCase.artifact || "" },
    { kind: "mutation", filename: "mutation.json", mime: "application/json", text: JSON.stringify(mutation, null, 2) },
    { kind: "workflow-observation", filename: "workflow-observation.json", mime: "application/json", text: JSON.stringify(result.workflow || {}, null, 2) },
    { kind: "runtime-observation", filename: "runtime-observation.json", mime: "application/json", text: JSON.stringify(result.evidenceRun.evidence?.runtime || {}, null, 2) },
    { kind: "verification-report", filename: "verification-report.json", mime: "application/json", text: JSON.stringify(result.report || {}, null, 2) },
  ]
  if (visualArtifacts.actualPngBase64) artifacts.push({ kind: "visual-actual", filename: "visual-actual.png", mime: "image/png", data: visualArtifacts.actualPngBase64, encoding: "base64" })
  if (visualArtifacts.referencePngBase64) artifacts.push({ kind: "visual-reference", filename: "visual-reference.png", mime: "image/png", data: visualArtifacts.referencePngBase64, encoding: "base64" })
  if (visualArtifacts.diffPngBase64) artifacts.push({ kind: "visual-diff", filename: "visual-diff.png", mime: "image/png", data: visualArtifacts.diffPngBase64, encoding: "base64" })
  return writeEvidenceArchive({
    manifest: result.manifest,
    evidenceRun: result.evidenceRun,
    metrics: result.metrics,
    environment: result.evidenceRun.evidence?.environment,
    artifacts,
  }, { rootDir: archiveRootDir })
}

export async function runWebMutationExperiment({
  manifest,
  cases = [],
  mutations = WEB_MUTATION_KINDS.map((kind) => ({ kind })),
  runEvidence = runWebEvidenceCase,
  archiveRootDir = null,
  baseDir = process.cwd(),
  options = {},
} = {}) {
  const caseMap = sourceCaseMap(cases)
  const eligible = eligibleEntries(manifest)
    .map((entry) => ({ entry, spec: caseMap.get(entry.caseId) }))
    .filter(({ spec }) => spec?.sourceDoc)
  const benchmarkCases = []
  for (const { entry, spec } of eligible) {
    const artifact = spec.projectedCode || projectUiIrWithEvidence(spec.sourceDoc, "web", { traceable: true, runtime: "workflow" }).artifact
    const workflow = options.oracle === "external" && (entry.family || spec.family) === "interactive-form"
      ? createWebResearchWorkflow("interactive-form", { oracle: "external" })
      : spec.workflow || { steps: [], assertions: [] }
    benchmarkCases.push({
      ...spec,
      caseId: entry.caseId,
      family: entry.family || spec.family,
      activeChannels: entry.activeChannels || spec.activeChannels,
      artifact,
      referencePng: await referenceForEntry(entry, { baseDir }),
      observableChannels: Array.from(new Set((workflow.assertions || []).map((assertion) => assertion.channel))),
    })
  }
  const summary = await runMutationBattery({
    cases: benchmarkCases,
    mutations,
    bootstrapSamples: options.bootstrapSamples,
    seed: options.seed,
    confidence: options.confidence,
    runCase: async ({ case: benchmarkCase, artifact, mutation }) => {
      const mutationCaseId = benchmarkCase.caseId + ".mutation." + mutation.kind
      const oracle = options.oracle || "runtime-hook"
      const workflow = oracle === "external" && benchmarkCase.family === "interactive-form"
        ? createWebResearchWorkflow(benchmarkCase.family, { oracle })
        : benchmarkCase.workflow || { steps: [], assertions: [] }
      const result = await runEvidence(benchmarkCase.sourceDoc, workflow, {
        ...options,
        oracle,
        caseId: mutationCaseId,
        family: benchmarkCase.family,
        projectedArtifact: artifact,
        expectedPng: benchmarkCase.referencePng,
        requiredRuntimeChannels: options.requiredRuntimeChannels,
      })
      const normalized = normalizeEvidenceResult(result)
      const expectedMutation = { ...mutation, expected: true, baseCaseId: benchmarkCase.caseId }
      const detection = evaluateMutationDetection({ mutation: expectedMutation, result: normalized })
      const archive = await archiveMutationResult(result, benchmarkCase, { ...expectedMutation, detection }, archiveRootDir)
      return {
        ...normalized,
        mutation: expectedMutation,
        detection,
        archive: archive ? { directory: archive.directory, manifestPath: archive.manifestPath } : null,
      }
    },
  })
  return {
    version: WEB_MUTATION_RUNNER_VERSION,
    datasetVersion: manifest?.version || manifest?.datasetVersion || null,
    eligibleCaseCount: benchmarkCases.length,
    skippedCaseIds: eligible.filter(({ spec }) => !spec?.sourceDoc).map(({ entry }) => entry.caseId),
    mutationKinds: mutations.map((mutation) => mutation.kind),
    ...summary,
    entries: summary.entries.map((entry) => ({
      ...entry,
      archive: entry.result?.archive || null,
    })),
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const manifestPath = args.manifest || "docs/research/datasets/ui-ir-v1/manifest.json"
  const manifest = await readJson(manifestPath, "manifest")
  const cases = args.cases
    ? await readJson(args.cases, "cases")
    : [...createWebResearchCases({})]
  const summary = await runWebMutationExperiment({
    manifest,
    cases,
    archiveRootDir: args.archive || null,
    baseDir: process.cwd(),
    options: {
      oracle: args.oracle || "runtime-hook",
      bootstrapSamples: args.bootstrapSamples ? Number(args.bootstrapSamples) : undefined,
      seed: args.seed || undefined,
      confidence: args.confidence ? Number(args.confidence) : undefined,
    },
  })
  if (args.output) {
    const outputPath = path.resolve(String(args.output))
    await mkdir(path.dirname(outputPath), { recursive: true })
    await writeFile(outputPath, JSON.stringify(summary, null, 2) + "\n", "utf8")
  }
  else process.stdout.write(JSON.stringify(summary, null, 2) + "\n")
  return summary
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ""
if (invokedPath && invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(String(error?.message || error) + "\n")
    process.exitCode = 1
  })
}
