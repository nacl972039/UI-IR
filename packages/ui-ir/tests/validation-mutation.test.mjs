import test from "node:test"
import assert from "node:assert/strict"
import { createUiIrDocument, projectUiIr, validateUiIrCase } from "../src/index.js"

const document = createUiIrDocument({
  name: "mutation-sensitivity",
  screen: {
    id: "root",
    type: "List",
    children: [
      { id: "title", type: "Text", props: { content: "Original title" } },
      { id: "body", type: "Text", props: { content: "Original body" } },
    ],
  },
})

test("verification rejects a projection that only contains markers inside comments", async () => {
  const artifact = "/* " + projectUiIr(document, "web") + " */"
  const report = await validateUiIrCase({ sourceDoc: document, projectedCode: artifact, platform: "web" })
  assert.equal(report.verdict, "fail")
  assert.ok(report.losses.some((loss) => loss.field === "projection"))
})

test("verification records content loss when projected text is replaced", async () => {
  const artifact = projectUiIr(document, "web").replaceAll("Original title", "Unrelated title").replaceAll("Original body", "Unrelated body")
  const report = await validateUiIrCase({ sourceDoc: document, projectedCode: artifact, platform: "web" })
  assert.equal(report.verdict, "fail")
  assert.ok(report.losses.some((loss) => loss.field === "content"))
})
