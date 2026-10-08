import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { runWebMutationExperiment } from "../../../scripts/research/web-mutation-runner.mjs"

test("web mutation runner archives mutated evidence and emits a formal summary", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-mutation-runner-"))
  try {
    const result = await runWebMutationExperiment({
      manifest: {
        name: "mutation-test",
        cases: [{
          caseId: "web-form-full",
          family: "interactive-form",
          target: "web",
          split: "regression",
          provenance: { baseCaseId: "web-form-full" },
          eligibilityStatus: "eligible",
        }],
      },
      cases: [{
        caseId: "web-form-full",
        family: "interactive-form",
        sourceDoc: { name: "form" },
        projectedCode: "<button data-ui-ir-id=\"submit\">Submit</button>",
        workflow: { steps: [], assertions: [] },
      }],
      mutations: [{ kind: "text", target: "Submit", replacement: "Mutated" }],
      archiveRootDir: root,
      runEvidence: async (_sourceDoc, _workflow, options) => ({
        manifest: { caseId: options.caseId, family: "interactive-form", target: "web", version: "1.1" },
        evidenceRun: { runtimeVerdict: { status: "fail" }, evidence: { environment: {} } },
        metrics: { criticalLossCount: 1 },
        projection: { artifact: options.projectedArtifact },
        report: { losses: [{ field: "content" }] },
        workflow: { status: "fail" },
        visual: { status: "unavailable" },
      }),
    })

    assert.equal(result.mutationCount, 1)
    assert.equal(result.detectionRecall, 1)
    assert.equal(result.entries[0].archive.directory.includes("text"), true)
    const archiveManifest = JSON.parse(await readFile(path.join(result.entries[0].archive.directory, "manifest.json"), "utf8"))
    assert.ok(archiveManifest.files.some((file) => file.filename === "projected-artifact.html"))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("web mutation runner uses the external workflow oracle when requested", async () => {
  let observed
  const result = await runWebMutationExperiment({
    manifest: {
      name: "external-oracle-test",
      cases: [{
        caseId: "interactive-form.web.baseline",
        family: "interactive-form",
        target: "web",
        split: "regression",
        activeChannels: ["structure", "content", "state", "events", "transitions", "bindings"],
        provenance: { baseCaseId: "interactive-form.web.baseline" },
        eligibilityStatus: "eligible",
      }],
    },
    cases: [{
      caseId: "interactive-form.web.baseline",
      family: "interactive-form",
      sourceDoc: { name: "form" },
      projectedCode: "<button data-ui-ir-id=\"form-submit\">Submit</button>",
      workflow: { steps: [], assertions: [] },
    }],
    mutations: [{ kind: "text", target: "Submit", replacement: "Mutated" }],
    options: { oracle: "external" },
    runEvidence: async (_sourceDoc, workflow, options) => {
      observed = { workflow, oracle: options.oracle }
      return {
        manifest: { caseId: options.caseId, family: "interactive-form", target: "web", version: "1.1" },
        evidenceRun: { status: "fail", runtimeVerdict: { status: "fail" }, evidence: { environment: {} } },
        metrics: { criticalLossCount: 1 },
        projection: { artifact: options.projectedArtifact },
        report: { losses: [{ field: "content" }] },
        workflow: { status: "fail" },
        visual: { status: "unavailable" },
      }
    },
  })
  assert.equal(result.mutationCount, 1)
  assert.equal(observed.oracle, "external")
  assert.equal(observed.workflow.steps.some((step) => step.action === "focus"), true)
  assert.equal(observed.workflow.steps.some((step) => step.action === "click" && step.target.uiIrId === "form-submit"), true)
  assert.equal(observed.workflow.assertions.some((assertion) => assertion.observable), true)
})

test("web mutation runner promotes workflow channel failures into detection", async () => {
  const result = await runWebMutationExperiment({
    manifest: {
      name: "workflow-channel-failure",
      cases: [{
        caseId: "interactive-form.web.baseline",
        family: "interactive-form",
        target: "web",
        split: "regression",
        activeChannels: ["structure"],
        provenance: { baseCaseId: "interactive-form.web.baseline" },
        eligibilityStatus: "eligible",
      }],
    },
    cases: [{
      caseId: "interactive-form.web.baseline",
      family: "interactive-form",
      sourceDoc: { name: "form" },
      projectedCode: "<div data-ui-ir-id=\"root\"></div>",
      workflow: { steps: [], assertions: [] },
    }],
    mutations: [{ kind: "marker" }],
    options: { oracle: "external" },
    runEvidence: async () => ({
      manifest: { caseId: "interactive-form.web.baseline", family: "interactive-form", target: "web", version: "1.1" },
      evidenceRun: { status: "pass", channels: { structure: "retained" }, runtimeVerdict: { status: "pass" }, evidence: { environment: {} } },
      metrics: { criticalLossCount: 0 },
      report: { channels: { structure: { status: "retained" } }, losses: [] },
      workflow: { status: "fail", channels: { structure: "fail" }, losses: [{ field: "structure" }] },
      visual: { status: "pass" },
    }),
  })
  assert.equal(result.entries[0].detection.detected, true)
})

test("web mutation runner forwards seeded cluster bootstrap options", async () => {
  const result = await runWebMutationExperiment({
    manifest: {
      name: "mutation-bootstrap-test",
      cases: [{
        caseId: "static-page.web.baseline",
        family: "static-page",
        target: "web",
        split: "development",
        activeChannels: ["structure", "content"],
        provenance: { baseCaseId: "static-page.web.baseline" },
        eligibilityStatus: "eligible",
      }],
    },
    cases: [{
      caseId: "static-page.web.baseline",
      baseCaseId: "static-page.web.baseline",
      family: "static-page",
      sourceDoc: { name: "page" },
      projectedCode: "<h1 data-ui-ir-id=\"title\">Title</h1>",
      workflow: { steps: [], assertions: [] },
    }],
    mutations: [{ kind: "text", target: "Title", replacement: "Mutated" }],
    options: { bootstrapSamples: 8, seed: "runner-seed" },
    runEvidence: async (_sourceDoc, _workflow, options) => ({
      manifest: { caseId: options.caseId, family: "static-page", target: "web", version: "1.0" },
      evidenceRun: { status: "fail", runtimeVerdict: { status: "fail" }, evidence: { environment: {} } },
      metrics: { criticalLossCount: 1 },
      projection: { artifact: options.projectedArtifact },
      report: { losses: [{ field: "content" }] },
      workflow: { status: "fail" },
      visual: { status: "unavailable" },
    }),
  })
  assert.equal(result.confidenceIntervals.detectionRecall.samples, 8)
})
