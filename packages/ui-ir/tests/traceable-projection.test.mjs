import test from "node:test"
import assert from "node:assert/strict"
import {
  createTraceableProjection,
  createUiIrDocument,
  verifyTraceableProjection,
} from "../src/index.js"

function createSource() {
  return createUiIrDocument({
    name: "cross-platform-trace",
    screen: {
      id: "root",
      type: "List",
      children: [
        { id: "title", type: "Text", props: { content: "Trace" } },
        { id: "submit", type: "Button", props: { label: "Submit" } },
      ],
    },
    tokens: { color: { bg: { $value: "#fff" } } },
    provenance: { sourceTool: "trace-test", sourceFormat: "ui-json" },
  })
}

test("creates a Web traceable projection with inline evidence", () => {
  const result = createTraceableProjection(createSource(), "web")
  assert.equal(result.target, "web")
  assert.equal(result.evidenceMode, "inline-visible")
  assert.match(result.artifact, /application\/ui-ir\+json/)
  assert.equal(result.manifest.kind, "ui-ir-trace-manifest")
  assert.equal(result.manifest.target, "web")
})

test("creates native traceable projections with a sidecar manifest", () => {
  for (const target of ["compose", "swiftui", "flutter"]) {
    const result = createTraceableProjection(createSource(), target)
    assert.equal(result.target, target)
    assert.equal(result.evidenceMode, "sidecar-source")
    assert.ok(result.artifact.length > 0)
    assert.equal(result.manifest.kind, "ui-ir-trace-manifest")
    assert.equal(result.manifest.target, target)
    assert.match(result.manifestFilename, /\.ui-ir\.json$/)
    assert.deepEqual(JSON.parse(result.manifestText), result.manifest)
  }
})

test("detects native source changes through the sidecar evidence digest", () => {
  const projection = createTraceableProjection(createSource(), "compose")
  const tamperedArtifact = projection.artifact.replace("Trace", "Changed")
  const result = verifyTraceableProjection(tamperedArtifact, projection.manifestText, "compose")

  assert.equal(result.evidenceValid, false)
  assert.ok(result.lossRecords.some((record) => record.field === "artifact"))
})

test("detects native source changes involving Unicode characters", () => {
  const source = createUiIrDocument({
    name: "unicode-trace",
    screen: { id: "root", type: "List", children: [{ id: "title", type: "Text", props: { content: "😀" } }] },
  })
  const projection = createTraceableProjection(source, "compose")
  const tamperedArtifact = projection.artifact.replace("😀", "😁")
  const result = verifyTraceableProjection(tamperedArtifact, projection.manifestText, "compose")

  assert.equal(result.evidenceValid, false)
  assert.ok(result.lossRecords.some((record) => record.field === "artifact"))
})

test("rejects malformed or target-mismatched trace manifests", () => {
  const projection = createTraceableProjection(createSource(), "swiftui")
  const malformed = verifyTraceableProjection(projection.artifact, "{", "swiftui")
  const wrongTarget = verifyTraceableProjection(projection.artifact, projection.manifestText, "flutter")

  assert.equal(malformed.evidenceValid, false)
  assert.ok(malformed.lossRecords.some((record) => record.field === "manifest"))
  assert.equal(wrongTarget.evidenceValid, false)
  assert.ok(wrongTarget.lossRecords.some((record) => record.field === "target"))
})

test("records missing native evidence digests instead of claiming integrity", () => {
  const projection = createTraceableProjection(createSource(), "flutter")
  const manifest = { ...projection.manifest }
  delete manifest.evidenceDigest

  const result = verifyTraceableProjection(projection.artifact, manifest, "flutter")

  assert.equal(result.evidenceValid, false)
  assert.ok(result.lossRecords.some((record) => record.field === "evidenceDigest"))
  assert.equal(result.manifest.evidenceDigest, undefined)
})

test("rejects native manifests that declare an unsupported digest algorithm", () => {
  const projection = createTraceableProjection(createSource(), "compose")
  const manifest = {
    ...projection.manifest,
    evidenceDigest: { algorithm: "unknown", value: "opaque" },
  }

  const result = verifyTraceableProjection(projection.artifact, manifest, "compose")

  assert.equal(result.evidenceValid, false)
  assert.ok(result.lossRecords.some((record) => record.field === "evidenceDigest"))
})

test("detects Web artifact changes during trace verification", () => {
  const projection = createTraceableProjection(createSource(), "web")
  const tamperedArtifact = projection.artifact.replace(">Trace</div>", ">Changed</div>")
  const result = verifyTraceableProjection(tamperedArtifact, projection.manifestText, "web")

  assert.equal(result.evidenceValid, false)
  assert.ok(result.lossRecords.some((record) => record.field === "artifact"))
})

test("requires the Web artifact to contain the declared inline manifest", () => {
  const projection = createTraceableProjection(createSource(), "web")
  const artifactWithoutManifest = projection.artifact.replace(/\s*<script type="application\/ui-ir\+json"[\s\S]*?<\/script>\n/, "")
  const result = verifyTraceableProjection(artifactWithoutManifest, projection.manifestText, "web")

  assert.equal(result.evidenceValid, false)
  assert.ok(result.lossRecords.some((record) => record.field === "manifest"))
})

test("rejects a Web artifact whose inline manifest differs from the supplied manifest", () => {
  const projection = createTraceableProjection(createSource(), "web")
  const tamperedArtifact = projection.artifact.replace('"name":"cross-platform-trace"', '"name":"tampered-trace"')
  const result = verifyTraceableProjection(tamperedArtifact, projection.manifestText, "web")

  assert.equal(result.evidenceValid, false)
  assert.ok(result.lossRecords.some((record) => record.field === "manifest"))
})

test("rejects unsupported traceable projection targets", () => {
  assert.throws(
    () => createTraceableProjection(createSource(), "react-native"),
    /unsupported target: react-native/,
  )
})
