import test from "node:test"
import assert from "node:assert/strict"
import { importUiIrDocument, normalizeDesignTokens } from "../src/index.js"

test("package entry exposes independent UI-IR normalization API", () => {
  const doc = importUiIrDocument({
    source: "stitch",
    rootId: "root",
    nodes: { root: { id: "root", type: "List", children: [] } },
  })
  assert.equal(doc.kind, "ui-ir")
  assert.equal(typeof normalizeDesignTokens, "function")
})
