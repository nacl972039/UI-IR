import test from "node:test"
import assert from "node:assert/strict"
import {
  createUiIrDocument,
  projectUiIrWithEvidence,
  projectUiIr,
  roundTripUiIrV1,
} from "../src/index.js"
import { adaptUiIrWebRuntimeObservation, verifyUiIrWebRuntime } from "../src/runtime-web.js"

const FULL_WEB_CONTRACT = {
  version: "1",
  target: "web",
  channels: {
    intent: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    structure: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    tokens: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    content: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    assets: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    state: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    events: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    transitions: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    bindings: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    provenance: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    lossBudget: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
    slots: { support: "partial", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
  },
}

function source(options = {}) {
  return createUiIrDocument({
    name: "roundtrip-v1",
    screen: {
      id: "root",
      type: "Card",
      props: {},
      children: [
        { id: "title", type: "Text", props: { content: "Hello" }, children: [] },
        { id: "hero", type: "Image", props: { src: "asset://hero" }, children: [] },
      ],
    },
    tokens: { color: { bg: { $value: "#fff" } } },
    intent: { goal: "show hero", constraints: [{ id: "c1", kind: "accessible", value: true }] },
    states: [{ id: "state:form:loading", kind: "State", name: "loading", value: true }],
    events: [{ id: "event:form:submit", kind: "Event", name: "submit" }],
    transitions: [{ id: "transition:form:submit", kind: "Transition", event: "event:form:submit", from: "idle", to: "loading" }],
    bindings: [{ id: "binding:form:value", kind: "Binding", target: "form.value", source: "state:form.value" }],
    capabilities: FULL_WEB_CONTRACT,
    provenance: { sourceTool: "roundtrip-test", sourceFormat: "ui-json", normalizedBy: "test" },
    ...options,
  })
}

test("RoundTrip v1 returns traceable channels and an inconclusive static verdict", async () => {
  const document = source()
  const result = await roundTripUiIrV1(document, "web")

  assert.equal(result.target, "web")
  assert.match(result.artifact, /data-ui-ir-manifest="0\.1"/)
  assert.ok(result.evidenceMap.entries.length > 0)
  assert.ok(result.extractedDocument)
  assert.deepEqual(result.extractedChannels.intent, result.sourceChannels.intent)
  assert.equal(result.channelDelta.content.status, "retained")
  assert.equal(result.channelDelta.assets.status, "retained")
  assert.equal(result.verification.runtimeVerdict.status, "unavailable")
  assert.equal(result.equivalence, "inconclusive")
})

test("RoundTrip v1 reports visible text and asset mutations as failed", async () => {
  const document = source()
  const projection = projectUiIrWithEvidence(document, "web", { capabilityContract: FULL_WEB_CONTRACT })
  const textIndex = projection.artifact.lastIndexOf("Hello")
  const artifact = projection.artifact.slice(0, textIndex)
    + "Changed"
    + projection.artifact.slice(textIndex + "Hello".length)
    .replace("asset://hero", "asset://tampered")

  const result = await roundTripUiIrV1(document, "web", {
    projectedCode: artifact,
    capabilityContract: FULL_WEB_CONTRACT,
  })

  assert.equal(result.channelDelta.content.status, "lost")
  assert.equal(result.channelDelta.assets.status, "lost")
  assert.equal(result.verification.artifactVerdict, "fail")
  assert.equal(result.equivalence, "failed")
})

test("RoundTrip v1 marks ordinary HTML behavior as unknown", async () => {
  const document = source()
  const artifact = projectUiIr(document, "web")
  const result = await roundTripUiIrV1(document, "web", {
    projectedCode: artifact,
    capabilityContract: FULL_WEB_CONTRACT,
  })

  assert.equal(result.channelDelta.behavior.status, "unknown")
  assert.equal(result.verification.channels.state.status, "unknown")
  assert.equal(result.verification.channels.events.status, "unknown")
})

test("RoundTrip v1 classifies explicitly budgeted slot loss as partial", async () => {
  const document = source({
    lossBudget: { allowed: ["slots"], records: [] },
    screen: {
      id: "root",
      type: "Card",
      props: {},
      slots: { footer: [{ id: "footer", type: "Text", props: { content: "Footer" }, children: [] }] },
      children: [],
    },
  })
  const result = await roundTripUiIrV1(document, "web", { capabilityContract: FULL_WEB_CONTRACT })

  assert.equal(result.channelDelta.slots.status, "lost")
  assert.equal(result.verification.criticalLossCount, 0)
  assert.equal(result.equivalence, "partial")
})

test("RoundTrip v1 never claims native extraction is lossless", async () => {
  const document = source()
  const result = await roundTripUiIrV1(document, "compose")

  assert.notEqual(result.equivalence, "lossless")
  assert.ok(["inconclusive", "partial", "failed"].includes(result.equivalence))
  assert.equal(result.extractedDocument.screen.children.length, 0)
})

test("RoundTrip v1 accepts adapted Web DOM evidence without claiming behavior runtime losslessness", async () => {
  const document = source()
  const projection = projectUiIrWithEvidence(document, "web", { capabilityContract: FULL_WEB_CONTRACT })
  const manifest = JSON.parse(projection.artifact.match(/<script[^>]*data-ui-ir-manifest="0\.1"[^>]*>([\s\S]*?)<\/script>/i)[1])
  const observation = adaptUiIrWebRuntimeObservation(verifyUiIrWebRuntime(projection.artifact, manifest))
  const result = await roundTripUiIrV1(document, "web", {
    capabilityContract: FULL_WEB_CONTRACT,
    observation,
    requiredRuntimeChannels: ["structure", "content", "assets"],
  })
  assert.equal(result.verification.runtimeVerdict.status, "pass")
  assert.notEqual(result.equivalence, "lossless")
  assert.equal(result.equivalence, "inconclusive")
})

test("RoundTrip v1 does not accept an evidence map as a Web runtime manifest", async () => {
  const document = source()
  const projection = projectUiIrWithEvidence(document, "web", { capabilityContract: FULL_WEB_CONTRACT })
  const raw = verifyUiIrWebRuntime(projection.artifact, projection.evidenceMap)
  const observation = adaptUiIrWebRuntimeObservation(raw)
  const result = await roundTripUiIrV1(document, "web", { capabilityContract: FULL_WEB_CONTRACT, observation })
  assert.equal(result.verification.runtimeVerdict.status, "fail")
  assert.equal(result.equivalence, "failed")
})
