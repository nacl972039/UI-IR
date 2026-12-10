import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import path from "node:path"
import {
  UI_IR_ABLATION_CHANNELS,
  createWebResearchCases,
  createWebResearchAblationCases,
  createWebResearchDatasetManifest,
  createStandardUiIrAblationCases,
} from "../src/benchmarks.js"

test("creates one controlled ablation for every semantic channel gap", () => {
  const cases = createStandardUiIrAblationCases({})
  assert.equal(cases.length, 12 * UI_IR_ABLATION_CHANNELS.length)
  for (const channel of UI_IR_ABLATION_CHANNELS) {
    const variants = cases.filter((item) => item.ablationChannel === channel)
    assert.equal(variants.length, 12)
    assert.ok(variants.every((item) => item.caseId.includes(".ablation." + channel)))
    assert.ok(variants.every((item) => !item.activeChannels.includes(channel)))
  }
})

test("channel ablation does not remove unrelated behavior channels", () => {
  const cases = createStandardUiIrAblationCases({})
  const stateVariant = cases.find((item) => item.caseId === "interactive-form.web.ablation.state")
  assert.ok(stateVariant)
  assert.equal(stateVariant.sourceDoc.states.length, 0)
  assert.ok(stateVariant.sourceDoc.events.length > 0)
  assert.ok(stateVariant.sourceDoc.transitions.length > 0)
  assert.ok(stateVariant.sourceDoc.bindings.length > 0)
  assert.match(stateVariant.projectedCode, /form-email|Account form/)
})

test("creates twelve deterministic Web research cases with stable splits", () => {
  const first = createWebResearchCases({})
  const second = createWebResearchCases({})
  assert.equal(first.length, 12)
  assert.deepEqual(first.map((item) => item.caseId), second.map((item) => item.caseId))
  assert.deepEqual(first.map((item) => item.split), [
    "development", "development", "development", "development",
    "development", "development", "regression", "regression",
    "regression", "held-out", "held-out", "held-out",
  ])
  assert.ok(first.every((item) => item.platform === "web" && item.projectedCode.includes("data-ui-ir-id")))
  assert.ok(first.some((item) => item.variant === "long-copy"))
  assert.ok(first.some((item) => item.variant === "asset-density"))
  assert.ok(first.some((item) => item.variant === "accessibility"))
  const form = first.find((item) => item.caseId === "interactive-form.web.baseline")
  assert.equal(form.workflow.steps[0].action, "click")
  assert.equal(form.workflow.assertions.length, 7)
})

test("creates a research dataset registry without inventing external Stitch samples", () => {
  const manifest = createWebResearchDatasetManifest({})
  assert.equal(manifest.name, "ui-ir-web-research-v1")
  assert.equal(manifest.cases.filter((entry) => entry.target === "web").length, 84)
  assert.ok(manifest.cases.every((entry) => entry.provenance.sourceId && entry.provenance.importedAt))
  assert.ok(manifest.cases.some((entry) => entry.provenance.ablationChannel === "events"))
})

test("creates six explicit ablation variants for every Web research base case", () => {
  const cases = createWebResearchAblationCases({})
  assert.equal(cases.length, 72)
  assert.ok(cases.every((item) => item.baseCaseId && item.ablationChannel && item.caseId.includes(".ablation.")))
  const staticEvents = cases.find((item) => item.caseId === "static-page.web.baseline.ablation.events")
  assert.equal(staticEvents.ablationChannel, "not-applicable")
  assert.equal(staticEvents.provenance.requestedAblationChannel, "events")
})

test("ships a reproducible Web research dataset registry with six blocked Stitch slots", async () => {
  const filePath = path.resolve("docs/research/datasets/ui-ir-v1/manifest.json")
  const manifest = JSON.parse(await readFile(filePath, "utf8"))
  assert.equal(manifest.name, "ui-ir-web-research-v1")
  assert.equal(manifest.cases.filter((entry) => entry.provenance.sourceTool === "ui-ir-standard-benchmark").length, 84)
  assert.equal(manifest.cases.filter((entry) => entry.provenance.sourceTool === "stitch").length, 6)
  assert.equal(manifest.cases.filter((entry) => entry.eligibilityStatus === "blocked").length, 6)
  for (const entry of manifest.cases.filter((candidate) => candidate.eligibilityStatus === "eligible")) {
    await readFile(path.resolve(entry.sourcePath), "utf8")
    await readFile(path.resolve(entry.expectedArtifactPath), "utf8")
    await readFile(path.resolve(entry.expectedWorkflowPath), "utf8")
    if (entry.expectedScreenshotPath) await readFile(path.resolve(entry.expectedScreenshotPath))
  }
})
