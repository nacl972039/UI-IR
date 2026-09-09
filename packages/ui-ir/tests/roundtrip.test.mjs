import test from "node:test"
import assert from "node:assert/strict"
import { importUiIrDocument } from "../src/index.js"

test("canonical re-import preserves asset channels and behavior graph", () => {
  const source = {
    kind: "ui-ir",
    version: "0.1",
    name: "roundtrip",
    screen: {
      id: "root",
      kind: "Screen",
      children: [
        { id: "hero", kind: "Asset", assetKind: "image", source: "asset://hero", props: { src: "asset://hero" } },
      ],
    },
    assets: [{ id: "asset:hero", kind: "Asset", assetKind: "image", source: "asset://hero", nodeId: "hero" }],
    states: [{ id: "state:form:loading", kind: "State", name: "loading", value: true }],
    events: [{ id: "event:form:submit", kind: "Event", name: "submit" }],
    transitions: [{ id: "transition:form:submit", kind: "Transition", from: "idle", to: "loading" }],
    bindings: [{ id: "binding:form:submit", kind: "Binding", source: "form.submit", target: "event" }],
    provenance: { sourceTool: "test" },
    lossBudget: { allowed: [], records: [] },
    capabilities: { web: ["structure"] },
  }
  const result = importUiIrDocument(source)
  assert.equal(result.screen.children[0].assetKind, "image")
  assert.equal(result.screen.children[0].source, "asset://hero")
  assert.deepEqual(result.states, source.states)
  assert.deepEqual(result.events, source.events)
  assert.deepEqual(result.transitions, source.transitions)
  assert.deepEqual(result.bindings, source.bindings)
})
