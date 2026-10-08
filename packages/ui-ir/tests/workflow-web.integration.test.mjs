import test from "node:test"
import assert from "node:assert/strict"
import { runUiIrWebWorkflow } from "../src/workflow-web.js"
import { projectUiIrWithEvidence } from "../src/evidence.js"

const document = {
  screen: {
    kind: "Screen",
    id: "root",
    children: [
      {
        kind: "Container",
        id: "submit",
        legacyType: "Button",
        props: { label: "Submit" },
        children: [],
      },
    ],
  },
  tokens: {},
  states: [{ id: "idle", value: true }, { id: "loading", value: false }, { id: "loadingCopy", value: false }],
  events: [{ id: "submit", trigger: "tap", nodeId: "submit" }],
  transitions: [{ id: "transition:submit", event: "submit", from: "idle", to: "loading" }],
  bindings: [{ id: "binding:value", source: "state:loading", target: "state:loadingCopy", mode: "state" }],
}

function artifactFromProjector() {
  const { artifact } = projectUiIrWithEvidence(document, "web", { traceable: true, runtime: "workflow" })
  return artifact
}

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

test("click records event evidence", async () => {
  const artifact = artifactFromProjector()
  const observation = await runUiIrWebWorkflow(artifact, {
    steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }],
    assertions: [
      { id: "assert-1", afterStep: "step-1", channel: "events", path: "window.__UI_IR_RUNTIME__.events", expected: [{ id: "submit", nodeId: "submit", trigger: "tap" }] },
    ],
  })
  assert.ok(Array.isArray(observation.scenarios))
  assert.ok(observation.scenarios.length)
  const eventsAssertion = observation.scenarios[0].assertions.find((item) => item.id === "assert-1")
  assert.ok(eventsAssertion)
  const actualEvent = Array.isArray(eventsAssertion.actual) ? eventsAssertion.actual[0] : eventsAssertion.actual
  const expectedEvent = Array.isArray(eventsAssertion.expected) ? eventsAssertion.expected[0] : eventsAssertion.expected
  assert.ok(passesDeepEqual(actualEvent, expectedEvent))
  assert.equal(observation.scenarios[0].steps[0].status, "executed")
})

test("transition mismatch is reported", async () => {
  const badDoc = {
    ...document,
    transitions: [{ id: "transition:submit", event: "submit", from: "loading", to: "loading" }],
  }
  const { artifact } = projectUiIrWithEvidence(badDoc, "web", { traceable: true, runtime: "workflow" })
  const observation = await runUiIrWebWorkflow(artifact, {
    steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }],
    assertions: [{ id: "assert-1", afterStep: "step-1", channel: "transitions", path: "window.__UI_IR_RUNTIME__.transitions", expected: [{ status: "applied" }] }],
  })
  assert.equal(observation.status, "fail")
  assert.equal(observation.channels.transitions, "fail")
})

test("binding target updates from state", async () => {
  const observation = await runUiIrWebWorkflow(artifactFromProjector(), {
    steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }],
    assertions: [{ id: "assert-1", afterStep: "step-1", channel: "bindings", path: "window.__UI_IR_RUNTIME__.snapshot.loadingCopy", expected: true }],
  })
  assert.equal(observation.status, "pass")
  assert.ok(observation.scenarios[0].assertions.some((item) => item.passed && item.channel === "bindings"))
})

test("workflow assertions retain visible channels for a complete runtime gate", async () => {
  const observation = await runUiIrWebWorkflow(artifactFromProjector(), {
    steps: [{ id: "step-1", action: "click", target: { uiIrId: "submit" } }],
    assertions: [
      { id: "structure", afterStep: "step-1", channel: "structure", path: "window.__UI_IR_RUNTIME__.snapshot", expected: {} },
      { id: "content", afterStep: "step-1", channel: "content", path: "window.__UI_IR_RUNTIME__.snapshot", expected: {} },
      { id: "assets", afterStep: "step-1", channel: "assets", path: "window.__UI_IR_RUNTIME__.snapshot", expected: {} },
      { id: "state", afterStep: "step-1", channel: "state", path: "window.__UI_IR_RUNTIME__.snapshot.loading", expected: true },
      { id: "events", afterStep: "step-1", channel: "events", path: "window.__UI_IR_RUNTIME__.events", expected: [{ id: "submit", nodeId: "submit", trigger: "tap" }] },
      { id: "transitions", afterStep: "step-1", channel: "transitions", path: "window.__UI_IR_RUNTIME__.transitions", expected: [{ id: "transition:submit", eventId: "submit", from: "idle", to: "loading", status: "applied" }] },
      { id: "bindings", afterStep: "step-1", channel: "bindings", path: "window.__UI_IR_RUNTIME__.snapshot.loadingCopy", expected: true },
    ],
  })

  assert.equal(observation.status, "pass")
  assert.deepEqual(observation.channels, {
    structure: "pass",
    content: "pass",
    assets: "pass",
    state: "pass",
    events: "pass",
    transitions: "pass",
    bindings: "pass",
  })
})
