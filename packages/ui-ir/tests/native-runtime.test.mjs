import test from "node:test"
import assert from "node:assert/strict"
import { deflateSync } from "node:zlib"
import {
  UI_IR_NATIVE_EVIDENCE_VERSION,
  NATIVE_UI_IR_TARGETS,
  createNativeEvidenceObservation,
  createNativeEvidenceRun,
  createNativeMetricVector,
  compareNativeSemanticTree,
  compareNativeScreenshot,
} from "../src/native-runtime.js"
import { createBenchmarkManifest } from "../src/protocol.js"

function tinyPng(red = 255) {
  const crc32 = (buffer) => {
    let crc = 0xffffffff
    for (const byte of buffer) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
    return (crc ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, checksum])
  }
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from([0, red, 0, 0, 255]))), chunk("IEND", Buffer.alloc(0))])
}

test("native evidence stays unavailable when compile and runtime tools are absent", () => {
  const observation = createNativeEvidenceObservation("compose")
  assert.equal(observation.version, UI_IR_NATIVE_EVIDENCE_VERSION)
  assert.ok(NATIVE_UI_IR_TARGETS.includes("compose"))
  assert.equal(observation.status, "unavailable")
  assert.equal(observation.targetSpecificRuntimeRetained, false)
  assert.equal(observation.channels.compile, "unavailable")
  assert.ok(observation.losses.some((loss) => loss.field === "compile"))
})

test("native evidence requires every execution channel before claiming retained runtime", () => {
  const observation = createNativeEvidenceObservation("flutter", {
    compile: "pass",
    runtime: "pass",
    semanticTree: "pass",
    screenshot: "pass",
  })
  assert.equal(observation.status, "pass")
  assert.equal(observation.targetSpecificRuntimeRetained, true)
  assert.deepEqual(observation.losses, [])
})

test("native evidence rejects unsupported targets", () => {
  assert.throws(() => createNativeEvidenceObservation("react-native"), /unsupported native target/)
})

test("native observations adapt into EvidenceRun and MetricVector without upgrading unknown declaration evidence", () => {
  const manifest = createBenchmarkManifest({
    caseId: "compose.runtime",
    family: "static-page",
    target: "compose",
    document: { version: "0.1", kind: "ui-ir", screen: { id: "root", kind: "Screen", children: [] } },
    artifact: "@Composable fun UiIrScreen() {}",
  })
  const observation = createNativeEvidenceObservation("compose", {
    compile: "pass",
    runtime: "pass",
    semanticTree: "pass",
    screenshot: "pass",
  })
  observation.environmentDigest = "fnv1a32-01234567"
  const evidenceRun = createNativeEvidenceRun(manifest, observation)
  const metrics = createNativeMetricVector(evidenceRun, observation)

  assert.equal(evidenceRun.status, "inconclusive")
  assert.equal(evidenceRun.declarationVerdict, "unknown")
  assert.equal(evidenceRun.artifactVerdict, "unknown")
  assert.equal(evidenceRun.runtimeVerdict.status, "pass")
  assert.equal(evidenceRun.channels.compile, "retained")
  assert.equal(metrics.compileSuccess, "pass")
  assert.equal(metrics.renderSuccess, "pass")
  assert.equal(metrics.visualStatus, "pass")
  assert.equal(metrics.behaviorScenarioPassRate, null)
  assert.equal(metrics.provenanceIntegrity, "pass")
})

test("native semantic comparison checks required node fields and actions", () => {
  const expected = {
    nodes: [{ id: "submit", role: "button", text: "Submit", enabled: true, actions: ["click"], label: "Submit", value: "" }],
  }
  const actual = { nodes: [{ id: "submit", role: "button", text: "Submit", enabled: true, actions: ["click"], label: "Submit", value: "" }] }
  const pass = compareNativeSemanticTree(actual, expected)
  assert.equal(pass.status, "pass")
  assert.deepEqual(pass.failures, [])
  const fail = compareNativeSemanticTree({ nodes: [{ id: "submit", role: "button", text: "Send", enabled: false, actions: [], label: "", value: "" }] }, expected)
  assert.equal(fail.status, "fail")
  assert.ok(fail.failures.some((failure) => failure.field === "text"))
  assert.ok(fail.failures.some((failure) => failure.field === "actions"))
})

test("native semantic comparison accepts compact expected ids and role maps", () => {
  const result = compareNativeSemanticTree(
    { nodes: [{ id: "submit", role: "button", text: "Submit", enabled: true, actions: ["click"] }] },
    { ids: ["submit"], roles: { submit: "button" }, texts: { submit: "Submit" }, actions: { submit: ["click"] } },
  )
  assert.equal(result.status, "pass")
})

test("native semantic XML maps Android class names and accessibility ids", () => {
  const actual = '<node class="android.widget.Button" content-desc="form-submit" text="Submit" enabled="true" clickable="true" />'
  const result = compareNativeSemanticTree(actual, { ids: ["form-submit"], roles: { "form-submit": "button" }, texts: { "form-submit": "Submit" }, actions: { "form-submit": ["click"] } })
  assert.equal(result.status, "pass")
})

test("native screenshot comparison preserves pass, fail, and unavailable boundaries", () => {
  const png = tinyPng()
  assert.equal(compareNativeScreenshot(png, png).status, "pass")
  assert.equal(compareNativeScreenshot(tinyPng(200), png).status, "fail")
  assert.equal(compareNativeScreenshot(Buffer.from("bad"), png).status, "unavailable")
  assert.equal(compareNativeScreenshot(png, null).status, "unavailable")
})

test("strict native retention requires semantic and visual comparisons", () => {
  const observation = createNativeEvidenceObservation("compose", {
    compile: "pass", runtime: "pass", semanticTree: "pass", screenshot: "pass",
  }, {
    strict: true,
    semanticComparison: { status: "pass" },
    visualComparison: { status: "pass" },
    behaviorFixture: { status: "pass" },
  })
  assert.equal(observation.targetSpecificRuntimeRetained, true)
  const unavailable = createNativeEvidenceObservation("compose", {
    compile: "pass", runtime: "pass", semanticTree: "pass", screenshot: "pass",
  }, { strict: true })
  assert.equal(unavailable.targetSpecificRuntimeRetained, false)
  assert.equal(unavailable.status, "unavailable")
})
