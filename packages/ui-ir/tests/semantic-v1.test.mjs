import test from "node:test"
import assert from "node:assert/strict"
import { createUiIrDocument } from "../src/core.js"
import { importUiIrDocument } from "../src/importers.js"
import {
  normalizeIntent,
  normalizeCapabilityContract,
  collectUiIrNodes,
  summarizeUiIrBehavior,
  summarizeUiIrChannelsV1,
} from "../src/semantic.js"

test("canonical documents always expose an empty intent", () => {
  const document = createUiIrDocument({
    name: "empty-intent",
    screen: { id: "root", type: "List", props: {}, children: [] },
  })

  assert.deepEqual(document.intent, { goal: null, constraints: [] })
})

test("import migrates extensions.intent while preserving unknown extensions", () => {
  const document = importUiIrDocument({
    kind: "ui-ir",
    extensions: {
      intent: { goal: "Checkout", constraints: [{ id: "c1", kind: "fast" }] },
      vendor: { revision: 3 },
    },
    screen: { id: "root", kind: "Screen", children: [] },
  })

  assert.deepEqual(document.intent, {
    goal: "Checkout",
    constraints: [{ id: "c1", kind: "fast", severity: "required" }],
  })
  assert.deepEqual(document.extensions.vendor, { revision: 3 })
  assert.equal(Object.hasOwn(document.extensions, "intent"), false)
})

test("legacy capability arrays become a target-scoped capability contract", () => {
  const contract = normalizeCapabilityContract({ web: ["structure", "tokens"] }, "web")

  assert.equal(contract.version, "1")
  assert.equal(contract.target, "web")
  assert.deepEqual(contract.channels.structure, {
    support: "full",
    evidence: ["declaration", "artifact"],
    maxVerification: "artifact",
  })
  assert.deepEqual(contract.channels.tokens, {
    support: "full",
    evidence: ["declaration", "artifact"],
    maxVerification: "artifact",
  })
})

test("behavior summary reports dangling transition and binding references", () => {
  const document = importUiIrDocument({
    screen: {
      id: "root",
      kind: "Screen",
      children: [{ id: "button", kind: "Component", component: "Button", children: [] }],
    },
    states: [{ id: "state:button:default", kind: "State", nodeId: "button" }],
    events: [{ id: "event:button:tap", kind: "Event", nodeId: "button" }],
    transitions: [{ id: "t1", from: "missing-state", to: "state:button:default", event: "missing-event" }],
    bindings: [{ id: "b1", nodeId: "missing-node", source: "state:missing.checked", target: "state.checked" }],
  })

  const summary = summarizeUiIrBehavior(document)
  assert.deepEqual(summary.dangling.map((item) => item.path), [
    "transitions.t1.from",
    "transitions.t1.event",
    "bindings.b1.nodeId",
    "bindings.b1.source",
  ])
  assert.equal(summary.transitions.length, 1)
  assert.equal(summary.bindings.length, 1)
})

test("behavior summary resolves object references by id, name, or value", () => {
  const summary = summarizeUiIrBehavior({
    screen: { id: "root", children: [{ id: "button" }] },
    states: [{ id: "state:button:default", name: "idle", value: "default" }],
    events: [{ id: "event:button:tap", name: "tap", value: "tap" }],
    transitions: [{ id: "t1", from: { name: "idle" }, to: { id: "state:button:default" }, event: { value: "tap" } }],
    bindings: [{ id: "b1", nodeId: { id: "button" }, source: "state:button:default.checked", target: "state.checked" }],
  })

  assert.equal(summary.valid, true)
  assert.deepEqual(summary.dangling, [])
})

test("channel summary is stable after importing a canonical document twice", () => {
  const source = importUiIrDocument({
    name: "stable",
    intent: { goal: "Browse", constraints: [] },
    tokens: { color: { primary: { $value: "#000" } } },
    screen: {
      id: "root",
      kind: "Screen",
      children: [{ id: "copy", kind: "Content", text: "Hello", children: [] }],
    },
  })
  const twice = importUiIrDocument(source)

  assert.deepEqual(summarizeUiIrChannelsV1(twice), summarizeUiIrChannelsV1(source))
  assert.deepEqual(twice.intent, source.intent)
  assert.deepEqual(twice.extensions, source.extensions)
})

test("normalizeIntent uses explicit intent before legacy extension intent", () => {
  assert.deepEqual(
    normalizeIntent({ goal: "Explicit", constraints: [] }, { intent: { goal: "Legacy" } }),
    { goal: "Explicit", constraints: [] },
  )
})

test("Stitch normalization is idempotent and preserves importedFrom provenance", () => {
  const first = importUiIrDocument({
    source: "stitch",
    rootId: "root",
    nodes: {
      root: { id: "root", type: "List", children: [{ id: "copy", type: "Text", props: { content: "Hello" }, children: [] }] },
    },
  })
  const second = importUiIrDocument(first)

  assert.deepEqual(second, first)
  assert.deepEqual(second.extensions.importedFrom, { source: "stitch", format: "stitch" })
})

test("legacy intent migration preserves opaque and conflicting intent data", () => {
  const legacyIntent = {
    goal: "Legacy",
    constraints: [{ id: "c1", kind: "fast", value: true, customRule: { operator: "lt" } }],
    customGoalPolicy: "strict",
  }
  const document = importUiIrDocument({
    kind: "ui-ir",
    intent: { goal: "Explicit", constraints: [] },
    extensions: { intent: legacyIntent },
    screen: { id: "root", kind: "Screen", children: [] },
  })

  assert.deepEqual(document.intent, { goal: "Explicit", constraints: [] })
  assert.deepEqual(document.extensions.intent, legacyIntent)
})

test("structured capability contracts retain invalid fields for Verify", () => {
  const raw = {
    version: "future",
    target: "compose",
    channels: {
      structure: { support: "unknown", evidence: ["declaration", "mystery"], maxVerification: "mystery", vendor: { x: 1 } },
    },
  }

  assert.deepEqual(normalizeCapabilityContract(raw, "web"), raw)
})

test("collectUiIrNodes returns cloned graph metadata for children and slots", () => {
  const source = {
    id: "root",
    kind: "Screen",
    children: [{ id: "main", kind: "Container", children: [] }],
    slots: { footer: [{ id: "foot", kind: "Content", text: "Footer" }] },
  }
  const nodes = collectUiIrNodes(source)

  assert.deepEqual(nodes.map(({ path, parentId, slot, index }) => ({ path, parentId, slot, index })), [
    { path: "screen", parentId: undefined, slot: undefined, index: undefined },
    { path: "screen.children[0]", parentId: "root", slot: undefined, index: 0 },
    { path: "screen.slots.footer[0]", parentId: "root", slot: "footer", index: 0 },
  ])
  nodes[1].node.id = "changed"
  assert.equal(source.children[0].id, "main")
})

test("behavior summary validates event bindings and dotted local state aliases", () => {
  const summary = summarizeUiIrBehavior({
    screen: { id: "root", children: [{ id: "button", kind: "Component" }] },
    states: [{ id: "state:button:checked", nodeId: "button", name: "checked" }],
    events: [{ id: "event:button:tap", nodeId: "button", name: "tap" }],
    bindings: [
      { id: "valid-state", nodeId: "button", source: "state:button.checked" },
      { id: "valid-event", nodeId: "button", source: "event:button:tap" },
      { id: "bad-event", nodeId: "button", source: "event:missing:tap" },
      { id: "empty-node", nodeId: {}, source: "state:button.checked" },
      { id: "empty-source", nodeId: "button", source: {} },
    ],
  })

  assert.deepEqual(summary.dangling.map((item) => item.path), [
    "bindings.bad-event.source",
    "bindings.empty-node.nodeId",
    "bindings.empty-source.source",
  ])
})

test("channel summary exposes semantic subchannels", () => {
  const summary = summarizeUiIrChannelsV1({
    intent: { goal: "x", constraints: [] },
    screen: { id: "root", slots: { footer: [{ id: "foot", kind: "Content", text: "x", accessibility: { label: "x" }, responsive: { when: "wide" } }] }, children: [] },
    states: [{ id: "s" }],
    events: [{ id: "e" }],
    transitions: [{ id: "t" }],
    bindings: [{ id: "b" }],
  })

  assert.deepEqual(
    Object.fromEntries(["intent", "structure", "tokens", "content", "assets", "behavior", "provenance", "lossBudget", "state", "events", "transitions", "bindings", "slots", "accessibility", "responsive"].map((key) => [key, summary[key]])),
    { intent: true, structure: true, tokens: false, content: true, assets: false, behavior: true, provenance: false, lossBudget: false, state: true, events: true, transitions: true, bindings: true, slots: true, accessibility: true, responsive: true },
  )
})
