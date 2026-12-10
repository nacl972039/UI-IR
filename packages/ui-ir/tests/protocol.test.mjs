import test from "node:test"
import assert from "node:assert/strict"
import {
  UI_IR_RESEARCH_PROTOCOL_VERSION,
  UI_IR_SEMANTIC_CHANNELS,
  createBenchmarkManifest,
  validateBenchmarkManifest,
  createEvidenceRun,
  createMetricVector,
  aggregateEvidenceRuns,
  aggregatePairedEvidenceRuns,
  bootstrapMeanConfidenceInterval,
  fnv1a32,
} from "../src/protocol.js"
import * as packageApi from "../src/index.js"
import * as appApi from "../../../src/ui-ir/protocol.js"
import { runStandardUiIrBenchmark } from "../src/benchmarks.js"

const document = {
  version: "0.1",
  kind: "ui-ir",
  name: "protocol-case",
  screen: { id: "root", kind: "Screen", children: [] },
}

test("creates a deterministic benchmark manifest with source and artifact digests", () => {
  const input = {
    caseId: "interactive-form.web",
    family: "interactive-form",
    target: "web",
    document,
    artifact: "<!doctype html><body>stable</body>",
    activeChannels: ["content", "state", "events"],
    workflow: { steps: [{ id: "submit", action: "click" }], assertions: [] },
  }

  const first = createBenchmarkManifest(input)
  const second = createBenchmarkManifest(input)

  assert.equal(first.version, UI_IR_RESEARCH_PROTOCOL_VERSION)
  assert.equal(first.kind, "ui-ir-benchmark-manifest")
  assert.deepEqual(first, second)
  assert.equal(first.source.digest.algorithm, "fnv1a32")
  assert.equal(first.artifact.digest.value, fnv1a32(input.artifact))
  assert.deepEqual(first.activeChannels, ["content", "state", "events"])
  assert.equal(first.environment.network, "offline")
})

test("validates required manifest fields without accepting malformed digests", () => {
  const manifest = createBenchmarkManifest({
    caseId: "static.web",
    family: "static-page",
    target: "web",
    document,
    artifact: "artifact",
  })
  assert.deepEqual(validateBenchmarkManifest(manifest), { valid: true, issues: [] })

  const invalid = { ...manifest, source: { digest: { algorithm: "sha1", value: "x" } } }
  const result = validateBenchmarkManifest(invalid)
  assert.equal(result.valid, false)
  assert.ok(result.issues.some((issue) => issue.includes("source.digest.algorithm")))
})

test("creates evidence runs and metric vectors without converting unavailable to pass", () => {
  const manifest = createBenchmarkManifest({ caseId: "form.web", family: "interactive-form", target: "web", document, artifact: "artifact" })
  const run = createEvidenceRun({
    manifest,
    declarationVerdict: "pass",
    artifactVerdict: "pass",
    runtimeVerdict: { status: "unavailable", reason: "browser unavailable" },
    channels: { content: "retained", state: "unknown", events: "unavailable" },
    losses: [{ path: "runtime.state", field: "state", severity: "warn", allowed: false }],
  })
  const metrics = createMetricVector({
    evidenceRun: run,
    compile: "unavailable",
    render: "pass",
    scenarioResults: [{ status: "pass" }, { status: "unavailable" }],
    visual: { status: "unavailable", pixelDiffRate: null },
    accessibility: "unavailable",
  })

  assert.equal(run.runtimeVerdict.status, "unavailable")
  assert.equal(metrics.compileSuccess, "unavailable")
  assert.equal(metrics.behaviorScenarioPassRate, 0.5)
  assert.equal(metrics.visualPixelDiffRate, null)
  assert.equal(metrics.criticalLossCount, 0)
})

test("aggregates metric vectors and produces reproducible bootstrap intervals", () => {
  const runs = [
    { metrics: { channelRetentionRate: 1, behaviorScenarioPassRate: 1, visualPixelDiffRate: 0, criticalLossCount: 0 }, runtimeVerdict: { status: "pass" } },
    { metrics: { channelRetentionRate: 0.5, behaviorScenarioPassRate: 0, visualPixelDiffRate: 0.2, criticalLossCount: 2 }, runtimeVerdict: { status: "unavailable" } },
  ]
  const summary = aggregateEvidenceRuns(runs, { bootstrapSamples: 100, seed: "protocol-test" })
  assert.equal(summary.runCount, 2)
  assert.equal(summary.macro.channelRetentionRate, 0.75)
  assert.equal(summary.macro.behaviorScenarioPassRate, 0.5)
  assert.equal(summary.criticalLossRate, 0.5)
  assert.equal(summary.unavailableRate, 0.5)
  assert.equal(summary.statusRates.compileSuccess.total, 0)
  assert.deepEqual(summary.confidenceIntervals.channelRetentionRate, bootstrapMeanConfidenceInterval([1, 0.5], { samples: 100, seed: "protocol-test" }))
})

test("records an unavailable paired result when the ablation run is missing", () => {
  const result = aggregatePairedEvidenceRuns([
    { caseId: "form.web", baseCaseId: "form.web", ablationChannel: null, runtimeVerdict: { status: "pass" }, metrics: { channelRetentionRate: 1 } },
  ], { ablationChannels: ["events"], bootstrapSamples: 8, seed: "missing-ablation" })
  assert.equal(result.channels.events.pairCount, 1)
  assert.equal(result.channels.events.usablePairCount, 0)
  assert.equal(result.channels.events.unavailablePairCount, 1)
  assert.match(result.channels.events.unavailablePairs[0].reason, /ablation/i)
})

test("counts unavailable metrics separately from runtime status", () => {
  const summary = aggregateEvidenceRuns([
    { runtimeVerdict: { status: "pass" }, metrics: { compileSuccess: "unavailable", channelRetentionRate: null } },
  ])
  assert.equal(summary.unavailableRate, 1)
})

test("bootstraps aggregate metrics by baseCaseId clusters", () => {
  const runs = [
    { caseId: "a.full.1", baseCaseId: "a", status: "pass", metrics: { channelRetentionRate: 1 } },
    { caseId: "a.full.2", baseCaseId: "a", status: "pass", metrics: { channelRetentionRate: 0 } },
    { caseId: "b.full", baseCaseId: "b", status: "pass", metrics: { channelRetentionRate: 0.5 } },
  ]
  const summary = aggregateEvidenceRuns(runs, { bootstrapSamples: 32, seed: "cluster-test" })
  assert.equal(summary.clusterCount, 2)
  assert.equal(summary.macro.channelRetentionRate, 0.5)
  assert.equal(summary.coverageRate, 1)
  assert.equal(summary.conditionalPassRate, 1)
  assert.deepEqual(summary.confidenceIntervals.channelRetentionRate,
    aggregateEvidenceRuns(runs, { bootstrapSamples: 32, seed: "cluster-test" }).confidenceIntervals.channelRetentionRate)
})

test("reports critical loss and unavailable rates at cluster granularity", () => {
  const summary = aggregateEvidenceRuns([
    { baseCaseId: "a", status: "fail", runtimeVerdict: { status: "pass" }, criticalLossCount: 1, metrics: { channelRetentionRate: 0.5, criticalLossCount: 1 } },
    { baseCaseId: "a", status: "pass", runtimeVerdict: { status: "pass" }, criticalLossCount: 0, metrics: { channelRetentionRate: 1, criticalLossCount: 0 } },
    { baseCaseId: "b", status: "unavailable", runtimeVerdict: { status: "unavailable" }, metrics: { channelRetentionRate: null } },
  ])
  assert.equal(summary.criticalLossRate, 0.5)
  assert.equal(summary.unavailableRate, 0.5)
})

test("preserves clustered status distributions for compile and visual evidence", () => {
  const summary = aggregateEvidenceRuns([
    { caseId: "a", metrics: { compileSuccess: "pass", visualStatus: "fail", channelRetentionRate: 1 } },
    { caseId: "b", metrics: { compileSuccess: "unavailable", visualStatus: "pass", channelRetentionRate: 1 } },
  ])
  assert.equal(summary.statusRates.compileSuccess.pass, 1)
  assert.equal(summary.statusRates.compileSuccess.unavailable, 1)
  assert.equal(summary.statusRates.visualStatus.fail, 1)
})

test("reports research mutation metrics and baseline groups without treating missing values as pass", () => {
  const summary = aggregateEvidenceRuns([
    { baseCaseId: "a", status: "pass", baseline: "full-channel", mutation: { expected: true, detected: true }, metrics: { channelRetentionRate: 1 } },
    { baseCaseId: "b", status: "fail", baseline: "screenshot-only", mutation: { expected: true, detected: false }, metrics: { channelRetentionRate: null } },
    { baseCaseId: "c", status: "unavailable", baseline: "token-only", metrics: {} },
  ])
  assert.equal(summary.coverageRate, 2 / 3)
  assert.equal(summary.conditionalPassRate, 0.5)
  assert.equal(summary.falsePassRate, 0)
  assert.equal(summary.detectionRecall, 0.5)
  assert.equal(summary.baselines["full-channel"].detectionRecall, 1)
  assert.equal(summary.baselines["screenshot-only"].falsePassRate, 0)
  assert.equal(summary.baselines["token-only"].detectionRecall, null)
})

test("pairs full and ablation runs at cluster level", () => {
  const result = aggregatePairedEvidenceRuns([
    { baseCaseId: "a", ablationChannel: null, status: "pass", metrics: { channelRetentionRate: 1 } },
    { baseCaseId: "a", ablationChannel: null, status: "pass", metrics: { channelRetentionRate: 0 } },
    { baseCaseId: "a", ablationChannel: "events", status: "pass", metrics: { channelRetentionRate: 0.5 } },
    { baseCaseId: "a", ablationChannel: "events", status: "pass", metrics: { channelRetentionRate: 0.25 } },
    { baseCaseId: "b", ablationChannel: null, status: "pass", metrics: { channelRetentionRate: 1 } },
    { baseCaseId: "b", ablationChannel: "events", status: "pass", metrics: { channelRetentionRate: 0.75 } },
  ], { bootstrapSamples: 16, seed: "paired-cluster", ablationChannels: ["events"] })
  assert.equal(result.channels.events.pairCount, 2)
  assert.equal(result.channels.events.usablePairCount, 2)
  assert.equal(result.clusterCount, 2)
  assert.equal(result.channels.events.macro.delta.channelRetentionRate, -0.1875)
})

test("does not mark a run pass when a supplied channel or visual evidence is unavailable", () => {
  const manifest = createBenchmarkManifest({ caseId: "unknown.web", family: "static-page", target: "web", document, artifact: "artifact" })
  const run = createEvidenceRun({
    manifest,
    declarationVerdict: "pass",
    artifactVerdict: "pass",
    runtimeVerdict: { status: "pass" },
    channels: { structure: "retained", content: "unknown" },
    evidence: { visual: { status: "unavailable" } },
  })
  assert.equal(run.status, "inconclusive")
})

test("keeps the semantic channel registry extensible and exposes the package facade", () => {
  assert.ok(UI_IR_SEMANTIC_CHANNELS.includes("slots"))
  assert.ok(UI_IR_SEMANTIC_CHANNELS.includes("accessibility"))
  assert.equal(appApi.UI_IR_RESEARCH_PROTOCOL_VERSION, packageApi.UI_IR_RESEARCH_PROTOCOL_VERSION)
  assert.equal(appApi.fnv1a32("😀"), packageApi.fnv1a32("😀"))
})

test("attaches deterministic manifests to the standard benchmark", async () => {
  const first = await runStandardUiIrBenchmark({})
  const second = await runStandardUiIrBenchmark({})
  assert.equal(first.manifests.length, 12)
  assert.deepEqual(first.manifests, second.manifests)
  assert.equal(first.manifests[0].kind, "ui-ir-benchmark-manifest")
  assert.equal(first.manifests[0].environment.network, "offline")
  assert.ok(first.manifests.every((manifest) => validateBenchmarkManifest(manifest).valid))
})
