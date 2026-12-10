import test from "node:test"
import assert from "node:assert/strict"
import { access, readFile } from "node:fs/promises"
import path from "node:path"
import { createIndependentReference, validateIndependentReference } from "../src/robustness.js"
import {
  WEB_MUTATION_KINDS,
  applyWebMutation,
  evaluateMutationDetection,
  runMutationBattery,
} from "../src/robustness.js"
import { createUiIrDocument } from "../src/core.js"
import { inspectUiIrArtifact, projectUiIrWithEvidence } from "../src/evidence.js"
import { renderWebHtml } from "../src/research-export.js"
import { runUiIrWebWorkflow } from "../src/workflow-web.js"
import { createWebResearchCases, createWebResearchWorkflow } from "../src/benchmarks.js"

const referenceInput = {
  caseId: "static-page.web.independent-reference",
  family: "static-page",
  target: "web",
  referenceSource: "manual-browser-render:v1",
  oracleMethod: "manual-semantic-review-and-chromium-screenshot",
  generatorVersion: "manual-v1",
  screenshotDigest: "fnv1a32-01234567",
  expectedSemanticObservations: { ids: ["root", "title"], roles: { title: "heading" } },
  provenance: { sourceTool: "manual-reference", sourceId: "manual:static-page:v1", importedAt: "2026-09-19" },
  license: { status: "internal-authorized" },
  privacyStatus: "redacted",
}

test("independent reference requires an oracle that is not the projector", () => {
  const reference = createIndependentReference(referenceInput)
  assert.equal(validateIndependentReference(reference).valid, true)
  assert.equal(reference.oracleMethod, referenceInput.oracleMethod)
  assert.throws(() => createIndependentReference({ ...referenceInput, oracleMethod: "projector-output" }), /independent oracle/i)
})

test("independent reference rejects missing provenance, license, or privacy gate", () => {
  const result = validateIndependentReference({ ...referenceInput, provenance: {}, license: {}, privacyStatus: "blocked" })
  assert.equal(result.valid, false)
  assert.ok(result.issues.some((issue) => issue.includes("provenance")))
  assert.ok(result.issues.some((issue) => issue.includes("license")))
  assert.ok(result.issues.some((issue) => issue.includes("privacyStatus")))
})

test("web mutation battery declares the nine required adversarial mutations", () => {
  assert.deepEqual(WEB_MUTATION_KINDS, [
    "text",
    "asset",
    "marker",
    "runtime-hook",
    "event-handler",
    "initial-state",
    "transition-target",
    "binding-target",
    "accessibility",
  ])
})

test("mutation detection keeps expected loss separate from actual detection", () => {
  const detected = evaluateMutationDetection({
    mutation: { kind: "text", expectedChannel: "content" },
    result: { status: "fail", losses: [{ field: "content", severity: "critical" }] },
  })
  assert.deepEqual(detected, { detected: true, falsePass: false, falseFail: false, expectedChannel: "content" })

  const missed = evaluateMutationDetection({
    mutation: { kind: "event-handler", expectedChannel: "events" },
    result: { status: "pass", losses: [] },
  })
  assert.deepEqual(missed, { detected: false, falsePass: true, falseFail: false, expectedChannel: "events" })

  const unrelatedFailure = evaluateMutationDetection({
    mutation: { kind: "events", expectedChannel: "events" },
    result: { status: "fail", losses: [{ field: "content", severity: "critical" }] },
  })
  assert.deepEqual(unrelatedFailure, { detected: false, falsePass: false, falseFail: true, expectedChannel: "events" })
})

test("mutation battery reports recall and false-pass rate by channel", async () => {
  const result = await runMutationBattery({
    cases: [{ caseId: "form", artifact: "<button data-ui-ir-id=\"submit\">Submit</button>" }],
    mutations: [
      { kind: "text", expectedChannel: "content", mutate: (artifact) => artifact.replace("Submit", "Wrong") },
      { kind: "event-handler", expectedChannel: "events", mutate: (artifact) => artifact.replace("button", "div") },
    ],
    runCase: async ({ artifact, mutation }) => ({
      status: artifact.includes("Wrong") || mutation.kind === "event-handler" ? "fail" : "pass",
      losses: artifact.includes("Wrong") ? [{ field: "content", severity: "critical" }] : [{ field: "events", severity: "critical" }],
    }),
  })
  assert.equal(result.caseCount, 1)
  assert.equal(result.mutationCount, 2)
  assert.equal(result.detectionRecall, 1)
  assert.equal(result.falsePassRate, 0)
  assert.equal(result.byChannel.content.detectionRecall, 1)
  assert.equal(result.byChannel.events.detectionRecall, 1)
})

test("mutation battery bootstraps detection metrics by base-case cluster", async () => {
  const input = {
    cases: [
      { caseId: "form-a", baseCaseId: "form", artifact: "<button>A</button>" },
      { caseId: "form-b", baseCaseId: "form", artifact: "<button>B</button>" },
      { caseId: "card", baseCaseId: "card", artifact: "<div>Card</div>" },
    ],
    mutations: [{ kind: "text", mutate: (artifact) => artifact + "-mutated" }],
    runCase: ({ case: benchmarkCase }) => ({
      status: benchmarkCase.baseCaseId === "form" ? "fail" : "pass",
      losses: benchmarkCase.baseCaseId === "form" ? [{ field: "content" }] : [],
    }),
  }
  const first = await runMutationBattery({ ...input, bootstrapSamples: 32, seed: "cluster-mutation" })
  const second = await runMutationBattery({ ...input, bootstrapSamples: 32, seed: "cluster-mutation" })
  assert.equal(first.clusterCount, 2)
  assert.equal(first.detectionRecall, 0.5)
  assert.equal(first.falsePassRate, 0.5)
  assert.deepEqual(first.confidenceIntervals, second.confidenceIntervals)
  assert.deepEqual(first.bootstrap, { unit: "baseCaseId", seed: "cluster-mutation", samples: 32, confidence: 0.95 })
  assert.ok(first.confidenceIntervals.detectionRecall)
  assert.ok(first.confidenceIntervals.falsePassRate)
})

test("mutation application records provenance and does not mutate the input string", () => {
  const original = "<h1 data-ui-ir-id=\"title\">Original</h1>"
  const result = applyWebMutation(original, { kind: "text", target: "Original", replacement: "Mutated" })
  assert.equal(original, "<h1 data-ui-ir-id=\"title\">Original</h1>")
  assert.equal(result.artifact, "<h1 data-ui-ir-id=\"title\">Mutated</h1>")
  assert.equal(result.mutation.kind, "text")
  assert.equal(result.mutation.expectedChannel, "content")
})

test("initial-state mutation targets runtime state rather than only the trace manifest", () => {
  const artifact = '<script type="application/ui-ir+json">{"value":true}</script><script>(function(){const state={"state:loading":true}})()</script>'
  const result = applyWebMutation(artifact, { kind: "initial-state" })
  assert.equal(result.mutation.applied, true)
  assert.match(result.artifact, /"state:loading":false/)
  assert.match(result.artifact, /"value":true/)
})

test("text mutation targets visible marker content instead of inline trace metadata", () => {
  const document = createUiIrDocument({
    name: "mutation-visible-text",
    screen: { id: "root", type: "List", children: [{ id: "title", type: "Text", props: { content: "Original" } }] },
  })
  const artifact = projectUiIrWithEvidence(document, "web", { traceable: true, runtime: "workflow" }).artifact
  const result = applyWebMutation(artifact, { kind: "text", uiIrId: "title", replacement: "Mutated" })
  assert.match(result.artifact, /data-ui-ir-id="title"[^>]*>Mutated</)
  assert.match(result.artifact, /\"text\":\"Original\"/) // inline trace metadata remains unchanged
  assert.equal(result.mutation.applied, true)
})

test("text mutation does not silently edit trace metadata when no visible target exists", () => {
  const artifact = '<script type="application/ui-ir+json">{"text":"Original"}</script>'
  const result = applyWebMutation(artifact, { kind: "text", target: "Original", replacement: "Mutated" })
  assert.equal(result.artifact, artifact)
  assert.equal(result.mutation.applied, false)
})

test("slot-aware Web research projection renders named-slot content without changing the default", () => {
  const benchmarkCase = [...createWebResearchCases({})].find((entry) => entry.caseId === "reusable-card.web.baseline")
  const defaultArtifact = renderWebHtml(benchmarkCase.sourceDoc, { traceable: true, runtime: "workflow" })
  const slotAwareArtifact = renderWebHtml(benchmarkCase.sourceDoc, { traceable: true, runtime: "workflow", renderSlots: true })

  assert.doesNotMatch(defaultArtifact, /data-ui-ir-id="reusable-card-title"/)
  assert.match(slotAwareArtifact, /data-ui-ir-id="reusable-card-title"[^>]*data-ui-ir-slot="leading"[^>]*>Reusable card title</)
  assert.match(slotAwareArtifact, /data-ui-ir-id="reusable-card-action"[^>]*>Open</)
})

test("slot-aware artifact evidence retains declared named slots only when rendered", () => {
  const benchmarkCase = [...createWebResearchCases({})].find((entry) => entry.caseId === "reusable-card.web.baseline")
  const document = structuredClone(benchmarkCase.sourceDoc)
  document.capabilities.web.push("slots")
  const defaultArtifact = renderWebHtml(document, { traceable: true, runtime: "workflow" })
  const slotAwareArtifact = renderWebHtml(document, { traceable: true, runtime: "workflow", renderSlots: true })
  const unlabelledArtifact = slotAwareArtifact.replace(/ data-ui-ir-slot="(?:leading|trailing)"/g, "")
  const defaultSlots = inspectUiIrArtifact(document, defaultArtifact, "web").entries.find((entry) => entry.channel === "slots")
  const unlabelledSlots = inspectUiIrArtifact(document, unlabelledArtifact, "web").entries.find((entry) => entry.channel === "slots")
  const slotAwareSlots = inspectUiIrArtifact(document, slotAwareArtifact, "web").entries.find((entry) => entry.channel === "slots")

  assert.equal(defaultSlots.status, "lost")
  assert.equal(unlabelledSlots.status, "lost")
  assert.equal(slotAwareSlots.status, "retained")
})

test("marker mutation edits a visible node without corrupting runtime scripts", () => {
  const artifact = '<script>document.querySelector("[data-ui-ir-id=\\"title\\"]")</script><div data-ui-ir-id="title">Title</div>'
  const result = applyWebMutation(artifact, { kind: "marker" })
  assert.equal(result.mutation.applied, true)
  assert.match(result.artifact, /<div data-ui-ir-id="mutated-marker">Title<\/div>/)
  assert.match(result.artifact, /document\.querySelector\("\[data-ui-ir-id=\\"title\\"\]"\)/)
})

test("marker mutation keeps a generated Web runtime executable", async () => {
  const benchmarkCase = [...createWebResearchCases({})].find((entry) => entry.caseId === "interactive-form.web.baseline")
  const mutated = applyWebMutation(benchmarkCase.projectedCode, { kind: "marker" })
  const observation = await runUiIrWebWorkflow(mutated.artifact, createWebResearchWorkflow("interactive-form", { oracle: "external" }), { oracle: "external", actionTimeoutMs: 100, assertionTimeoutMs: 100 })
  assert.equal(observation.mode, "browser-workflow")
  assert.equal((observation.evidence?.console || []).some((entry) => /missing \)/i.test(entry.message)), false)
})

test("mutation battery keeps no-op mutations out of detection rates", async () => {
  const result = await runMutationBattery({
    cases: [{ caseId: "static", artifact: "<div data-ui-ir-id=\"title\">Text</div>" }],
    mutations: [{ kind: "initial-state" }],
    runCase: () => ({ status: "pass", losses: [] }),
  })
  assert.equal(result.mutationCount, 1)
  assert.equal(result.applicableMutationCount, 0)
  assert.equal(result.notApplicableCount, 1)
  assert.equal(result.detectionRecall, null)
  assert.equal(result.falsePassRate, null)
})

test("mutation battery marks inactive semantic channels as not-applicable", async () => {
  let executed = false
  const result = await runMutationBattery({
    cases: [{ caseId: "static", activeChannels: ["content"], artifact: "<div data-ui-ir-id=\"title\">Text</div>" }],
    mutations: [{ kind: "event-handler" }],
    runCase: () => { executed = true; return { status: "fail" } },
  })
  assert.equal(executed, false)
  assert.equal(result.notApplicableCount, 1)
  assert.equal(result.entries[0].mutation.notApplicableReason, "channel is inactive for this case")
})

test("mutation battery marks behavior channels without an oracle as not-applicable", async () => {
  let executed = false
  const result = await runMutationBattery({
    cases: [{ caseId: "static", activeChannels: ["bindings"], observableChannels: ["structure"], artifact: "<div></div>" }],
    mutations: [{ kind: "binding-target" }],
    runCase: () => { executed = true; return { status: "fail" } },
  })
  assert.equal(executed, false)
  assert.equal(result.notApplicableCount, 1)
  assert.equal(result.entries[0].mutation.notApplicableReason, "channel has no declared external oracle")
})

test("transition and binding mutations change runtime-observable behavior", async () => {
  const document = createUiIrDocument({
    name: "mutation-runtime-observable",
    screen: {
      id: "root",
      type: "List",
      children: [
        { id: "submit", type: "Button", props: { label: "Submit" } },
      ],
    },
    states: [{ id: "state:form:loading", value: true }, { id: "state:form:error", value: false }],
    events: [{ id: "event:submit", nodeId: "submit", trigger: "tap" }],
    transitions: [{ id: "transition:submit", event: "event:submit", from: "state:form:loading", to: "state:form:error" }],
    bindings: [{ id: "binding:submit", nodeId: "submit", source: "state:form:loading", target: "props.disabled", mode: "state" }],
  })
  const artifact = projectUiIrWithEvidence(document, "web", { traceable: true, runtime: "workflow" }).artifact
  const workflow = {
    steps: [{ id: "submit", action: "click", target: { uiIrId: "submit" } }],
    assertions: [
      { id: "transition", afterStep: "submit", channel: "transitions", observable: { type: "attribute", selector: "html", name: "data-ui-ir-transition-transition:submit" }, expected: "applied" },
      { id: "binding", afterStep: "submit", channel: "bindings", observable: { type: "attribute", selector: "html", name: "data-ui-ir-binding-binding:submit" }, expected: "applied" },
    ],
  }
  const transitionArtifact = applyWebMutation(artifact, { kind: "transition-target" }).artifact
  const bindingArtifact = applyWebMutation(artifact, { kind: "binding-target" }).artifact
  const transitionObservation = await runUiIrWebWorkflow(transitionArtifact, workflow, { oracle: "external" })
  const bindingObservation = await runUiIrWebWorkflow(bindingArtifact, workflow, { oracle: "external" })
  assert.equal(transitionObservation.channels.transitions, "fail")
  assert.equal(bindingObservation.channels.bindings, "fail")
})

test("external oracle observes user-visible state, transition, and binding changes", async () => {
  const benchmarkCase = [...createWebResearchCases({})].find((entry) => entry.caseId === "interactive-form.web.baseline")
  const workflow = createWebResearchWorkflow("interactive-form", { oracle: "external" })
  const baseline = await runUiIrWebWorkflow(benchmarkCase.projectedCode, workflow, { oracle: "external" })
  assert.equal(baseline.status, "pass")
  assert.equal(baseline.channels.state, "pass")
  assert.equal(baseline.channels.transitions, "pass")
  assert.equal(baseline.channels.bindings, "pass")

  const stateMutation = applyWebMutation(benchmarkCase.projectedCode, { kind: "initial-state" })
  const mutatedState = await runUiIrWebWorkflow(stateMutation.artifact, workflow, { oracle: "external" })
  assert.equal(mutatedState.channels.state, "fail")

  const transitionMutation = applyWebMutation(benchmarkCase.projectedCode, { kind: "transition-target" })
  const mutatedTransition = await runUiIrWebWorkflow(transitionMutation.artifact, workflow, { oracle: "external" })
  assert.equal(mutatedTransition.channels.transitions, "fail")

  const bindingMutation = applyWebMutation(benchmarkCase.projectedCode, { kind: "binding-target" })
  const mutatedBinding = await runUiIrWebWorkflow(bindingMutation.artifact, workflow, { oracle: "external" })
  assert.equal(mutatedBinding.channels.bindings, "fail")
})

test("external event oracle distinguishes a handled event from a captured click", async () => {
  const document = createUiIrDocument({
    name: "mutation-event-observable",
    screen: { id: "root", type: "List", children: [{ id: "submit", type: "Button", props: { label: "Submit" } }] },
    states: [{ id: "state:form:loading", value: true }],
    events: [{ id: "event:submit", nodeId: "submit", trigger: "tap" }],
  })
  const artifact = projectUiIrWithEvidence(document, "web", { traceable: true, runtime: "workflow" }).artifact
  const workflow = {
    steps: [{ id: "submit", action: "click", target: { uiIrId: "submit" } }],
    assertions: [{ id: "event-handled", afterStep: "submit", channel: "events", observable: { type: "event", selector: "[data-ui-ir-id=\"submit\"]", event: "click" }, expected: [{ type: "click", defaultPrevented: true }] }],
  }
  const baseline = await runUiIrWebWorkflow(artifact, workflow, { oracle: "external" })
  const mutated = await runUiIrWebWorkflow(applyWebMutation(artifact, { kind: "event-handler" }).artifact, workflow, { oracle: "external" })
  assert.equal(baseline.channels.events, "pass")
  assert.equal(mutated.channels.events, "fail")
})

test("independent reference registry contains three auditable Web baselines", async () => {
  const registryPath = path.resolve("docs/research/datasets/ui-ir-v1/independent/registry.json")
  const registry = JSON.parse(await readFile(registryPath, "utf8"))
  assert.equal(registry.references.length, 3)
  for (const reference of registry.references) {
    assert.equal(validateIndependentReference(reference).valid, true)
    await access(path.resolve(reference.sourcePath))
    await access(path.resolve(reference.screenshotPath))
    assert.match(reference.screenshotDigest, /^fnv1a32-/)
  }
})
