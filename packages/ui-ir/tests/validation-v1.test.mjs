import test from "node:test"
import assert from "node:assert/strict"
import {
  createUiIrDocument,
  projectUiIrWithEvidence,
  verifyUiIrProjectionV1,
} from "../src/index.js"

function source(options = {}) {
  return createUiIrDocument({
    name: "verify-v1",
    screen: {
      id: "root",
      type: "Card",
      props: {},
      children: [
        { id: "title", type: "Text", props: { content: "Hello" }, children: [] },
      ],
    },
    tokens: { color: { bg: { $value: "#fff" } } },
    capabilities: {
      web: ["structure", "content", "tokens"],
    },
    ...options,
  })
}

test("Verify v1 separates declaration, artifact, and unavailable runtime evidence", async () => {
  const document = source()
  const projection = projectUiIrWithEvidence(document, "web")
  const report = await verifyUiIrProjectionV1({ document, target: "web", projection })

  assert.equal(report.declarationVerdict, "pass")
  assert.equal(report.artifactVerdict, "pass")
  assert.equal(report.runtimeVerdict.status, "unavailable")
  assert.equal(report.verdict, "inconclusive")
})

test("Verify v1 fails an unapproved critical artifact loss", async () => {
  const document = source({
    screen: {
      id: "root",
      type: "Card",
      props: {},
      slots: { footer: [{ id: "footer", type: "Text", props: { content: "Footer" }, children: [] }] },
      children: [],
    },
  })
  const projection = projectUiIrWithEvidence(document, "web")
  const report = await verifyUiIrProjectionV1({ document, target: "web", projection })

  assert.equal(report.verdict, "fail")
  assert.ok(report.criticalLossCount > 0)
  assert.ok(report.losses.some((loss) => loss.field === "slots" && loss.allowed === false))
})

test("Verify v1 accepts an explicitly budgeted channel loss", async () => {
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
  const projection = projectUiIrWithEvidence(document, "web")
  const report = await verifyUiIrProjectionV1({ document, target: "web", projection })

  assert.equal(report.criticalLossCount, 0)
  assert.ok(report.losses.some((loss) => loss.field === "slots" && loss.allowed === true))
  assert.equal(report.verdict, "inconclusive")
})

test("Verify v1 reports artifact mutation as an artifact failure", async () => {
  const document = source()
  const projection = projectUiIrWithEvidence(document, "web")
  const index = projection.artifact.lastIndexOf("Hello")
  const artifact = projection.artifact.slice(0, index) + "Changed" + projection.artifact.slice(index + "Hello".length)
  const mutated = { ...projection, artifact }
  const report = await verifyUiIrProjectionV1({ document, target: "web", projection: mutated })

  assert.equal(report.artifactVerdict, "fail")
  assert.equal(report.verdict, "fail")
  assert.ok(report.losses.some((loss) => loss.field === "content"))
})

test("Verify v1 treats trace manifest semantic tampering as a critical artifact loss", async () => {
  const document = source({ intent: { goal: "original", constraints: [] } })
  const projection = projectUiIrWithEvidence(document, "web")
  const artifact = projection.artifact.replace('"goal":"original"', '"goal":"tampered"')
  const report = await verifyUiIrProjectionV1({ document, target: "web", projection: { ...projection, artifact } })

  assert.equal(report.artifactVerdict, "fail")
  assert.equal(report.verdict, "fail")
  assert.ok(report.losses.some((loss) => loss.field === "artifact" || loss.field === "intent"))
})

test("Verify v1 rejects a target-mismatched capability contract", async () => {
  const document = source()
  const projection = projectUiIrWithEvidence(document, "web")
  const report = await verifyUiIrProjectionV1({
    document,
    target: "web",
    projection: {
      ...projection,
      capabilityContract: { ...projection.capabilityContract, target: "compose" },
    },
  })

  assert.equal(report.declarationVerdict, "fail")
  assert.equal(report.verdict, "fail")
})

test("Verify v1 rejects a missing capability contract", async () => {
  const document = source({ capabilities: {} })
  const projection = projectUiIrWithEvidence(document, "web", { capabilityContract: {} })
  const report = await verifyUiIrProjectionV1({ document, target: "web", projection: { ...projection, capabilityContract: undefined } })

  assert.equal(report.declarationVerdict, "fail")
  assert.equal(report.artifactVerdict, "pass")
  assert.equal(report.verdict, "fail")
})

test("Verify v1 fails when a pass observation contains a failed channel", async () => {
  const document = source()
  const projection = projectUiIrWithEvidence(document, "web")
  const report = await verifyUiIrProjectionV1({
    document,
    target: "web",
    projection,
    observation: { status: "pass", channels: { content: "fail" }, losses: [{ path: "runtime.title.text", field: "content", reason: "changed" }] },
  })
  assert.equal(report.runtimeVerdict.status, "fail")
  assert.equal(report.verdict, "fail")
  assert.ok(report.losses.some((loss) => loss.path === "runtime.title.text" && loss.field === "content"))
})

test("Verify v1 treats missing required runtime channels as inconclusive", async () => {
  const document = source()
  const projection = projectUiIrWithEvidence(document, "web")
  const report = await verifyUiIrProjectionV1({
    document,
    target: "web",
    projection,
    observation: { status: "pass", channels: { structure: "pass" } },
  }, { requiredRuntimeChannels: ["structure", "content"] })
  assert.equal(report.runtimeVerdict.status, "unavailable")
  assert.equal(report.verdict, "inconclusive")
})

test("Verify v1 applies runtime loss budget by exact path or channel only", async () => {
  const document = source({ lossBudget: { allowed: ["screen.title"], records: [] } })
  const projection = projectUiIrWithEvidence(document, "web")
  const report = await verifyUiIrProjectionV1({
    document,
    target: "web",
    projection,
    observation: { status: "fail", channels: { content: "fail" }, losses: [{ path: "runtime.title.text", field: "content", reason: "changed" }] },
  })
  assert.ok(report.losses.some((loss) => loss.path === "runtime.title.text" && loss.allowed === false))

  const channelBudget = source({ lossBudget: { allowed: ["content"], records: [] } })
  const channelProjection = projectUiIrWithEvidence(channelBudget, "web")
  const channelReport = await verifyUiIrProjectionV1({
    document: channelBudget,
    target: "web",
    projection: channelProjection,
    observation: { status: "fail", channels: { content: "fail" }, losses: [{ path: "runtime.title.text", field: "content", reason: "changed" }] },
  })
  assert.ok(channelReport.losses.some((loss) => loss.path === "runtime.title.text" && loss.allowed === true))
})

test("Verify v1 derives runtime gates from active maxVerification runtime channels", async () => {
  const document = source({
    capabilities: {
      version: "1",
      target: "web",
      channels: {
        structure: { support: "full", evidence: ["declaration", "artifact", "runtime"], maxVerification: "runtime" },
        content: { support: "full", evidence: ["declaration", "artifact"], maxVerification: "artifact" },
      },
    },
  })
  const projection = projectUiIrWithEvidence(document, "web")
  const report = await verifyUiIrProjectionV1({ document, target: "web", projection, observation: { status: "pass", channels: { content: "pass" } } })
  assert.equal(report.runtimeVerdict.status, "unavailable")
  assert.equal(report.verdict, "inconclusive")
})
