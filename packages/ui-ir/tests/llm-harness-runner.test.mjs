import test from "node:test"
import assert from "node:assert/strict"
import { createUiIrDocument } from "../src/core.js"
import {
  aggregateLlmUiIrHarnessRuns,
  runLlmUiIrHarness,
} from "../src/llm-harness.js"
import {
  createExperimentManifest,
  loadWebHarnessEntries,
  resolveProviderConfig,
  runDirectCodeBaselineExperiment,
  runLlmUiIrHarnessExperiment,
} from "../../../scripts/research/llm-uiir-harness-runner.mjs"

function sourceDocument() {
  return createUiIrDocument({
    name: "runner-fixture",
    screen: {
      id: "root",
      type: "List",
      children: [{ id: "title", type: "Text", props: { content: "Runner" } }],
    },
  })
}

test("runLlmUiIrHarnessExperiment keeps the benchmark variables fixed and aggregates harness runs", async () => {
  const entries = [
    {
      caseId: "static-page.web.baseline",
      family: "static-page",
      target: "web",
      split: "development",
      activeChannels: ["structure", "content"],
      sourceDoc: sourceDocument(),
    },
    {
      caseId: "static-page.web.long-copy",
      family: "static-page",
      target: "web",
      split: "development",
      activeChannels: ["structure", "content"],
      sourceDoc: sourceDocument(),
    },
  ]
  const result = await runLlmUiIrHarnessExperiment({
    entries,
    group: "C",
    proposalForCase: (entry) => entry.sourceDoc,
    harness: runLlmUiIrHarness,
  })

  assert.equal(result.protocol.group, "C")
  assert.equal(result.protocol.version, "0.2")
  assert.equal(result.experimentManifest.kind, "ui-ir-llm-harness-batch-manifest")
  assert.equal(result.experimentManifest.caseCount, 2)
  assert.deepEqual(result.protocol.fixedVariables, {
    target: "web",
    projector: "existing-ui-ir-projector",
    runtimeWorkflow: "existing-ui-ir-runtime-evidence",
    promptPolicy: "fixed-ui-ir-harness-v0.2-slots-content-a11y",
  })
  assert.equal(result.runs.length, 2)
  assert.equal(result.summary.runCount, 2)
  assert.equal(result.summary.acceptedProposalRate, 1)
  assert.ok(result.runs.every((run) => run.caseId && run.family === "static-page"))
  assert.ok(result.runs.every((run) => run.experimentManifest))
  assert.ok(result.runs.every((run) => run.experimentManifest.promptDigest))
  assert.equal(result.productSummaries.length, 2)
  assert.equal(result.productSummaries[0].status, "inconclusive")
  assert.equal(result.productSummaries[0].missingChannels.length, 0)
})

test("loadWebHarnessEntries loads the benchmark workflow beside the source document", async () => {
  const { entries } = await loadWebHarnessEntries({
    includeCases: ["interactive-form.web.baseline"],
  })

  assert.equal(entries.length, 1)
  assert.equal(entries[0].caseId, "interactive-form.web.baseline")
  assert.ok(entries[0].workflow)
  assert.equal(entries[0].workflow.steps[0].id, "submit-form")
  assert.equal(entries[0].workflow.assertions.some((assertion) => assertion.channel === "transitions"), true)
})

test("runLlmUiIrHarnessExperiment records a D repair group without changing projector identity", async () => {
  const entry = {
    caseId: "interactive-form.web.baseline",
    family: "interactive-form",
    target: "web",
    split: "development",
    activeChannels: ["structure", "content", "state", "events", "transitions", "bindings"],
    sourceDoc: sourceDocument(),
  }
  const result = await runLlmUiIrHarnessExperiment({
    entries: [entry],
    group: "D",
    proposalForCase: () => sourceDocument(),
    repairForCase: () => null,
    harness: runLlmUiIrHarness,
  })

  assert.equal(result.protocol.group, "D")
  assert.equal(result.protocol.repairLoop, true)
  assert.equal(result.runs[0].target, "web")
  assert.equal(result.runs[0].projector, "existing-ui-ir-projector")
  assert.equal(result.runs[0].verifier, "existing-ui-ir-verifier")
  assert.equal(result.runs[0].experimentManifest.group, "D")
})

test("runLlmUiIrHarnessExperiment forwards the same workflow to the runtime runner", async () => {
  const entry = {
    caseId: "interactive-form.web.workflow-forwarding",
    family: "interactive-form",
    target: "web",
    split: "development",
    activeChannels: ["structure", "content"],
    sourceDoc: sourceDocument(),
    workflow: { steps: [], assertions: [] },
  }
  let receivedWorkflow = null
  const result = await runLlmUiIrHarnessExperiment({
    entries: [entry],
    group: "C",
    proposalForCase: () => sourceDocument(),
    workflowRunner: async (artifact, workflow) => {
      receivedWorkflow = workflow
      return {
        status: "pass",
        channels: {
          structure: "pass",
          content: "pass",
          assets: "pass",
          state: "pass",
          events: "pass",
          transitions: "pass",
          bindings: "pass",
        },
        scenarios: [],
        screenshots: [],
        losses: [],
        evidence: { browserAvailable: true },
      }
    },
    harness: runLlmUiIrHarness,
  })

  assert.deepEqual(receivedWorkflow, entry.workflow)
  assert.equal(result.runs[0].pipeline.workflow.status, "pass")
})

test("runLlmUiIrHarnessExperiment unwraps provider proposals and preserves token usage", async () => {
  const entry = {
    caseId: "static-page.web.provider-wrapper",
    family: "static-page",
    target: "web",
    split: "development",
    activeChannels: ["structure", "content"],
    sourceDoc: sourceDocument(),
  }
  const result = await runLlmUiIrHarnessExperiment({
    entries: [entry],
    group: "C",
    proposalForCase: () => ({
      proposal: sourceDocument(),
      usage: { totalTokens: 17 },
    }),
    harness: runLlmUiIrHarness,
  })

  assert.equal(result.runs[0].status, "inconclusive")
  assert.equal(result.runs[0].metrics.acceptedProposal, 1)
  assert.equal(result.runs[0].metrics.tokenCost, 17)
})

test("runDirectCodeBaselineExperiment keeps direct code generation separate from the UI-IR projector", async () => {
  const entry = {
    caseId: "static-page.web.baseline",
    family: "static-page",
    target: "web",
    split: "development",
    activeChannels: ["structure", "content"],
    sourceDoc: sourceDocument(),
  }
  const result = await runDirectCodeBaselineExperiment({
    entries: [entry],
    codeForCase: () => "<main><p>Runner</p></main>",
  })

  assert.equal(result.protocol.group, "A")
  assert.equal(result.experimentManifest.caseCount, 1)
  assert.equal(result.protocol.projector, "none-direct-code")
  assert.equal(result.runs[0].baseline, "direct-code")
  assert.equal(result.runs[0].projector, "none-direct-code")
  assert.ok(result.runs[0].roundTrip)
  assert.equal(result.summary.runCount, 1)
  assert.equal(result.runs[0].metrics.semanticCompleteness, null)
  assert.equal(result.runs[0].metrics.acceptedUiIrProposal, null)
  assert.equal(result.runs[0].metrics.directCodeGenerated, 1)
  assert.equal(result.runs[0].metrics.projectorChannelRetention, null)
  assert.deepEqual(result.runs[0].lossReport.irCompleteness, [])
  assert.equal(result.productSummaries.length, 1)
  assert.equal(result.productSummaries[0].status, result.runs[0].status)
})

test("runDirectCodeBaselineExperiment uses the same workflow runner contract", async () => {
  const entry = {
    caseId: "interactive-form.web.direct-code-workflow",
    family: "interactive-form",
    target: "web",
    split: "development",
    activeChannels: ["structure", "content"],
    sourceDoc: sourceDocument(),
    workflow: { steps: [], assertions: [] },
  }
  let receivedWorkflow = null
  const result = await runDirectCodeBaselineExperiment({
    entries: [entry],
    codeForCase: () => "<main><p>Runner</p></main>",
    workflowRunner: async (artifact, workflow) => {
      receivedWorkflow = workflow
      return {
        status: "pass",
        channels: {
          structure: "pass",
          content: "pass",
          assets: "pass",
          state: "pass",
          events: "pass",
          transitions: "pass",
          bindings: "pass",
        },
        scenarios: [],
        screenshots: [],
        losses: [],
        evidence: { browserAvailable: true },
      }
    },
  })

  assert.deepEqual(receivedWorkflow, entry.workflow)
  assert.equal(result.runs[0].roundTrip.verification.runtimeVerdict.status, "pass")
})

test("runDirectCodeBaselineExperiment preserves direct-code provider usage", async () => {
  const entry = {
    caseId: "static-page.web.direct-code-usage",
    family: "static-page",
    target: "web",
    split: "development",
    activeChannels: ["structure", "content"],
    sourceDoc: sourceDocument(),
  }
  const result = await runDirectCodeBaselineExperiment({
    entries: [entry],
    codeForCase: () => ({
      proposal: "<main><p>Runner</p></main>",
      usage: { promptTokens: 9, completionTokens: 11, totalTokens: 20 },
    }),
  })

  assert.equal(result.runs[0].directCode, "<main><p>Runner</p></main>")
  assert.deepEqual(result.runs[0].usage, { promptTokens: 9, completionTokens: 11, totalTokens: 20 })
  assert.equal(result.runs[0].metrics.tokenCost, 20)
})

test("createExperimentManifest omits raw input while preserving reproducible digests", () => {
  const manifest = createExperimentManifest({
    experimentId: "exp-1",
    caseId: "case-1",
    group: "A",
    input: { prompt: "secret requirement", expectedChannels: ["structure"] },
    proposal: { screen: { id: "root", kind: "Screen", children: [] } },
    finalProposal: { screen: { id: "root", kind: "Screen", children: [] } },
    model: { name: "local-model", temperature: 0 },
    provider: { name: "ollama", apiKey: "secret" },
    target: "web",
  })

  assert.equal(manifest.experimentId, "exp-1")
  assert.equal(manifest.caseId, "case-1")
  assert.equal(manifest.group, "A")
  assert.equal(manifest.input, undefined)
  assert.equal(manifest.provider.apiKey, undefined)
  assert.match(manifest.inputDigest, /^fnv1a32-[0-9a-f]+$/)
  assert.match(manifest.proposalDigest, /^fnv1a32-[0-9a-f]+$/)
  assert.match(manifest.finalProposalDigest, /^fnv1a32-[0-9a-f]+$/)
  assert.equal(manifest.target, "web")
})

test("resolveProviderConfig allows a LAN local provider without an API key", () => {
  const config = resolveProviderConfig({
    "base-url": "http://192.168.1.20:11434/v1",
    model: "local-model",
  }, {})

  assert.equal(config.apiKey, undefined)
  assert.equal(config.provider, "openai-compatible")
  assert.equal(config.baseURL, "http://192.168.1.20:11434/v1")
  assert.equal(config.model, "local-model")
})
