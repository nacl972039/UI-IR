import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { importUiIrDocument } from "../src/index.js"

test("Stitch import records unsupported semantics instead of silently dropping them", async () => {
  const fixture = JSON.parse(await readFile(new URL("./fixtures/stitch-realistic.json", import.meta.url), "utf8"))
  const doc = importUiIrDocument(fixture)
  assert.equal(doc.screen.children[0].slots.leading[0].id, "title")
  assert.equal(doc.screen.children[0].slots.leading[0].kind, "Content")
  assert.equal(doc.extensions.vendorExtension.revision, 3)
  assert.ok(doc.lossBudget.records.some((record) => record.path === "nodes.screen.responsive"))
  assert.ok(doc.lossBudget.records.some((record) => record.path === "nodes.card.interaction"))
})
