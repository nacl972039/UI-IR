import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { runWebEvidenceCase } from "../src/web-evidence.js"
import { captureWebScreenshot } from "../src/visual-web.js"
import { createWebResearchCases } from "../src/benchmarks.js"
import { createUiIrDocument } from "../src/core.js"
import { projectUiIrWithEvidence } from "../src/evidence.js"

const document = {
  version: "0.1",
  kind: "ui-ir",
  name: "web-evidence-form",
  screen: { id: "root", kind: "Screen", legacyType: "List", children: [{ id: "submit", kind: "Component", legacyType: "Button", component: "Button", props: { label: "Submit" }, children: [] }] },
  tokens: {},
  assets: [],
  states: [{ id: "idle", value: true }],
  events: [{ id: "submit", nodeId: "submit", trigger: "tap" }],
  transitions: [],
  bindings: [],
  provenance: { sourceTool: "web-evidence-test" },
  lossBudget: { allowed: [], records: [] },
  capabilities: {
    version: "1",
    target: "web",
    channels: {
      structure: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
      content: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
      state: { support: "full", evidence: ["declaration", "artifact", "runtime"], maxVerification: "runtime" },
      events: { support: "full", evidence: ["declaration", "artifact", "runtime"], maxVerification: "runtime" },
      transitions: { support: "full", evidence: ["declaration", "artifact", "runtime"], maxVerification: "runtime" },
      bindings: { support: "full", evidence: ["declaration", "artifact", "runtime"], maxVerification: "runtime" },
    },
  },
}

test("runs a Web evidence case and keeps visual absence explicit", async () => {
  const result = await runWebEvidenceCase(document, {
    steps: [{ id: "click-submit", action: "click", target: { uiIrId: "submit" } }],
    assertions: [{ id: "event-recorded", afterStep: "click-submit", channel: "events", path: "window.__UI_IR_RUNTIME__.events", expected: [{ id: "submit", nodeId: "submit", trigger: "tap" }] }],
  })

  assert.equal(result.manifest.kind, "ui-ir-benchmark-manifest")
  assert.equal(result.workflow.status, "pass")
  assert.equal(result.visual.status, "unavailable")
  assert.equal(result.metrics.behaviorScenarioPassRate, 1)
  assert.equal(result.metrics.visualPixelDiffRate, null)
  assert.ok(["pass", "inconclusive"].includes(result.evidenceRun.status))
  assert.ok(result.report.runtimeVerdict)
  assert.equal(result.evidenceRun.evidence.workflow.status, "pass")
  assert.equal(result.evidenceRun.evidence.visual.status, "unavailable")
  assert.equal(result.evidenceRun.evidence.verification.version, result.report.version)
  assert.equal(result.manifest.environment.network, "offline")
  assert.equal(result.manifest.environment.animations, "disabled")
  assert.equal(typeof result.evidenceRun.evidence.environment.nodeVersion, "string")
  assert.equal(typeof result.evidenceRun.evidence.environment.os, "string")
})

test("runs Web evidence against an explicitly supplied artifact override", async () => {
  const document = createUiIrDocument({
    name: "artifact-override",
    screen: {
      id: "root",
      type: "List",
      children: [{ id: "title", type: "Text", props: { content: "Original" } }],
    },
  })
  const projected = projectUiIrWithEvidence(document, "web", { traceable: true, runtime: "workflow" }).artifact
  const result = await runWebEvidenceCase(document, { steps: [], assertions: [] }, {
    caseId: "artifact-override",
    projectedArtifact: projected.replace(">Original<", ">Mutated<"),
  })
  assert.match(result.projection.artifact, /Mutated/)
  assert.match(result.projection.artifact, /Original/)
  assert.equal(result.projection.artifactOverride, true)
})

test("returns unavailable Web evidence when the browser cannot launch", async () => {
  const result = await runWebEvidenceCase(document, { steps: [], assertions: [] }, { browserExecutablePath: "Z:\\missing\\chromium.exe" })
  assert.equal(result.workflow.status, "unavailable")
  assert.equal(result.evidenceRun.runtimeVerdict.status, "unavailable")
  assert.equal(result.metrics.behaviorScenarioPassRate, null)
})

test("keeps visual pass independent from a failed behavior assertion", async () => {
  const baseline = await runWebEvidenceCase(document, { steps: [], assertions: [] })
  const screenshot = await captureWebScreenshot(baseline.projection.artifact)
  assert.equal(screenshot.status, "pass")

  const result = await runWebEvidenceCase(document, {
    steps: [{ id: "click-submit", action: "click", target: { uiIrId: "submit" } }],
    assertions: [{ id: "wrong-event", afterStep: "click-submit", channel: "events", path: "window.__UI_IR_RUNTIME__.events", expected: [{ id: "not-submit" }] }],
  }, { expectedPng: screenshot.screenshot })

  assert.equal(result.visual.status, "pass")
  assert.equal(result.evidenceRun.status, "fail")
  assert.equal(result.visual.comparison.pixelDiffRate, 0)
  assert.ok(result.visual.artifacts.actualPngBase64)
  assert.ok(result.visual.artifacts.referencePngBase64)
  assert.equal(result.evidenceRun.evidence.visual.artifactRefs.actual, "visual-actual.png")
  assert.equal(result.evidenceRun.evidence.visual.artifactRefs.reference, "visual-reference.png")
  assert.equal(result.evidenceRun.evidence.visual.artifactRefs.diff, "visual-diff.png")
})

test("promotes passing browser workflow channels into layered verification evidence", async () => {
  const result = await runWebEvidenceCase(document, {
    steps: [{ id: "click-submit", action: "click", target: { uiIrId: "submit" } }],
    assertions: [
      { id: "state", afterStep: "click-submit", channel: "state", path: "window.__UI_IR_RUNTIME__.snapshot", expected: {} },
      { id: "events", afterStep: "click-submit", channel: "events", path: "window.__UI_IR_RUNTIME__.events", expected: [{ id: "submit", nodeId: "submit", trigger: "tap" }] },
    ],
  })
  assert.equal(result.report.channels.state.status, "retained")
  assert.equal(result.report.channels.events.status, "retained")
})

test("passes the interactive-form research case through browser behavior and visual evidence", async () => {
  const benchmarkCase = createWebResearchCases({}).find((item) => item.caseId === "interactive-form.web.baseline")
  const expectedPng = await readFile(benchmarkCase.expectedScreenshotPath)
  const result = await runWebEvidenceCase(benchmarkCase.sourceDoc, benchmarkCase.workflow, {
    caseId: benchmarkCase.caseId,
    family: benchmarkCase.family,
    expectedPng,
  })
  assert.equal(result.workflow.status, "pass")
  assert.equal(result.visual.status, "pass")
  assert.equal(result.visual.comparison.pixelDiffRate, 0)
  assert.equal(result.report.verdict, "pass")
  assert.equal(result.evidenceRun.status, "pass")
  for (const channel of ["structure", "content", "state", "events", "transitions", "bindings"]) assert.equal(result.report.channels[channel].status, "retained")
})
