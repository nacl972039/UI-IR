import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

const privateNames = [
  "layout-internal", "createLayoutView", "analyzeLayoutPreflight", "resolveLayoutCandidates",
  "evaluateLayoutCandidate", "deriveLayoutObligations", "layoutExtentQueryKey",
  "validateLayoutMeasurementPacks", "findLayoutMeasurement", "resolveLayoutCapability",
  "resolveLayoutCapabilities", "verifyLayoutProjection", "lowerLayoutArtifact", "describeLayoutTextContent",
  "auditLayoutArtifact", "probeLayoutMeasurements", "WEB_GEOMETRY_ADAPTER_VERSION", "collectWebGeometry", "calibrateWebGeometry",
  "compareWebLayoutGeometry", "judgeLayoutRelation", "createWebGeometryAdapter", "buildLayoutRelations",
]
function detectPublicBoundaryLeaks({ exports = [], declarations = "", canonical = "" }) {
  return [
    ...exports.filter(name => privateNames.some(term => name.includes(term))).map(name => "export:" + name),
    ...privateNames.filter(term => declarations.includes(term)).map(term => "declaration:" + term),
    ...["layout-internal", "ui-ir-layout-view.internal.v1", "uiir.layout.measurements.v1", "uiir.layout.geometry.v1"]
      .filter(term => canonical.includes(term)).map(term => "canonical:" + term),
  ]
}
test("public entry and declarations contain no internal layout exports", async () => {
  const api = await import("../src/index.js")
  const declarations = readFileSync(new URL("../src/index.d.ts", import.meta.url), "utf8")
  const canonical = readFileSync(new URL("../src/core.js", import.meta.url), "utf8")
  assert.deepEqual(detectPublicBoundaryLeaks({ exports: Object.keys(api), declarations, canonical }), [])
  assert.equal(readFileSync(new URL("../src/index.js", import.meta.url), "utf8").includes("layout-internal"), false)
})
test("boundary detector rejects private export, type, and canonical leaks", () => {
  assert.deepEqual(detectPublicBoundaryLeaks({
    exports: ["publicApi", "layout-internal-secret"],
    declarations: "export function collectWebGeometry(): unknown",
    canonical: "layout-internal: field",
  }), ["export:layout-internal-secret", "declaration:collectWebGeometry", "canonical:layout-internal"])
})
test("boundary detector rejects private symbols without the directory prefix", () => {
  for (const name of privateNames.slice(1)) {
    assert.ok(detectPublicBoundaryLeaks({ exports: [name] }).includes("export:" + name))
    assert.ok(detectPublicBoundaryLeaks({ declarations: "export const " + name + ": unknown" }).includes("declaration:" + name))
  }
})
test("protected public and canonical files match the pre-implementation byte hashes", () => {
  const expected = {
  "projectors.js": "858b47c94698a244a2b980d6c41c8ebfb5ea98b1a524f650a7c0dd6dc65719f3",
  "traceable.js": "a95e1c14b2ce0e7c17a5bebca8127584e7d3ace84716b3f9ade6b27c94fcce84",
  "index.js": "c37766daa335ce87e1c93f91891784b43bd6dce773162418e1458ebab31ab317",
  "index.d.ts": "57ddb55b20125766bf86dee53b5c44d1149774c7043c3df8599c234936631e78",
  "core.js": "94c87366e18ffe2f1943028b785e4791b3094f102c00979e1f1ac6ba97081e59",
  "protocol.js": "fbc79b526444daf42e125b1bd9ba807370019c25ad9b4f91f6c50bb52e02c9d1",
  "validation.js": "ee42a958ba16f0c18706bd7e8590987489e3313a82b36516688888a8544f34c1"
}
  for (const [name, hash] of Object.entries(expected)) {
    const actual = createHash("sha256").update(readFileSync(new URL("../src/" + name, import.meta.url))).digest("hex")
    assert.equal(actual, hash, name)
  }
})

test("all actual internal exports are guarded independently of the configured name list", async () => {
  const { readdirSync } = await import("node:fs")
  const directory = new URL("../src/layout-internal/", import.meta.url)
  const files = readdirSync(directory).filter(name => name.endsWith(".js"))
  const names = new Set()
  for (const file of files) {
    const module = await import(new URL(file, directory))
    Object.keys(module).forEach(name => names.add(name))
  }
  for (const name of names) {
    assert.ok(detectPublicBoundaryLeaks({ exports: [name] }).includes("export:" + name), name + ": public export")
    assert.ok(detectPublicBoundaryLeaks({ declarations: "export const " + name + ": unknown" })
      .includes("declaration:" + name), name + ": public type declaration")
  }
})
