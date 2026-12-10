import test from "node:test"
import assert from "node:assert/strict"
import { chromium } from "playwright"
import {
  buildWebRuntimeHook,
  buildWebRuntimeDescriptor,
  runUiIrWebWorkflow,
  adaptUiIrWebWorkflowObservation,
} from "../src/workflow-web.js"
import { projectUiIrWithEvidence } from "../src/evidence.js"

const document = {
  screen: { kind: "Screen", id: "root", children: [{ kind: "Container", id: "submit", legacyType: "Button", props: { label: "Submit" }, children: [] }] },
  tokens: {},
  states: [{ id: "idle", value: true }, { id: "loading", value: false }, { id: "loadingCopy", value: false }],
  events: [{ id: "submit", trigger: "tap", nodeId: "submit" }],
  transitions: [{ id: "transition:submit", event: "submit", from: "idle", to: "loading" }],
  bindings: [{ id: "binding:value", source: "state:loading", target: "state:loadingCopy", mode: "state" }],
  capabilities: {
    version: "1",
    target: "web",
    channels: {
      structure: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
      content: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
      assets: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
      state: { support: "full", evidence: ["declaration", "artifact", "runtime"], maxVerification: "runtime" },
      events: { support: "full", evidence: ["declaration", "artifact", "runtime"], maxVerification: "runtime" },
      transitions: { support: "full", evidence: ["declaration", "artifact", "runtime"], maxVerification: "runtime" },
      bindings: { support: "full", evidence: ["declaration", "artifact", "runtime"], maxVerification: "runtime" },
    },
  },
}

function projectorArtifact() {
  const { artifact } = projectUiIrWithEvidence(document, "web", { traceable: true, runtime: "workflow" })
  return artifact
}

test("projector artifact includes manifest, runtime descriptor and runtime hook", () => {
  const artifact = projectorArtifact()
  assert.ok(artifact.includes('data-ui-ir-manifest="0.1"'))
  assert.ok(artifact.includes('data-ui-ir-runtime="workflow"'))
  assert.ok(artifact.includes("window.__UI_IR_RUNTIME__"))
  assert.ok(artifact.includes("behaviorChannels"))
})

function passesDeepEqual(actual, expected) {
  if (Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length) {
    return actual.every((item, index) => passesDeepEqual(item, expected[index]))
  }
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    for (const key of Object.keys(expected)) {
      if (key === "timestamp") continue
      if (!passesDeepEqual(actual[key], expected[key])) return false
    }
    return true
  }
  return actual === expected
}

test("Workflow runner fails on missing declaration", async () => {
  const observation = await runUiIrWebWorkflow(projectorArtifact(), null)
  assert.equal(observation.status, "fail")
  assert.ok(observation.losses.some((loss) => loss.path === "workflow"))
})

test("Workflow runner fails on duplicate step id", async () => {
  const workflow = {
    steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }, { id: "step-1", action: "click", target: { uiIrId: "submit" } }],
    assertions: [],
  }
  const observation = await runUiIrWebWorkflow(projectorArtifact(), workflow)
  assert.equal(observation.status, "fail")
  assert.ok(observation.losses.some((loss) => String(loss.path).includes("workflow.steps")))
})

test("Workflow adapter preserves unavailable when browser is missing", () => {
  const observation = adaptUiIrWebWorkflowObservation({
    status: "unavailable",
    channels: { state: "unavailable", events: "unavailable" },
    scenarios: [],
    losses: [],
    evidence: {},
  })
  assert.equal(observation.status, "unavailable")
  assert.equal(observation.channels.state, "unavailable")
})

test("Workflow adapter converts fail channels into fail observation", () => {
  const observation = adaptUiIrWebWorkflowObservation({
    status: "fail",
    channels: { transitions: "fail", events: "pass" },
    scenarios: [],
    losses: [],
    evidence: {},
  })
  assert.equal(observation.status, "fail")
  assert.equal(observation.channels.transitions, "fail")
})

test("Workflow runner reports unavailable when browser launch fails", async () => {
  const originalLaunch = chromium.launch
  chromium.launch = async () => {
    const error = new Error("browser launch failed")
    error.code = "ERR_LAUNCH_FAILED"
    throw error
  }
  try {
    const observation = await runUiIrWebWorkflow(projectorArtifact(), { steps: [], assertions: [] })
    assert.equal(observation.status, "unavailable")
    assert.ok(observation.losses.some((loss) => String(loss.reason || loss.field || "").includes("browser")))
  } finally {
    chromium.launch = originalLaunch
  }
})

test("Workflow runner reports fail when runtime hook is missing", async () => {
  const observation = await runUiIrWebWorkflow("<!DOCTYPE html><html><body><button data-ui-ir-id=\"submit\">Submit</button></body></html>", { steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }], assertions: [] })
  assert.equal(observation.status, "fail")
  assert.ok(observation.losses.some((loss) => loss.path === "runtime.hook"))
})

test("external oracle verifies visible DOM and browser events without reading runtime hook", async () => {
  const artifact = '<!DOCTYPE html><html><body><button data-ui-ir-id="submit">Submit</button><output data-ui-ir-id="status"></output><script>document.querySelector("[data-ui-ir-id=\\"submit\\"]").addEventListener("click", () => { document.querySelector("[data-ui-ir-id=\\"status\\"]").textContent = "Submitted" })</script></body></html>'
  const observation = await runUiIrWebWorkflow(artifact, {
    steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }],
    assertions: [
      { id: "visible-state", afterStep: "step-1", channel: "content", observable: { type: "text", selector: "[data-ui-ir-id=\"status\"]" }, expected: "Submitted" },
      { id: "click-event", afterStep: "step-1", channel: "events", observable: { type: "event", selector: "[data-ui-ir-id=\"submit\"]", event: "click" }, expected: [{ type: "click" }] },
    ],
  }, { oracle: "external" })
  assert.equal(observation.status, "pass")
  assert.equal(observation.evidence.runtimeHookAvailable, false)
  assert.equal(observation.channels.events, "pass")
  assert.equal(observation.channels.content, "pass")
})

test("external oracle observes projected transition and binding effects through DOM", async () => {
  const observation = await runUiIrWebWorkflow(projectorArtifact(), {
    steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }],
    assertions: [
      { id: "transition-status", afterStep: "step-1", channel: "transitions", observable: { type: "attribute", selector: "html", name: "data-ui-ir-transition-transition:submit" }, expected: "applied" },
      { id: "binding-status", afterStep: "step-1", channel: "bindings", observable: { type: "attribute", selector: "html", name: "data-ui-ir-binding-binding:value" }, expected: "applied" },
    ],
  }, { oracle: "external" })
  assert.equal(observation.status, "pass")
  assert.equal(observation.evidence.runtimeHookAvailable, false)
  assert.equal(observation.channels.transitions, "pass")
  assert.equal(observation.channels.bindings, "pass")
})

test("Workflow runner polls assertions and tolerates timestamp metadata", async () => {
  const observation = await runUiIrWebWorkflow(projectorArtifact(), {
    steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }],
    assertions: [
      { id: "assert-events", afterStep: "step-1", channel: "events", path: "window.__UI_IR_RUNTIME__.events", expected: [{ id: "submit", nodeId: "submit", trigger: "tap" }] },
      { id: "assert-transitions", afterStep: "step-1", channel: "transitions", path: "window.__UI_IR_RUNTIME__.transitions", expected: [{ status: "applied" }] },
    ],
  })
  assert.equal(observation.status, "pass")
  const eventsAssertion = observation.scenarios[0].assertions.find((item) => item.id === "assert-events")
  assert.ok(eventsAssertion)
  assert.ok(passesDeepEqual(eventsAssertion.actual, eventsAssertion.expected))
})

test("Workflow runner marks unobserved structure/content/assets as unavailable", async () => {
  const observation = await runUiIrWebWorkflow(projectorArtifact(), {
    steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }],
    assertions: [{ id: "assert-state", afterStep: "step-1", channel: "state", path: "window.__UI_IR_RUNTIME__.snapshot.loading", expected: true }],
  })
  assert.equal(observation.channels.structure, "unavailable")
  assert.equal(observation.channels.content, "unavailable")
  assert.equal(observation.channels.assets, "unavailable")
  assert.equal(observation.channels.state, "pass")
})

function matchesExpected(actual, expected) {
  if (Array.isArray(actual) || Array.isArray(expected)) {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false
    if (actual.length !== expected.length) return false
    return expected.every((value, index) => matchesExpected(actual[index], value))
  }

  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    return Object.keys(expected).every((key) => matchesExpected(actual[key], expected[key]))
  }

  return actual === expected
}

test("array length mismatch fails even if one item matches", () => {
  assert.equal(matchesExpected([{ id: "submit" }, { id: "extra" }], [{ id: "submit" }]), false)
})

test("object constraint ignores extra timestamp metadata", () => {
  assert.equal(matchesExpected({ id: "submit", nodeId: "submit", trigger: "tap", timestamp: 123 }, { id: "submit", nodeId: "submit", trigger: "tap" }), true)
})

test("two-step afterStep assertions execute immediately after each step", async () => {
  const workflow = {
    steps: [
      { id: "one", action: "click", target: { uiIrId: "submit" } },
      { id: "two", action: "click", target: { uiIrId: "submit" } },
    ],
    assertions: [
      { id: "assert-one", afterStep: "one", channel: "events", path: "window.__UI_IR_RUNTIME__.events", expected: [{ id: "submit" }] },
      { id: "assert-two", afterStep: "two", channel: "events", path: "window.__UI_IR_RUNTIME__.events", expected: [{ id: "submit" }] },
    ],
  }
  const observation = await runUiIrWebWorkflow(projectorArtifact(), workflow)
  assert.equal(observation.status, "pass")
  const assertOne = observation.scenarios[0].assertions.find((item) => item.id === "assert-one")
  const assertTwo = observation.scenarios[0].assertions.find((item) => item.id === "assert-two")
  assert.ok(assertOne)
  assert.ok(assertTwo)
  assert.equal(assertOne.passed, true)
  assert.equal(assertTwo.passed, true)
  assert.equal(Array.isArray(assertOne.actual) ? assertOne.actual.length : 0, 1)
  assert.equal(Array.isArray(assertTwo.actual) ? assertTwo.actual.length : 0, 1)
})

test("runtime descriptor script text is directly JSON.parseable", () => {
  const artifact = projectorArtifact()
  const match = artifact.match(/<script\b[^>]*data-ui-ir-runtime="workflow"[^>]*>([\s\S]*?)<\/script>/i)
  assert.ok(match, "runtime descriptor script should exist")
  const descriptorText = match[1].trim()
  let parsed
  try {
    parsed = JSON.parse(descriptorText)
  } catch (error) {
    assert.fail("descriptor should be valid JSON: " + error.message)
  }
  assert.equal(parsed.target, "web")
  assert.ok(Array.isArray(parsed.supportedActions))
  assert.ok(Array.isArray(parsed.behaviorChannels))
})

test("Workflow runner captures declared screenshots with deterministic evidence metadata", async () => {
  const observation = await runUiIrWebWorkflow(projectorArtifact(), {
    steps: [],
    assertions: [],
    screenshots: [{ id: "initial" }],
  })
  assert.equal(observation.status, "pass")
  assert.equal(observation.screenshots.length, 1)
  assert.equal(observation.screenshots[0].id, "initial")
  assert.equal(observation.screenshots[0].status, "pass")
  assert.match(observation.screenshots[0].digest, /^fnv1a32-/)
  assert.equal(observation.screenshots[0].config.network, "offline")
})
