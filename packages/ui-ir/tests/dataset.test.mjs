import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  UI_IR_DATASET_VERSION,
  createDatasetManifest,
  summarizeDatasetEvidence,
  runDatasetExperiment,
  validateDatasetManifest,
} from "../src/dataset.js"
import { aggregatePairedEvidenceRuns } from "../src/protocol.js"
import { runWebDatasetExperiment, writeDatasetArchive } from "../../../scripts/research/dataset-experiment-runner.mjs"

function entry(overrides = {}) {
  return {
    datasetVersion: UI_IR_DATASET_VERSION,
    caseId: "web-form-dev",
    family: "interactive-form",
    target: "web",
    split: "development",
    sourcePath: "datasets/web-form/ui.json",
    expectedArtifactPath: "datasets/web-form/artifact.html",
    expectedWorkflowPath: "datasets/web-form/workflow.json",
    expectedScreenshotPath: null,
    activeChannels: ["structure", "state", "events"],
    provenance: { sourceTool: "synthetic", sourceId: "web-form-dev", importedAt: "2026-09-19" },
    license: { status: "internal" },
    privacyStatus: "redacted",
    eligibilityStatus: "eligible",
    ...overrides,
  }
}

test("creates and validates a dataset manifest with split and provenance gates", () => {
  const manifest = createDatasetManifest([entry(), entry({ caseId: "web-form-regression", split: "regression" })])
  assert.equal(manifest.version, UI_IR_DATASET_VERSION)
  assert.equal(validateDatasetManifest(manifest).valid, true)
})

test("rejects duplicate case ids, invalid splits, and blocked privacy entries", () => {
  const manifest = createDatasetManifest([
    entry(),
    entry({ split: "held-out", privacyStatus: "blocked" }),
  ])
  const result = validateDatasetManifest(manifest)
  assert.equal(result.valid, false)
  assert.ok(result.issues.some((issue) => issue.includes("caseId")))
  assert.ok(result.issues.some((issue) => issue.includes("privacyStatus")))
})

test("rejects held-out and regression entries that share a stable source identity", () => {
  const manifest = createDatasetManifest([
    entry({ caseId: "web-form-regression", split: "regression", provenance: { sourceTool: "stitch", sourceId: "source-1", importedAt: "2026-09-19" } }),
    entry({ caseId: "web-form-held-out", split: "held-out", provenance: { sourceTool: "stitch", sourceId: "source-1", importedAt: "2026-09-19" } }),
  ])
  const result = validateDatasetManifest(manifest)
  assert.equal(result.valid, false)
  assert.ok(result.issues.some((issue) => issue.includes("held-out") && issue.includes("regression")))
})

test("accepts independent reference provenance and rejects projector-generated references", () => {
  const valid = createDatasetManifest([entry({
    independentReferencePath: "independent/static-page.html",
    referenceProvenance: { sourceId: "manual:web:static-page:v1", oracleMethod: "standalone-chromium-render" },
  })])
  assert.equal(validateDatasetManifest(valid).valid, true)
  const invalid = createDatasetManifest([entry({
    independentReferencePath: "independent/static-page.html",
    referenceProvenance: { sourceId: "self", oracleMethod: "projector-output" },
  })])
  const validation = validateDatasetManifest(invalid)
  assert.equal(validation.valid, false)
  assert.ok(validation.issues.some((issue) => issue.includes("independent")))
})

test("pairs full and ablation runs and keeps unmatched pairs unavailable", () => {
  const runs = [
    { caseId: "form.web", baseCaseId: "form.web", ablationChannel: null, runtimeVerdict: { status: "pass" }, metrics: { channelRetentionRate: 1, behaviorScenarioPassRate: 1, visualPixelDiffRate: 0, criticalLossCount: 0 } },
    { caseId: "form.web.ablation.events", baseCaseId: "form.web", ablationChannel: "events", runtimeVerdict: { status: "pass" }, metrics: { channelRetentionRate: 0.5, behaviorScenarioPassRate: 0, visualPixelDiffRate: 0.25, criticalLossCount: 1 } },
    { caseId: "missing.web.ablation.state", baseCaseId: "missing.web", ablationChannel: "state", runtimeVerdict: { status: "unavailable" }, metrics: { channelRetentionRate: null, behaviorScenarioPassRate: null, visualPixelDiffRate: null, criticalLossCount: 0 } },
  ]
  const first = aggregatePairedEvidenceRuns(runs, { bootstrapSamples: 40, seed: "paired-test" })
  const second = aggregatePairedEvidenceRuns(runs, { bootstrapSamples: 40, seed: "paired-test" })
  assert.equal(first.channels.events.pairCount, 1)
  assert.equal(first.channels.events.usablePairCount, 1)
  assert.equal(first.channels.events.macro.delta.channelRetentionRate, -0.5)
  assert.equal(first.channels.state.unavailablePairCount, 1)
  assert.deepEqual(first, second)
})

test("summarizes evidence by overall, family, target, split, and ablation", () => {
  const manifest = createDatasetManifest([
    entry(),
    entry({ caseId: "web-form-regression", split: "regression" }),
  ])
  const runs = [
    { caseId: "web-form-dev", family: "interactive-form", target: "web", split: "development", ablationChannel: null, status: "pass", runtimeVerdict: { status: "pass" }, criticalLossCount: 0, metrics: { channelRetentionRate: 1, behaviorScenarioPassRate: 1, visualPixelDiffRate: 0, criticalLossCount: 0 } },
    { caseId: "web-form-regression", family: "interactive-form", target: "web", split: "regression", ablationChannel: "events", status: "fail", runtimeVerdict: { status: "unavailable" }, criticalLossCount: 1, metrics: { channelRetentionRate: 0.5, behaviorScenarioPassRate: 0, visualPixelDiffRate: 0.25, criticalLossCount: 1 } },
  ]
  const first = summarizeDatasetEvidence(manifest, runs, { bootstrapSamples: 40, seed: "dataset-test" })
  const second = summarizeDatasetEvidence(manifest, runs, { bootstrapSamples: 40, seed: "dataset-test" })
  assert.equal(first.overall.runCount, 2)
  assert.equal(first.family["interactive-form"].runCount, 2)
  assert.equal(first.target.web.runCount, 2)
  assert.equal(first.split.development.runCount, 1)
  assert.equal(first.ablation.events.runCount, 1)
  assert.deepEqual(first.overall.confidenceIntervals, second.overall.confidenceIntervals)
  assert.equal(first.overall.criticalLossRate, 0.5)
})

test("runs full-channel and paired ablation cases through one deterministic evidence batch", async () => {
  const manifest = createDatasetManifest([
    entry({ caseId: "web-form-full", split: "regression", activeChannels: ["structure", "events"] }),
    entry({ caseId: "web-form-no-events", split: "regression", activeChannels: ["structure"], provenance: { ...entry().provenance, baseCaseId: "web-form-full", ablationChannel: "events" } }),
  ])
  const result = await runDatasetExperiment(manifest, {
    bootstrapSamples: 24,
    seed: "batch-test",
    runCase: (datasetEntry) => ({
      caseId: datasetEntry.caseId,
      status: datasetEntry.provenance.ablationChannel ? "fail" : "pass",
      runtimeVerdict: { status: "pass" },
      criticalLossCount: datasetEntry.provenance.ablationChannel ? 1 : 0,
      metrics: {
        channelRetentionRate: datasetEntry.provenance.ablationChannel ? 0.5 : 1,
        behaviorScenarioPassRate: datasetEntry.provenance.ablationChannel ? 0 : 1,
        visualPixelDiffRate: 0,
        criticalLossCount: datasetEntry.provenance.ablationChannel ? 1 : 0,
      },
    }),
  })

  assert.equal(result.runs.length, 2)
  assert.equal(result.runs[0].ablationChannel, null)
  assert.equal(result.runs[1].ablationChannel, "events")
  assert.equal(result.summary.overall.runCount, 2)
  assert.equal(result.summary.ablation.events.runCount, 1)
  // The full and ablation runs share web-form-full as one bootstrap cluster.
  assert.equal(result.summary.overall.criticalLossRate, 1)
  assert.match(result.markdown, /## Ablation/)
  assert.equal(result.paired.channels.events.usablePairCount, 1)
})

test("excludes blocked dataset entries from pass/fail aggregation", async () => {
  const manifest = createDatasetManifest([
    entry({ caseId: "eligible-case", split: "development" }),
    entry({ caseId: "blocked-case", split: "held-out", eligibilityStatus: "blocked", provenance: { ...entry().provenance, sourceId: "blocked-case" } }),
  ])
  let executed = 0
  const result = await runDatasetExperiment(manifest, {
    runCase: (datasetEntry) => {
      executed += 1
      return { caseId: datasetEntry.caseId, runtimeVerdict: { status: "pass" }, metrics: { channelRetentionRate: 1, criticalLossCount: 0 } }
    },
  })
  assert.equal(executed, 1)
  assert.deepEqual(result.excludedCases, ["blocked-case"])
  assert.equal(result.summary.overall.runCount, 1)
})

test("excludes not-applicable ablations without turning them into failures", async () => {
  const manifest = createDatasetManifest([
    entry({ caseId: "static-no-events", provenance: { ...entry().provenance, sourceId: "static-no-events", ablationChannel: "not-applicable" } }),
  ])
  let executed = 0
  const result = await runDatasetExperiment(manifest, {
    runCase: () => { executed += 1; return { status: "fail" } },
  })
  assert.equal(executed, 0)
  assert.equal(result.summary.overall.runCount, 0)
  assert.deepEqual(result.notApplicableCases, ["static-no-events"])
})

test("writes dataset, ablation, and research report artifacts without recomputing evidence", async () => {
  const manifest = createDatasetManifest([entry({ caseId: "archive-full", split: "regression" }), entry({ caseId: "archive-events", split: "regression", provenance: { ...entry().provenance, ablationChannel: "events" } })])
  const runs = [
    { caseId: "archive-full", metrics: { channelRetentionRate: 1, behaviorScenarioPassRate: 1, visualPixelDiffRate: 0, criticalLossCount: 0 }, criticalLossCount: 0, runtimeVerdict: { status: "pass" } },
    { caseId: "archive-events", metrics: { channelRetentionRate: 0.5, behaviorScenarioPassRate: 0, visualPixelDiffRate: 0.1, criticalLossCount: 1 }, criticalLossCount: 1, runtimeVerdict: { status: "unavailable" } },
  ]
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-dataset-"))
  try {
    const result = await writeDatasetArchive({
      manifest,
      runs,
      mutationSummary: { mutationCount: 2, detectionRecall: 0.5, falsePassRate: 0.5, byChannel: { content: { detectionRecall: 1 } } },
    }, { outputDir: root, bootstrapSamples: 16, seed: "archive-test" })
    assert.deepEqual(result.files.map((file) => file.filename).sort(), ["ablation-summary.json", "dataset-manifest.json", "dataset-summary.json", "evidence-runs.json", "excluded-cases.json", "mutation-summary.json", "paired-ablation-summary.json", "research-report.md"])
    const summary = JSON.parse(await readFile(path.join(root, "dataset-summary.json"), "utf8"))
    assert.equal(summary.overall.runCount, 2)
    assert.equal(summary.ablation.events.runCount, 1)
    assert.equal(JSON.parse(await readFile(path.join(root, "mutation-summary.json"))).detectionRecall, 0.5)
    assert.match(await readFile(path.join(root, "research-report.md"), "utf8"), /# UI-IR Dataset Summary/)
    assert.match(await readFile(path.join(root, "research-report.md"), "utf8"), /Mutation Detection/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("runs eligible Web full and ablation entries through one batch adapter", async () => {
  const manifest = createDatasetManifest([
    entry({ caseId: "web-full", split: "regression", provenance: { ...entry().provenance, sourceId: "web-full" } }),
    entry({ caseId: "web-no-events", split: "regression", activeChannels: ["structure"], provenance: { ...entry().provenance, sourceId: "web-no-events", baseCaseId: "web-full", ablationChannel: "events" } }),
    entry({ caseId: "web-blocked", split: "held-out", sourcePath: "datasets/web-blocked/ui.json", eligibilityStatus: "blocked", provenance: { ...entry().provenance, sourceId: "web-blocked" } }),
  ])
  const seen = []
  const result = await runWebDatasetExperiment({
    manifest,
    cases: new Map([
      ["web-full", { sourceDoc: { name: "full" }, workflow: { steps: [], assertions: [] } }],
      ["web-no-events", { sourceDoc: { name: "ablation" }, workflow: { steps: [], assertions: [] } }],
    ]),
    runEvidence: async (document, workflow, options) => {
      seen.push({ document, workflow, options })
      return { evidenceRun: { caseId: options.caseId, status: "pass", runtimeVerdict: { status: "pass" }, metrics: { channelRetentionRate: 1, behaviorScenarioPassRate: 1, visualPixelDiffRate: 0, criticalLossCount: 0 } }, metrics: { channelRetentionRate: 1, behaviorScenarioPassRate: 1, visualPixelDiffRate: 0, criticalLossCount: 0 } }
    },
  })
  assert.equal(seen.length, 2)
  assert.equal(result.runs.length, 2)
  assert.equal(result.excludedCases[0], "web-blocked")
  assert.equal(result.summary.paired.channels.events.usablePairCount, 1)
})
