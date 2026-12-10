import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { normalizeUiInput, projectUiIr, verifyUiIrProjection } from "../src/index.js"

test("links a Stitch document through normalization, projection, and verification", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/stitch-realistic.json", import.meta.url), "utf8"))
  const document = normalizeUiInput(fixture)
  assert.equal(document.kind, "ui-ir")
  assert.ok(document.tokens.color.bg)
  const webArtifact = projectUiIr(document, "web")
  assert.equal(typeof webArtifact, "string")
  assert.match(webArtifact, /display:flex/)
  const report = await verifyUiIrProjection(document, webArtifact, "web", { caseId: "stitch-realistic.web" })
  assert.equal(report.platform, "web")
  assert.ok(report.capabilitySnapshot.source.structure)
  assert.equal(report.runtime.status, "unavailable")
})

test("rejects unknown projection targets", () => {
  const document = normalizeUiInput({ source: "stitch", nodes: { root: { id: "root", type: "List" } } })
  assert.throws(() => projectUiIr(document, "native-unknown"), /unsupported target/)
})
