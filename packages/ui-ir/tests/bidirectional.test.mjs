import test from "node:test"
import assert from "node:assert/strict"
import { createUiIrDocument, projectUiIr, extractUiIrFromCode, roundTripUiIr, summarizeUiIrChannels } from "../src/index.js"

test("extracts confirmed content and assets from generated web code", () => {
  const source = createUiIrDocument({
    name: "code-source",
    screen: {
      id: "root",
      type: "List",
      children: [
        { id: "title", type: "Text", props: { content: "Hello" } },
        { id: "hero", type: "Image", props: { src: "asset://hero" } },
      ],
    },
  })
  const artifact = projectUiIr(source, "web")
  const extracted = extractUiIrFromCode(artifact, "web")
  assert.equal(extracted.kind, "ui-ir")
  assert.ok(extracted.screen.children.some((node) => node.kind === "Content" && node.text === "Hello"))
  assert.ok(extracted.screen.children.some((node) => node.kind === "Asset"))
  assert.ok(extracted.lossBudget.records.some((record) => record.field === "structure"))
})

test("round trip reports channel deltas instead of claiming lossless recovery", async () => {
  const source = createUiIrDocument({
    name: "round-trip",
    screen: { id: "root", type: "List", children: [{ id: "title", type: "Text", props: { content: "Hello" } }] },
    states: [{ id: "state:form:loading", kind: "State", name: "loading", value: true }],
    events: [{ id: "event:form:submit", kind: "Event", name: "submit" }],
    transitions: [{ id: "transition:form:submit", kind: "Transition", event: "event:form:submit" }],
    bindings: [{ id: "binding:form:value", kind: "Binding", target: "form.value" }],
  })
  const result = await roundTripUiIr(source, "web")
  assert.equal(result.target, "web")
  assert.ok(result.extractedDocument)
  assert.ok(result.delta.missingChannels.includes("state"))
  assert.ok(result.delta.missingChannels.includes("events"))
  assert.ok(result.delta.missingChannels.includes("transitions"))
  assert.ok(result.delta.missingChannels.includes("bindings"))
  assert.ok(!result.delta.missingChannels.includes("behavior"))
  assert.equal(result.lossless, false)
})

test("summarizes the experimental channel model without changing the canonical schema", () => {
  const doc = createUiIrDocument({ name: "summary", screen: { id: "root", type: "List", children: [] } })
  const summary = summarizeUiIrChannels(doc)
  assert.deepEqual(Object.keys(summary), ["intent", "structure", "tokens", "content", "assets", "behavior", "provenance", "lossBudget"])
  assert.equal(summary.intent, null)
  assert.equal(summary.structure.rootId, "root")
})

test("reports provenance and loss budget deltas only when source metadata is non-empty", async () => {
  const source = createUiIrDocument({
    name: "metadata-round-trip",
    screen: { id: "root", type: "List", children: [] },
    provenance: { sourceTool: "stitch", sourceFormat: "stitch-json", normalizedBy: "test" },
    lossBudget: {
      allowed: [],
      records: [{ path: "screen.interaction", field: "events", reason: "source event graph" }],
    },
  })
  const result = await roundTripUiIr(source, "web")
  assert.ok(result.delta.missingChannels.includes("provenance"))
  assert.ok(result.delta.missingChannels.includes("lossBudget"))
})

test("accepts an experimental projected artifact override for round-trip analysis", async () => {
  const source = createUiIrDocument({
    name: "mutated-round-trip",
    screen: {
      id: "root",
      type: "List",
      children: [
        { id: "title", type: "Text", props: { content: "Hello" } },
        { id: "hero", type: "Image", props: { src: "asset://hero" } },
      ],
    },
  })
  const projected = projectUiIr(source, "web")
  const result = await roundTripUiIr(source, "web", {
    projectedCode: projected.replace("Hello", "Changed").replace("asset://hero", "asset://other"),
  })
  assert.ok(result.delta.missingChannels.includes("content"))
  assert.ok(result.delta.missingChannels.includes("assets"))
  assert.equal(result.lossless, false)
})
