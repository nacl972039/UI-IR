import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createWebResearchAblationCases, createWebResearchCases, createWebResearchDatasetManifest } from "../../packages/ui-ir/src/benchmarks.js"
import { captureWebScreenshot } from "../../packages/ui-ir/src/visual-web.js"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const outputPath = path.join(root, "docs/research/datasets/ui-ir-v1/manifest.json")

const stitchEntries = ["development", "development", "regression", "regression", "held-out", "held-out"].map((split, index) => ({
  datasetVersion: "1.0",
  caseId: "stitch.blocked." + String(index + 1).padStart(2, "0"),
  family: ["static-page", "reusable-card", "interactive-form"][index % 3],
  target: "web",
  split,
  sourcePath: "docs/research/datasets/ui-ir-v1/stitch/blocked-" + String(index + 1).padStart(2, "0") + "/source-ui-ir.json",
  expectedArtifactPath: null,
  expectedWorkflowPath: null,
  expectedScreenshotPath: null,
  activeChannels: [],
  provenance: {
    sourceTool: "stitch",
    sourceId: "stitch-pending-" + String(index + 1).padStart(2, "0"),
    importedAt: "2026-09-19",
    authorizationStatus: "pending",
    privacyReviewStatus: "pending",
  },
  license: { status: "pending-authorization" },
  privacyStatus: "redacted",
  eligibilityStatus: "blocked",
}))

const manifest = createWebResearchDatasetManifest({ stitchEntries, generatedAt: "2026-09-19" })
await mkdir(path.dirname(outputPath), { recursive: true })
const baseCases = createWebResearchCases({})
const ablationCases = createWebResearchAblationCases({})
for (const benchmarkCase of [...baseCases, ...ablationCases]) {
  const caseDirectory = path.join(root, path.dirname(benchmarkCase.sourcePath))
  await mkdir(caseDirectory, { recursive: true })
  await writeFile(path.join(root, benchmarkCase.sourcePath), JSON.stringify(benchmarkCase.sourceDoc, null, 2) + "\n", "utf8")
  await writeFile(path.join(root, benchmarkCase.expectedArtifactPath), benchmarkCase.projectedCode, "utf8")
  await writeFile(path.join(root, benchmarkCase.expectedWorkflowPath), JSON.stringify(benchmarkCase.workflow, null, 2) + "\n", "utf8")
}
for (const benchmarkCase of [...baseCases, ...ablationCases]) {
  const screenshot = await captureWebScreenshot(benchmarkCase.projectedCode, { viewport: { width: 390, height: 844 }, fullPage: true })
  const manifestEntry = manifest.cases.find((entry) => entry.caseId === benchmarkCase.caseId)
  if (screenshot.status === "pass") {
    await writeFile(path.join(root, benchmarkCase.expectedScreenshotPath), screenshot.screenshot)
  } else if (manifestEntry) {
    manifestEntry.expectedScreenshotPath = null
    for (const ablationEntry of manifest.cases.filter((entry) => entry.provenance?.baseCaseId === benchmarkCase.caseId)) ablationEntry.expectedScreenshotPath = null
  }
}
await writeFile(outputPath, JSON.stringify(manifest, null, 2) + "\n", "utf8")
process.stdout.write(outputPath + "\n")
