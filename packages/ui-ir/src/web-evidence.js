import { createBenchmarkManifest, createEvidenceRun, createMetricVector } from "./protocol.js"
import { projectUiIrWithEvidence } from "./evidence.js"
import { verifyUiIrProjectionV1 } from "./validation-v1.js"
import { adaptUiIrWebWorkflowObservation, runUiIrWebWorkflow } from "./workflow-web.js"
import { runUiIrWebVisualCheck } from "./visual-web.js"

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function channelStatusMap(report) {
  return Object.fromEntries(Object.entries(report?.channels || {}).map(([channel, value]) => [channel, value?.status || "unknown"]))
}

function scenarioResults(observation) {
  return Array.isArray(observation?.scenarios) ? observation.scenarios.map((scenario) => ({ status: scenario.status })) : []
}

function buildEnvironment(options, workflowObservation, visual) {
  const configured = options.environment && typeof options.environment === "object" ? options.environment : {}
  const browserVersion = workflowObservation?.evidence?.browserVersion || visual?.browserVersion || configured.browserVersion || null
  return {
    browser: configured.browser || "chromium",
    browserVersion,
    nodeVersion: process.version,
    os: process.platform,
    arch: process.arch,
    network: configured.network || "offline",
    resources: configured.resources || "offline",
    animations: configured.animations || "disabled",
    fontFamily: configured.fontFamily ?? options.fontFamily ?? null,
    viewport: clone(options.viewport || visual?.config?.viewport || { width: 390, height: 844 }),
    deviceScaleFactor: Number(options.deviceScaleFactor || visual?.config?.deviceScaleFactor || options.viewport?.deviceScaleFactor || 1),
    screenshotWait: configured.screenshotWait || "load",
  }
}

function visualEvidence(visual) {
  const artifacts = visual?.artifacts || {}
  const { artifacts: _ignored, ...observation } = visual || {}
  return {
    ...observation,
    artifactRefs: {
      actual: artifacts.actualPngBase64 ? "visual-actual.png" : null,
      reference: artifacts.referencePngBase64 ? "visual-reference.png" : null,
      diff: artifacts.diffPngBase64 ? "visual-diff.png" : null,
    },
  }
}

export async function runWebEvidenceCase(document, workflow, options = {}) {
  const generatedProjection = projectUiIrWithEvidence(document, "web", {
    capabilityContract: options.capabilityContract,
    traceable: true,
    runtime: "workflow",
  })
  const artifact = options.projectedArtifact == null
    ? generatedProjection.artifact
    : String(options.projectedArtifact)
  const projection = artifact === generatedProjection.artifact
    ? generatedProjection
    : { ...generatedProjection, artifact, artifactOverride: true }
  const manifest = createBenchmarkManifest({
    caseId: options.caseId || document?.name || "web-case",
    family: options.family || "web",
    target: "web",
    document,
    artifact,
    workflow,
    viewport: options.viewport,
    environment: options.environment,
    requiredRuntimeChannels: options.requiredRuntimeChannels,
    lossBudget: document?.lossBudget,
    provenance: document?.provenance,
    generatedAt: options.generatedAt,
  })
  const workflowObservation = await runUiIrWebWorkflow(projection.artifact, workflow, options)
  const runtimeObservation = adaptUiIrWebWorkflowObservation(workflowObservation)
  let visual = { version: "1.0", status: "unavailable", reason: "expected screenshot was not supplied", comparison: null }
  if (options.expectedPng) {
    visual = await runUiIrWebVisualCheck(projection.artifact, options.expectedPng, options)
  }
  const environment = buildEnvironment(options, workflowObservation, visual)
  manifest.environment = { ...manifest.environment, ...environment }
  const report = await verifyUiIrProjectionV1({
    document,
    target: "web",
    projection,
    observation: runtimeObservation,
  }, { requiredRuntimeChannels: options.requiredRuntimeChannels || [] })
  const evidenceRun = createEvidenceRun({
    manifest,
    declarationVerdict: report.declarationVerdict,
    artifactVerdict: report.artifactVerdict,
    runtimeVerdict: report.runtimeVerdict,
    channels: channelStatusMap(report),
    losses: report.losses,
    evidence: {
      runtime: runtimeObservation,
      workflow: workflowObservation,
      visual: visualEvidence(visual),
      verification: report,
      environment,
    },
  })
  const metrics = createMetricVector({
    evidenceRun,
    compile: "unavailable",
    render: projection.artifact ? "pass" : "fail",
    scenarioResults: scenarioResults(workflowObservation),
    visual: { status: visual.status, pixelDiffRate: visual.comparison?.pixelDiffRate },
    accessibility: evidenceRun.channels.accessibility === "retained" ? "pass" : "unavailable",
    provenanceIntegrity: report.artifactVerdict === "pass" ? "pass" : "fail",
  })
  evidenceRun.metrics = clone(metrics)
  return {
    version: "1.0",
    target: "web",
    manifest,
    projection,
    workflow: workflowObservation,
    visual,
    report,
    evidenceRun,
    metrics,
  }
}
