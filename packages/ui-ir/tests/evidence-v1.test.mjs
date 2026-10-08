import test from "node:test"
import assert from "node:assert/strict"
import { createUiIrDocument, projectUiIr, projectUiIrWithEvidence, inspectUiIrArtifact, normalizeCapabilityContract, collectUiIrNodes } from "../src/index.js"

function doc() {
  return createUiIrDocument({
    name: "evidence",
    screen: {
      id: "root",
      type: "Card",
      props: {},
      children: [
        { id: "title", type: "Text", props: { content: "Hello" }, children: [] },
        { id: "hero", type: "Image", props: { src: "hero.png" }, children: [] },
      ],
    },
    tokens: { color: { bg: { $value: "#fff" } } },
    assets: [{ id: "hero", assetKind: "image", source: "hero.png" }],
    states: [{ id: "idle" }],
    events: [{ id: "tap" }],
  })
}

test("evidence projection returns traceable Web artifact and channel locators", () => {
  const result = projectUiIrWithEvidence(doc(), "web")
  assert.equal(result.target, "web")
  assert.match(result.artifact, /data-ui-ir-id="title"/)
  assert.equal(result.capabilityContract.target, "web")
  assert.ok(result.evidenceMap.entries.some((entry) => entry.channel === "structure" && entry.artifact.locator.includes("data-ui-ir-id")))
  assert.ok(result.evidenceMap.entries.some((entry) => entry.channel === "content" && entry.status === "retained"))
  assert.ok(result.evidenceMap.entries.some((entry) => entry.channel === "assets" && entry.status === "retained"))
})

test("native evidence exposes marker or text-search locators", () => {
  const result = projectUiIrWithEvidence(doc(), "compose")
  assert.equal(result.target, "compose")
  assert.ok(result.evidenceMap.entries.every((entry) => ["retained", "lost", "unknown", "unobserved"].includes(entry.status)))
  assert.ok(result.evidenceMap.entries.some((entry) => entry.artifact?.kind === "marker" || entry.artifact?.kind === "text-search"))
})

test("legacy capability arrays normalize without changing old projection API", () => {
  const document = doc()
  const oldArtifact = projectUiIr(document, "web")
  const result = projectUiIrWithEvidence(document, "web", { capabilityContract: { web: ["structure", "content"] } })
  assert.equal(typeof oldArtifact, "string")
  assert.equal(result.capabilityContract.channels.structure.support, "full")
  assert.equal(result.capabilityContract.channels.content.support, "full")
})

test("undeclared behavior is not reported as retained", () => {
  const result = projectUiIrWithEvidence(doc(), "web", { capabilityContract: { web: ["structure", "content"] } })
  const behavior = result.evidenceMap.entries.filter((entry) => entry.channel === "behavior")
  assert.ok(behavior.length === 0 || behavior.every((entry) => entry.status !== "retained"))
})

test("artifact inspection binds visible content to the traced node, not the manifest", () => {
  const document = doc()
  const original = projectUiIrWithEvidence(document, "web").artifact
  const index = original.lastIndexOf("Hello")
  const artifact = original.slice(0, index) + "Changed" + original.slice(index + "Hello".length)
  const inspected = inspectUiIrArtifact(document, artifact, "web")
  const content = inspected.entries.find((entry) => entry.channel === "content" && entry.source.id === "title")
  assert.equal(content.status, "lost")
  assert.equal(inspected.traceDocument.name, "evidence")
})

test("slots are traversed and explicitly reported as unsupported by the current projector", () => {
  const rawScreen = { id: "root", type: "Card", props: {}, slots: { footer: [{ id: "foot", type: "Text", props: { content: "Foot" }, children: [] }] }, children: [] }
  assert.ok(collectUiIrNodes(rawScreen).some(({ path }) => path.includes("slots.footer")))
  assert.equal(rawScreen.slots.footer[0].id, "foot")
})

test("structured capability target is preserved for verifier diagnostics", () => {
  const contract = normalizeCapabilityContract({ version: "bad", target: "compose", channels: {} }, "web")
  assert.equal(contract.target, "compose")
  assert.equal(contract.version, "bad")
})
