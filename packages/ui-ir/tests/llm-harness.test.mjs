import test from "node:test"
import assert from "node:assert/strict"
import { createUiIrDocument } from "../src/core.js"
import {
  HARNESS_STATUSES,
  LLM_UI_IR_HARNESS_VERSION,
  UI_IR_PROPOSAL_CONTRACT,
  buildUiIrRepairPrompt,
  aggregateLlmUiIrHarnessRuns,
  createOpenAiCompatibleProposalGenerator,
  createOpenAiCompatibleTextGenerator,
  createLlmUiIrExperimentManifest,
  runLlmUiIrHarness,
  toLlmUiIrProductSummary,
} from "../src/llm-harness.js"
import {
  analyzeProposal,
  proposalStatus,
} from "../src/llm-harness-validation.js"

function makeDocument({
  children = [{ id: "title", type: "Text", props: { content: "Hello" } }],
  states,
  events,
  transitions,
  bindings,
} = {}) {
  return createUiIrDocument({
    name: "harness-fixture",
    screen: { id: "root", type: "List", children },
    states,
    events,
    transitions,
    bindings,
    provenance: { sourceTool: "fixture", sourceFormat: "ui-ir", normalizedBy: "test" },
  })
}

function fullBehaviorDocument() {
  return makeDocument({
    children: [{ id: "submit", type: "Button", props: { content: "Submit" } }],
    states: [{ id: "state:submit:loading", kind: "State", nodeId: "submit", name: "loading", type: "boolean", value: false, default: false }],
    events: [{ id: "event:submit:tap", kind: "Event", nodeId: "submit", name: "tap", trigger: "tap" }],
    transitions: [{ id: "transition:submit:tap", kind: "Transition", nodeId: "submit", event: "event:submit:tap", from: "state:submit:loading", to: "state:submit:loading" }],
    bindings: [{ id: "binding:submit:loading", kind: "Binding", nodeId: "submit", target: "state.loading", source: "state:submit:loading", mode: "state" }],
  })
}

test("runLlmUiIrHarness accepts a complete proposal and preserves its raw stages", async () => {
  const rawProposal = JSON.stringify(fullBehaviorDocument())
  const result = await runLlmUiIrHarness({
    input: {
      prompt: "Create a submit form",
      expectedChannels: ["state", "events", "transitions", "bindings"],
    },
    proposal: rawProposal,
  })

  assert.equal(LLM_UI_IR_HARNESS_VERSION, "0.2")
  assert.ok(HARNESS_STATUSES.includes(result.status))
  assert.equal(result.proposal.raw, rawProposal)
  assert.equal(result.proposal.structural.valid, true)
  assert.equal(result.proposal.semantic.valid, true)
  assert.equal(result.status, "accepted")
  assert.ok(result.acceptedUiIr)
  assert.equal(result.repairAttempts.length, 0)
  assert.equal(result.lossReport.generation.length, 0)
  assert.equal(result.metrics.schemaValidity, 1)
  assert.equal(result.metrics.acceptedProposal, 1)
  assert.equal(result.metrics.acceptedUiIrProposal, 1)
  assert.equal(result.metrics.semanticValidity, 1)
  assert.equal(result.metrics.semanticConflictCount, 0)
})

test("runLlmUiIrHarness rejects a proposal that omits required behavior channels", async () => {
  const result = await runLlmUiIrHarness({
    input: {
      prompt: "Create a submit form",
      expectedChannels: ["state", "events", "transitions", "bindings"],
    },
    proposal: JSON.stringify(makeDocument({ bindings: [] })),
  })

  assert.equal(result.status, "rejected")
  assert.equal(result.acceptedUiIr, null)
  assert.equal(result.proposal.semantic.valid, false)
  assert.deepEqual(result.proposal.semantic.missingChannels, ["state", "events", "transitions", "bindings"])
  assert.ok(result.lossReport.irCompleteness.some((loss) => loss.field === "state"))
  assert.ok(result.lossReport.irCompleteness.some((loss) => loss.field === "bindings"))
})

test("runLlmUiIrHarness records clarification instead of guessing ambiguous intent", async () => {
  const result = await runLlmUiIrHarness({
    input: {
      prompt: "Create a dashboard",
      ambiguities: [{ path: "screen.layout", question: "Should the dashboard use a grid or a column layout?" }],
    },
    proposal: JSON.stringify(makeDocument()),
  })

  assert.equal(result.status, "needs-clarification")
  assert.equal(result.acceptedUiIr, null)
  assert.equal(result.clarificationRecords.length, 1)
  assert.equal(result.clarificationRecords[0].status, "open")
  assert.match(result.clarificationRecords[0].question, /grid or a column/)
})

test("runLlmUiIrHarness repairs a rejected proposal without overwriting the original", async () => {
  const rawProposal = JSON.stringify(makeDocument())
  const repairedProposal = JSON.stringify(fullBehaviorDocument())
  const result = await runLlmUiIrHarness({
    input: {
      prompt: "Create a submit form",
      expectedChannels: ["state", "events", "transitions", "bindings"],
    },
    proposal: rawProposal,
    maxRepairAttempts: 1,
    repair: async ({ attempt, validation }) => {
      assert.equal(attempt, 1)
      assert.equal(validation.semantic.valid, false)
      return repairedProposal
    },
  })

  assert.equal(result.status, "accepted")
  assert.equal(result.proposal.raw, rawProposal)
  assert.equal(result.repairAttempts.length, 1)
  assert.equal(result.repairAttempts[0].raw, repairedProposal)
  assert.equal(result.repairAttempts[0].success, true)
  assert.equal(result.metrics.repairSuccess, 1)
})

test("runLlmUiIrHarness rejects conflicting transitions and bindings", async () => {
  const document = makeDocument({
    children: [{ id: "submit", type: "Button", props: { content: "Submit" } }],
    events: [{ id: "event:other:tap", kind: "Event", nodeId: "other", name: "tap", trigger: "tap" }],
    transitions: [{ id: "transition:submit:tap", kind: "Transition", nodeId: "submit", event: "event:missing:tap", from: "state:missing", to: "state:submit" }],
    bindings: [{ id: "binding:missing", kind: "Binding", nodeId: "missing", target: "state.value", source: "state:missing", mode: "state" }],
  })
  const result = await runLlmUiIrHarness({
    input: { prompt: "Create an interactive submit form" },
    proposal: JSON.stringify(document),
  })

  assert.equal(result.status, "rejected")
  assert.equal(result.proposal.semantic.valid, false)
  assert.ok(result.proposal.semantic.conflicts.some((conflict) => conflict.kind === "transition-reference"))
  assert.ok(result.proposal.semantic.conflicts.some((conflict) => conflict.kind === "binding-reference"))
})

test("runLlmUiIrHarness rejects duplicate behavior ids", async () => {
  const document = makeDocument({
    children: [{ id: "submit", type: "Button", props: { content: "Submit" } }],
    states: [
      { id: "state:submit:loading", kind: "State", nodeId: "submit", name: "loading", type: "boolean", value: false, default: false },
      { id: "state:submit:loading", kind: "State", nodeId: "submit", name: "loading", type: "boolean", value: true, default: false },
    ],
    events: [{ id: "event:submit:tap", kind: "Event", nodeId: "submit", name: "tap", trigger: "tap" }],
    transitions: [{
      id: "transition:missing:tap",
      kind: "Transition",
      nodeId: "missing",
      event: "event:submit:tap",
      from: "state:submit:loading",
      to: "state:submit:loading",
    }],
    bindings: [],
  })
  const result = await runLlmUiIrHarness({
    input: { prompt: "Create an interactive submit form" },
    proposal: JSON.stringify(document),
  })

  assert.equal(result.status, "rejected")
  assert.ok(result.proposal.semantic.conflicts.some((conflict) => conflict.kind === "duplicate-state"))
})

test("proposal validation rejects unsupported nested root and nodes wrappers", () => {
  const validation = analyzeProposal({
    screen: {
      root: {
        type: "form",
        nodes: [],
      },
    },
  }, {
    prompt: "Create a form",
    expectedChannels: ["structure", "content"],
  })

  assert.equal(validation.structural.valid, false)
  assert.ok(validation.structural.issues.some((issue) => issue.field === "canonical-entry"))
  assert.ok(validation.structural.issues.some((issue) => issue.path === "screen.root"))
})

test("generic top-level nodes are not treated as consumed source structure", () => {
  const validation = analyzeProposal({
    nodes: {
      root: { id: "root", type: "List", children: [] },
    },
  }, {
    prompt: "Create a page",
    expectedChannels: ["structure"],
  })

  assert.equal(validation.structural.valid, false)
  assert.ok(validation.structural.issues.some((issue) => issue.path === "nodes"))
})

test("proposal importer preserves top-level assets", () => {
  const validation = analyzeProposal({
    screen: { id: "root", type: "List", children: [] },
    assets: [{
      id: "asset:hero",
      kind: "Asset",
      assetKind: "image",
      source: "asset://hero",
    }],
    states: [],
    events: [],
    transitions: [],
    bindings: [],
  }, {
    prompt: "Create a static page with an image",
    expectedChannels: ["structure", "assets"],
  })

  assert.equal(validation.structural.valid, true)
  assert.equal(validation.semantic.valid, true)
  assert.equal(validation.normalized.assets.length, 1)
  assert.equal(validation.normalized.assets[0].source, "asset://hero")
})

test("proposal contract requires screen.id root and top-level behavior arrays", () => {
  assert.match(UI_IR_PROPOSAL_CONTRACT, /screen\.id must be exactly `root`/)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /do not use `screen\.root`/i)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /top-level `assets`, `states`, `events`, `transitions`, and `bindings`/)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /promoted to the document and recorded/)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /Nested object bindings on child nodes are not declared channels/)
})

test("proposal contract requires slots content accessibility shapes and forbids response wrappers", () => {
  assert.match(UI_IR_PROPOSAL_CONTRACT, /screen\.id must be exactly `root`/)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /do not use `screen\.root`/i)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /`node\.slots` named arrays/)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /type `slot` is not a slots channel/)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /Put visible copy in `text` or `props\.content`/)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /`node\.accessibility` as an object/)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /`aria-label` in props is not an accessibility channel/)
  assert.match(UI_IR_PROPOSAL_CONTRACT, /Do not wrap the document in a `response` field/)
})

test("screen-nested behavior arrays are promoted and recorded without rewriting screen.id", () => {
  const raw = {
    screen: {
      id: "interactive-form",
      type: "Screen",
      children: [{ id: "submit", type: "Button", props: { content: "Submit" } }],
      states: [{ id: "default", type: "State", props: { initial: true } }],
      events: [{ id: "submit", type: "Event", props: { name: "submit" } }],
      transitions: [{ id: "submit-transition", type: "Transition", props: { from: "default", to: "default", on: "submit" } }],
      bindings: [{ id: "name-binding", type: "Binding", props: { target: "name-field", property: "value", source: "form-data.name" } }],
    },
  }
  const validation = analyzeProposal(raw, {
    prompt: "Create an interactive form",
    expectedChannels: ["structure", "content", "state", "events", "transitions", "bindings"],
  })

  assert.equal(validation.structural.valid, false)
  assert.ok(validation.structural.issues.some((issue) => String(issue.reason).includes("screen id must be root")))
  assert.equal(validation.parsed.screen.id, "interactive-form")
  assert.equal(validation.parsed.states, undefined)
  assert.deepEqual(validation.structural.promotedChannels, ["state", "events", "transitions", "bindings"])
  assert.ok(validation.semantic.declaredChannels.includes("state"))
  assert.ok(validation.semantic.declaredChannels.includes("events"))
  assert.ok(validation.semantic.declaredChannels.includes("transitions"))
  assert.ok(validation.semantic.declaredChannels.includes("bindings"))
  assert.equal(validation.normalized.states[0].id, "default")
  assert.equal(validation.normalized.events[0].id, "submit")
  assert.equal(validation.normalized.transitions[0].id, "submit-transition")
  assert.equal(validation.normalized.bindings[0].id, "name-binding")
  assert.ok(validation.structural.promotedRecords.some((record) => record.path === "screen.states" && record.severity === "warn"))
})

test("button-derived behavior is not declared without screen or top-level arrays", () => {
  const validation = analyzeProposal({
    screen: {
      id: "root",
      type: "Screen",
      children: [{ id: "submit", type: "Button", props: { content: "Submit" } }],
    },
  }, {
    prompt: "Create a submit button",
    expectedChannels: ["structure", "content", "state", "events", "transitions", "bindings"],
  })

  assert.equal(validation.structural.valid, true)
  assert.ok(validation.semantic.derivedChannels.includes("state"))
  assert.equal(validation.semantic.declaredChannels.includes("state"), false)
  assert.ok(validation.semantic.missingChannels.includes("state"))
  assert.deepEqual(validation.structural.promotedChannels || [], [])
})

test("top-level behavior arrays are not overwritten by nested screen arrays", () => {
  const validation = analyzeProposal({
    screen: {
      id: "root",
      type: "Screen",
      children: [{ id: "submit", type: "Button", props: { content: "Submit" } }],
      states: [{ id: "nested-state", type: "State" }],
    },
    states: [{
      id: "state:submit:loading",
      kind: "State",
      nodeId: "submit",
      name: "loading",
      type: "boolean",
      value: false,
      default: false,
    }],
    events: [{ id: "event:submit:tap", kind: "Event", nodeId: "submit", name: "tap", trigger: "tap" }],
    transitions: [{ id: "transition:submit:tap", kind: "Transition", nodeId: "submit", event: "event:submit:tap", from: "state:submit:loading", to: "state:submit:loading" }],
    bindings: [{ id: "binding:submit:loading", kind: "Binding", nodeId: "submit", target: "state.loading", source: "state:submit:loading", mode: "state" }],
  }, {
    prompt: "Create an interactive form",
    expectedChannels: ["structure", "content", "state", "events", "transitions", "bindings"],
  })

  assert.equal(validation.structural.valid, true)
  assert.deepEqual(validation.structural.promotedChannels || [], [])
  assert.equal(validation.normalized.states[0].id, "state:submit:loading")
  assert.equal(validation.parsed.states[0].id, "state:submit:loading")
})

test("child object bindings are not declared channels", () => {
  const validation = analyzeProposal({
    screen: {
      id: "root",
      type: "Screen",
      children: [{
        id: "name-field",
        type: "Input",
        props: { label: "Name" },
        bindings: { value: "formState.name" },
      }],
    },
  }, {
    prompt: "Create an interactive form",
    expectedChannels: ["structure", "content", "bindings"],
  })

  assert.equal(validation.semantic.declaredChannels.includes("bindings"), false)
  assert.ok(validation.semantic.missingChannels.includes("bindings"))
  assert.deepEqual(validation.structural.promotedChannels || [], [])
})

test("a type slot child is not a declared slots channel", () => {
  const validation = analyzeProposal({
    screen: {
      id: "root",
      type: "Screen",
      children: [{ id: "logoSlot", type: "slot", props: { name: "logo" } }],
    },
  }, {
    prompt: "Create a reusable card",
    expectedChannels: ["structure", "slots"],
  })

  assert.equal(validation.semantic.declaredChannels.includes("slots"), false)
  assert.ok(validation.semantic.missingChannels.includes("slots"))
})

test("aria-label props are not a declared accessibility channel", () => {
  const validation = analyzeProposal({
    screen: {
      id: "root",
      type: "Screen",
      children: [{ id: "name", type: "Input", props: { "aria-label": "Name" } }],
    },
  }, {
    prompt: "Create an accessible form",
    expectedChannels: ["structure", "accessibility"],
  })

  assert.equal(validation.semantic.declaredChannels.includes("accessibility"), false)
  assert.ok(validation.semantic.missingChannels.includes("accessibility"))
})

test("named node.slots arrays and accessibility objects are declared", () => {
  const validation = analyzeProposal({
    screen: {
      id: "root",
      type: "Screen",
      children: [{
        id: "card",
        type: "Card",
        accessibility: { label: "card" },
        slots: {
          leading: [{ id: "title", type: "Text", text: "Title", props: { content: "Title" } }],
        },
      }],
    },
  }, {
    prompt: "Create a reusable card",
    expectedChannels: ["structure", "content", "slots", "accessibility"],
  })

  assert.ok(validation.semantic.declaredChannels.includes("slots"))
  assert.ok(validation.semantic.declaredChannels.includes("content"))
  assert.ok(validation.semantic.declaredChannels.includes("accessibility"))
  assert.equal(validation.semantic.missingChannels.includes("slots"), false)
  assert.equal(validation.semantic.missingChannels.includes("content"), false)
  assert.equal(validation.semantic.missingChannels.includes("accessibility"), false)
})

test("proposal validation rejects nodes without stable ids", () => {
  const validation = analyzeProposal({
    screen: {
      id: "root",
      type: "List",
      children: [{ type: "Text", props: { content: "Missing id" } }],
    },
  }, {
    prompt: "Create a page",
    expectedChannels: ["structure", "content"],
  })

  assert.equal(validation.structural.valid, false)
  assert.ok(validation.structural.issues.some((issue) => issue.field === "node-id"))
})

test("proposal importer normalizes slot children instead of leaving legacy nodes", () => {
  const validation = analyzeProposal({
    screen: {
      id: "root",
      type: "List",
      children: [{
        id: "card",
        type: "Card",
        slots: {
          leading: [{ id: "title", type: "Text", props: { content: "Title" } }],
        },
      }],
    },
    states: [],
    events: [],
    transitions: [],
    bindings: [],
  }, {
    prompt: "Create a reusable card",
    expectedChannels: ["structure", "content", "slots"],
  })

  assert.equal(validation.structural.valid, true)
  assert.equal(validation.semantic.valid, true)
  assert.equal(validation.normalized.screen.children[0].slots.leading[0].kind, "Content")
})

test("proposal validation distinguishes declared channels from importer-derived channels", () => {
  const validation = analyzeProposal({
    screen: {
      id: "root",
      type: "List",
      children: [{
        id: "submit",
        type: "Button",
        props: { content: "Submit" },
      }],
    },
  }, {
    prompt: "Create an interactive form",
    expectedChannels: ["structure", "content", "state", "events", "transitions", "bindings"],
  })

  assert.ok(validation.semantic.derivedChannels.includes("state"))
  assert.ok(validation.semantic.derivedChannels.includes("events"))
  assert.ok(validation.semantic.derivedChannels.includes("transitions"))
  assert.ok(validation.semantic.missingChannels.includes("state"))
  assert.ok(validation.semantic.missingChannels.includes("events"))
  assert.ok(validation.semantic.missingChannels.includes("transitions"))
})

test("repair selection keeps the best candidate instead of the last regression", async () => {
  const firstRepair = {
    screen: { id: "root", type: "List", children: [{ id: "title", type: "Text", props: { content: "Title" } }] },
    states: [],
    events: [],
    transitions: [],
    bindings: [],
  }
  const result = await runLlmUiIrHarness({
    input: {
      prompt: "Create a static page",
      expectedChannels: ["structure", "content"],
    },
    proposal: JSON.stringify({ screen: { id: "root", type: "List", children: [] } }),
    maxRepairAttempts: 2,
    repair: async ({ attempt }) => attempt === 1 ? firstRepair : {},
  })

  assert.equal(result.status, "accepted")
  assert.equal(result.finalProposal.structural.valid, true)
  assert.equal(result.repairAttempts.length, 1)
  assert.equal(result.repairAttempts[0].selected, true)
  assert.deepEqual(result.finalProposal.raw, firstRepair)
})

test("repair selection keeps a normalized illegal-id screen instead of an empty later repair", async () => {
  const initial = {
    screen: {
      id: "interactive-form",
      type: "Screen",
      children: [
        { id: "title", type: "Text", props: { content: "Form" } },
        { type: "Text", props: { content: "Missing id" } },
      ],
    },
  }
  const result = await runLlmUiIrHarness({
    input: {
      prompt: "Create an interactive form",
      expectedChannels: ["structure", "content"],
    },
    proposal: initial,
    maxRepairAttempts: 2,
    repair: async ({ attempt }) => attempt === 1 ? { notAScreen: true } : {},
  })

  assert.equal(result.status, "rejected")
  assert.equal(result.finalProposal.parsed.screen.id, "interactive-form")
  assert.equal(result.repairAttempts.length, 2)
  assert.equal(result.repairAttempts.every((attempt) => attempt.selected === false), true)
})

test("final proposal conflicts are included in final and top-level loss reports", async () => {
  const conflictingRepair = {
    screen: {
      id: "root",
      type: "List",
      children: [{ id: "submit", type: "Button", props: { content: "Submit" } }],
    },
    states: [{
      id: "state:submit:default",
      kind: "State",
      nodeId: "submit",
      name: "default",
      type: "variant",
      value: "default",
      default: true,
    }],
    events: [{
      id: "event:submit:tap",
      kind: "Event",
      nodeId: "submit",
      name: "tap",
      trigger: "tap",
    }],
    transitions: [{
      id: "transition:submit:tap",
      kind: "Transition",
      nodeId: "submit",
      event: "event:missing:tap",
      from: "state:missing",
      to: "state:missing",
    }],
    bindings: [{
      id: "binding:submit",
      kind: "Binding",
      nodeId: "submit",
      target: "props.disabled",
      source: "state:submit:default",
      mode: "state",
    }],
  }
  const result = await runLlmUiIrHarness({
    input: {
      prompt: "Create an interactive form",
      expectedChannels: ["structure", "content", "state", "events", "transitions", "bindings"],
    },
    proposal: JSON.stringify({ screen: { id: "root", type: "List", children: [] } }),
    maxRepairAttempts: 1,
    repair: async () => conflictingRepair,
  })

  assert.equal(result.status, "rejected")
  assert.equal(result.metrics.semanticChannelCompleteness, 1)
  assert.equal(result.metrics.semanticValidity, 0)
  assert.equal(result.metrics.semanticConflictCount, 3)
  assert.ok(result.lossReport.initial.irCompleteness.length > 0)
  assert.ok(result.lossReport.final.irCompleteness.some((loss) => loss.field === "transition-reference"))
  assert.ok(result.lossReport.irCompleteness.some((loss) => loss.field === "transition-reference"))
})

test("ambiguous but structurally invalid proposals remain rejected", () => {
  const validation = analyzeProposal({}, {
    prompt: "Create a dashboard",
    ambiguities: [{ path: "screen.layout", question: "Grid or column?" }],
  })

  assert.equal(proposalStatus(validation), "rejected")
})

test("accepted UI-IR is the only proposal that enters the projection evidence chain", async () => {
  const result = await runLlmUiIrHarness({
    input: { prompt: "Create a static page" },
    proposal: JSON.stringify(makeDocument()),
    target: "web",
  })

  assert.equal(result.status, "inconclusive")
  assert.ok(result.acceptedUiIr)
  assert.equal(result.pipeline.target, "web")
  assert.ok(result.pipeline.projection.artifact.includes("data-ui-ir-id"))
  assert.ok(result.pipeline.verification)
  assert.ok(result.lossReport.projection)
  assert.ok(result.lossReport.runtime)
  assert.equal(result.proposal.semantic.valid, true)
})

test("runLlmUiIrHarness executes the supplied web workflow before verification", async () => {
  const workflow = { steps: [], assertions: [] }
  let observedArtifact = null
  let observedWorkflow = null
  const result = await runLlmUiIrHarness({
    input: {
      prompt: "Create a submit form",
      expectedChannels: ["state", "events", "transitions", "bindings"],
    },
    proposal: JSON.stringify(fullBehaviorDocument()),
    target: "web",
    workflow,
    requiredRuntimeChannels: ["state", "events", "transitions", "bindings"],
    workflowRunner: async (artifact, actualWorkflow) => {
      observedArtifact = artifact
      observedWorkflow = actualWorkflow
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

  assert.equal(typeof observedArtifact, "string")
  assert.deepEqual(observedWorkflow, workflow)
  assert.equal(result.pipeline.workflow.status, "pass")
  assert.equal(result.pipeline.runtime.status, "pass")
  assert.equal(result.status, "inconclusive")
  assert.equal(result.pipeline.verification.verdict, "inconclusive")
})

test("aggregateLlmUiIrHarnessRuns reports rates without collapsing loss categories", async () => {
  const accepted = await runLlmUiIrHarness({
    input: { prompt: "Create a static page" },
    proposal: JSON.stringify(makeDocument()),
  })
  const rejected = await runLlmUiIrHarness({
    input: { prompt: "Create a form", expectedChannels: ["state"] },
    proposal: JSON.stringify(makeDocument()),
  })
  const summary = aggregateLlmUiIrHarnessRuns([accepted, rejected])

  assert.equal(summary.runCount, 2)
  assert.equal(summary.schemaValidityRate, 1)
  assert.equal(summary.acceptedProposalRate, 0.5)
  assert.equal(summary.semanticCompletenessRate, 0.5)
  assert.equal(summary.lossRates.irCompleteness, 0.5)
  assert.equal(summary.statuses.accepted, 1)
  assert.equal(summary.statuses.rejected, 1)
})

test("createOpenAiCompatibleProposalGenerator returns the model proposal and usage without exposing credentials", async () => {
  let request
  const generate = createOpenAiCompatibleProposalGenerator({
    apiKey: "test-secret",
    baseURL: "https://example.test/v1",
    model: "test-model",
    fetchImpl: async (url, options) => {
      request = { url, options }
      return {
        ok: true,
        async json() {
          return {
            choices: [{ message: { content: JSON.stringify(makeDocument()) } }],
            usage: { prompt_tokens: 12, completion_tokens: 34, total_tokens: 46 },
          }
        },
      }
    },
  })

  const result = await generate({
    input: { prompt: "Create a static page" },
    model: { temperature: 0.1 },
    attempt: 0,
  })

  assert.equal(result.usage.totalTokens, 46)
  assert.equal(typeof result.proposal, "string")
  assert.equal(request.url, "https://example.test/v1/chat/completions")
  assert.equal(request.options.headers.authorization, "Bearer test-secret")
  assert.equal(JSON.parse(request.options.body).response_format.type, "json_object")
  assert.equal(JSON.stringify(result).includes("test-secret"), false)
})

test("createOpenAiCompatibleProposalGenerator supports a local endpoint without an API key", async () => {
  let request
  const generate = createOpenAiCompatibleProposalGenerator({
    baseURL: "http://127.0.0.1:11434/v1",
    model: "local-model",
    fetchImpl: async (url, options) => {
      request = { url, options }
      return {
        ok: true,
        async json() {
          return { choices: [{ message: { content: JSON.stringify(makeDocument()) } }] }
        },
      }
    },
  })

  const result = await generate({ input: { prompt: "Create a static page" } })

  assert.equal(typeof result.proposal, "string")
  assert.equal(request.options.headers.authorization, undefined)
})

test("createOpenAiCompatibleProposalGenerator forwards a fixed seed when the provider supports it", async () => {
  let requestBody
  const generate = createOpenAiCompatibleProposalGenerator({
    baseURL: "http://127.0.0.1:11434/v1",
    model: "local-model",
    fetchImpl: async (url, options) => {
      requestBody = JSON.parse(options.body)
      return {
        ok: true,
        async json() {
          return { choices: [{ message: { content: JSON.stringify(makeDocument()) } }] }
        },
      }
    },
  })

  await generate({
    input: { prompt: "Create a static page" },
    model: { seed: 7, temperature: 0 },
  })

  assert.equal(requestBody.seed, 7)
  assert.equal(requestBody.temperature, 0)
})

test("createOpenAiCompatibleTextGenerator leaves JSON response constraints off the direct-code baseline", async () => {
  let requestBody
  const generate = createOpenAiCompatibleTextGenerator({
    apiKey: "test-secret",
    baseURL: "https://example.test/v1",
    model: "test-model",
    fetchImpl: async (url, options) => {
      requestBody = JSON.parse(options.body)
      return {
        ok: true,
        async json() {
          return {
            choices: [{ message: { content: "<main>Direct code</main>" } }],
          }
        },
      }
    },
  })

  const result = await generate({
    input: { prompt: "Create a static page" },
    attempt: 0,
  })

  assert.equal(result.proposal, "<main>Direct code</main>")
  assert.equal(Object.prototype.hasOwnProperty.call(requestBody, "response_format"), false)
})

test("createLlmUiIrExperimentManifest records fixed variables without storing raw prompts or secrets", () => {
  const manifest = createLlmUiIrExperimentManifest({
    experimentId: "exp-2026-09-21-001",
    caseId: "interactive-form.web.baseline",
    group: "D",
    model: { name: "local-model", quantization: "Q4_K_M" },
    provider: { name: "ollama", baseURL: "http://127.0.0.1:11434/v1", apiKey: "secret" },
    prompt: "private user requirement",
    input: { prompt: "private user requirement", expectedChannels: ["state", "events"] },
    target: "web",
    projectorVersion: "existing-projector@digest",
    validatorVersion: "existing-validator@digest",
    runtimeWorkflowVersion: "chromium-workflow@digest",
    environment: {
      os: "windows",
      nodeVersion: "20.0.0",
      apiKey: "secret",
      cwd: "D:/private",
      hostRole: "inference",
      hostId: "rtx-4070-lan",
      hardwareProfile: { gpu: "RTX 4070", vramGb: 12 },
      inferenceEndpoint: "http://192.168.1.20:11434/v1",
    },
    seed: 7,
    temperature: 0,
    contextLength: 4096,
  })

  assert.equal(manifest.group, "D")
  assert.equal(manifest.target, "web")
  assert.equal(manifest.model.name, "local-model")
  assert.equal(manifest.model.quantization, "Q4_K_M")
  assert.equal(manifest.provider.name, "ollama")
  assert.equal(manifest.provider.apiKey, undefined)
  assert.equal(manifest.environment.apiKey, undefined)
  assert.equal(manifest.environment.cwd, undefined)
  assert.equal(manifest.environment.hostRole, "inference")
  assert.equal(manifest.environment.hostId, "rtx-4070-lan")
  assert.deepEqual(manifest.environment.hardwareProfile, { gpu: "RTX 4070", vramGb: 12 })
  assert.equal(manifest.environment.inferenceEndpoint, "http://192.168.1.20:11434/v1")
  assert.equal(manifest.prompt, undefined)
  assert.equal(manifest.input, undefined)
  assert.match(manifest.promptDigest, /^fnv1a32-[0-9a-f]+$/)
  assert.match(manifest.inputDigest, /^fnv1a32-[0-9a-f]+$/)
  assert.equal(manifest.seed, 7)
  assert.equal(manifest.temperature, 0)
  assert.equal(manifest.contextLength, 4096)
})

test("proposal generator prompt requires the current canonical UI-IR entry contract", async () => {
  let requestBody = null
  const generate = createOpenAiCompatibleProposalGenerator({
    model: "local-model",
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body)
      return {
        ok: true,
        async json() {
          return {
            choices: [{ message: { content: "{}" } }],
          }
        },
      }
    },
  })

  await generate({
    input: {
      prompt: "Create a static page",
      expectedChannels: ["structure", "content", "assets", "bindings"],
    },
  })

  assert.ok(requestBody)
  const promptText = requestBody.messages.map((message) => message.content).join("\n")
  assert.match(promptText, /top-level `screen`/)
  assert.match(promptText, /screen itself is the Screen entry/i)
  assert.match(promptText, /do not use `screen\.root`/i)
  assert.match(promptText, /do not use `screen\.nodes`/i)
  assert.match(promptText, /do not use a top-level `root` or `nodes`/i)
  assert.match(promptText, /structure.*component/i)
  assert.match(promptText, /tokens.*assets.*states.*events.*transitions.*bindings/i)
  assert.match(promptText, /all node ids are required/i)
  assert.match(promptText, new RegExp(UI_IR_PROPOSAL_CONTRACT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
})

test("repair prompt requires a complete canonical replacement instead of a patch", () => {
  const prompt = buildUiIrRepairPrompt({
    input: {
      prompt: "Create a submit form",
      expectedChannels: ["structure", "content", "state", "events", "transitions", "bindings"],
    },
    proposal: { structure: { type: "form" } },
    validation: {
      structural: {
        valid: false,
        issues: [{ reason: "proposal must contain screen, root, or nodes" }],
      },
      semantic: {
        missingChannels: ["content", "state", "events", "transitions", "bindings"],
        issues: [],
      },
    },
  })

  assert.match(prompt, /complete replacement/i)
  assert.match(prompt, /not a patch/i)
  assert.match(prompt, /top-level `screen`/)
  assert.match(prompt, /screen\.id must be exactly `root`/)
  assert.match(prompt, /structure.*component/i)
  assert.match(prompt, /expected channels/i)
})

test("toLlmUiIrProductSummary exposes stable user-facing status without raw proposal data", async () => {
  const run = await runLlmUiIrHarness({
    input: {
      prompt: "Create a submit form",
      expectedChannels: ["state", "events", "transitions", "bindings"],
    },
    proposal: JSON.stringify(makeDocument({ bindings: [] })),
    maxRepairAttempts: 1,
    repair: async () => JSON.stringify(makeDocument({ bindings: [] })),
  })

  const summary = toLlmUiIrProductSummary(run)
  assert.equal(summary.status, "rejected")
  assert.deepEqual(summary.missingChannels, ["state", "events", "transitions", "bindings"])
  assert.equal(summary.clarificationRequired, false)
  assert.equal(summary.repairAttemptCount, 1)
  assert.ok(Array.isArray(summary.projectionLosses))
  assert.equal(Object.prototype.hasOwnProperty.call(summary, "proposal"), false)
  assert.equal(Object.prototype.hasOwnProperty.call(summary, "input"), false)
})
