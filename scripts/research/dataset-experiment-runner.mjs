import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { renderDatasetSummaryMarkdown, runDatasetExperiment, summarizeDatasetEvidence, validateDatasetManifest } from "../../packages/ui-ir/src/dataset.js"
import { runWebEvidenceCase } from "../../packages/ui-ir/src/web-evidence.js"
import { writeEvidenceArchive } from "../../src/ui-ir/research-archive.js"
import { createWebResearchAblationCases, createWebResearchCases } from "../../packages/ui-ir/src/benchmarks.js"
import { runWebMutationExperiment } from "./web-mutation-runner.mjs"

export const DATASET_RUNNER_VERSION = "1.0"

function unavailableWebRun(entry, reason) {
  return {
    caseId: entry.caseId,
    baseCaseId: entry.provenance?.baseCaseId || null,
    ablationChannel: entry.provenance?.ablationChannel || null,
    family: entry.family,
    target: entry.target,
    split: entry.split,
    status: "inconclusive",
    runtimeVerdict: { status: "unavailable", reason },
    metrics: {
      compileSuccess: "unavailable",
      renderSuccess: "unavailable",
      channelRetentionRate: null,
      behaviorScenarioPassRate: null,
      visualStatus: "unavailable",
      visualPixelDiffRate: null,
      criticalLossCount: 0,
      accessibility: "unavailable",
      provenanceIntegrity: "unavailable",
    },
  }
}

export async function runWebDatasetExperiment({ manifest, cases = [], runEvidence = runWebEvidenceCase, expectedPngByCaseId = {}, options = {} } = {}) {
  const caseMap = cases instanceof Map
    ? cases
    : new Map((Array.isArray(cases) ? cases : []).map((value) => [value.caseId, value]))
  const evidenceArchives = []
  const result = await runDatasetExperiment(manifest, {
    ...options,
    runCase: async (entry) => {
      const spec = caseMap.get(entry.caseId)
      if (!spec?.sourceDoc) return unavailableWebRun(entry, "Web case source document is unavailable")
      const workflow = spec.workflow || { steps: [], assertions: [] }
      const expectedPng = expectedPngByCaseId instanceof Map
        ? expectedPngByCaseId.get(entry.caseId)
        : expectedPngByCaseId?.[entry.caseId]
      const result = await runEvidence(spec.sourceDoc, workflow, {
        ...options,
        caseId: entry.caseId,
        family: entry.family,
        expectedPng: expectedPng || null,
      })
      if (options.evidenceArchiveRootDir && result?.manifest && result?.evidenceRun && result?.metrics) {
        const visual = result.visual || {}
        const artifacts = [
          { kind: "source-ui-ir", filename: "source-ui-ir.json", mime: "application/json", text: JSON.stringify(spec.sourceDoc, null, 2) },
          { kind: "projected-artifact", filename: "projected-artifact.html", mime: "text/html", text: result.projection?.artifact || "" },
          { kind: "workflow-observation", filename: "workflow-observation.json", mime: "application/json", text: JSON.stringify(result.workflow || {}, null, 2) },
          { kind: "runtime-observation", filename: "runtime-observation.json", mime: "application/json", text: JSON.stringify(result.evidenceRun.evidence?.runtime || {}, null, 2) },
          { kind: "verification-report", filename: "verification-report.json", mime: "application/json", text: JSON.stringify(result.report || {}, null, 2) },
        ]
        if (visual.artifacts?.actualPngBase64) artifacts.push({ kind: "visual-actual", filename: "visual-actual.png", mime: "image/png", data: visual.artifacts.actualPngBase64, encoding: "base64" })
        if (visual.artifacts?.referencePngBase64) artifacts.push({ kind: "visual-reference", filename: "visual-reference.png", mime: "image/png", data: visual.artifacts.referencePngBase64, encoding: "base64" })
        if (visual.artifacts?.diffPngBase64) artifacts.push({ kind: "visual-diff", filename: "visual-diff.png", mime: "image/png", data: visual.artifacts.diffPngBase64, encoding: "base64" })
        evidenceArchives.push(await writeEvidenceArchive({ manifest: result.manifest, evidenceRun: result.evidenceRun, metrics: result.metrics, environment: result.evidenceRun.evidence?.environment, artifacts }, { rootDir: options.evidenceArchiveRootDir }))
      }
      const evidenceRun = result?.evidenceRun || result
      return {
        ...evidenceRun,
        caseId: entry.caseId,
        baseCaseId: entry.provenance?.baseCaseId || evidenceRun?.baseCaseId || null,
        ablationChannel: entry.provenance?.ablationChannel || evidenceRun?.ablationChannel || null,
        family: entry.family,
        target: entry.target,
        split: entry.split,
        metrics: result?.metrics || evidenceRun?.metrics || {},
      }
    },
  })
  return { ...result, evidenceArchives }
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

export async function writeDatasetArchive(input, options = {}) {
  const manifest = input?.manifest
  const runs = Array.isArray(input?.runs) ? input.runs : []
  const validation = validateDatasetManifest(manifest)
  if (!validation.valid) throw new Error("invalid dataset manifest: " + validation.issues.join(", "))

  const summary = summarizeDatasetEvidence(manifest, runs, options)
  const mutationSummary = input?.mutationSummary && typeof input.mutationSummary === "object"
    ? input.mutationSummary
    : null
  if (mutationSummary) summary.mutationSummary = mutationSummary
  const outputDir = path.resolve(options.outputDir || path.resolve(process.cwd(), "outputs", "dataset", manifest.name || "ui-ir-dataset"))
  await mkdir(outputDir, { recursive: true })
  const artifacts = [
    ["dataset-manifest.json", manifest],
    ["evidence-runs.json", runs],
    ["dataset-summary.json", summary],
    ["ablation-summary.json", summary.ablation || {}],
    ["paired-ablation-summary.json", summary.paired || {}],
    ["excluded-cases.json", summary.excludedCases || []],
  ]
  if (mutationSummary) artifacts.push(["mutation-summary.json", mutationSummary])
  const files = []
  for (const [filename, value] of artifacts) {
    const filePath = path.join(outputDir, filename)
    await writeFile(filePath, JSON.stringify(value, null, 2) + "\n", "utf8")
    files.push({ filename, path: filePath, kind: filename.replace(".json", "") })
  }
  const reportPath = path.join(outputDir, "research-report.md")
  await writeFile(reportPath, renderDatasetSummaryMarkdown(summary), "utf8")
  files.push({ filename: "research-report.md", path: reportPath, kind: "research-report" })
  return { version: DATASET_RUNNER_VERSION, outputDir, files, summary }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const manifest = await readJson(args.manifest, "manifest")
  const options = {
    bootstrapSamples: args.bootstrapSamples ? Number(args.bootstrapSamples) : undefined,
    seed: args.seed || "dataset-runner",
  }
  let runs
  let experiment = null
  let mutationSummary = null
  if (args.web === true) {
    const cases = args.cases
      ? await readJson(args.cases, "cases")
      : [...createWebResearchCases({}), ...createWebResearchAblationCases({})]
    const expectedPngByCaseId = new Map()
    for (const entry of manifest.cases || []) {
      if (!entry.expectedScreenshotPath) continue
      try {
        expectedPngByCaseId.set(entry.caseId, await readFile(path.resolve(entry.expectedScreenshotPath)))
      } catch {
        // Missing references remain unavailable and are reported by the visual verifier.
      }
    }
    experiment = await runWebDatasetExperiment({ manifest, cases, expectedPngByCaseId, options: { ...options, evidenceArchiveRootDir: args["evidence-output"] || null } })
    runs = experiment.runs
    if (args.mutations === true) {
      mutationSummary = await runWebMutationExperiment({
        manifest,
        cases,
        archiveRootDir: args["mutation-archive"] || null,
        baseDir: process.cwd(),
        options: { oracle: args.oracle || "runtime-hook" },
      })
    }
  } else {
    runs = await readJson(args.runs, "runs")
    if (!Array.isArray(runs)) throw new Error("--runs must contain a JSON array")
  }
  const result = await writeDatasetArchive({ manifest, runs, mutationSummary }, { outputDir: args.output, ...options })
  if (experiment) result.web = { evidenceArchives: experiment.evidenceArchives, excludedCases: experiment.excludedCases, mutationSummary }
  process.stdout.write(JSON.stringify(result, null, 2) + "\n")
  return result
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ""
if (invokedPath && invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(String(error?.message || error) + "\n")
    process.exitCode = 1
  })
}
