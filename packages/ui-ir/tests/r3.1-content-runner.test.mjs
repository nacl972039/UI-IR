import test from "node:test"
import assert from "node:assert/strict"
import { access, mkdir, mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { applyWebMutation } from "../src/robustness.js"
import { createWebResearchCases } from "../src/benchmarks.js"
import { renderWebHtml } from "../src/research-export.js"
import { runUiIrWebWorkflow } from "../src/workflow-web.js"
import {
  R31_CONTENT_MUTATION_TEXT,
  createR31Document,
  createR31ContentWorkflow,
  resolveVisibleContentTarget,
  runR31ContentExperiment,
} from "../../../scripts/research/web-content-r3.1-runner.mjs"

function fakeEvidenceResult(_document, workflow, options) {
  const mutated = String(options.projectedArtifact).includes(R31_CONTENT_MUTATION_TEXT)
  const status = mutated ? "fail" : "pass"
  const channelStatus = mutated ? "fail" : "pass"
  const assertion = workflow.assertions[0]
  const actual = mutated ? R31_CONTENT_MUTATION_TEXT : assertion.expected
  const assertionResult = {
    id: assertion.id,
    channel: assertion.channel,
    actual,
    expected: assertion.expected,
    passed: !mutated,
  }
  const losses = mutated ? [{ field: "content", severity: "critical", allowed: false }] : []
  return {
    manifest: { caseId: options.caseId, family: options.family, target: "web", version: "1.1" },
    projection: { artifact: options.projectedArtifact },
    workflow: {
      status,
      channels: { content: channelStatus },
      scenarios: [{ status, steps: [], assertions: [assertionResult], losses }],
      losses,
      evidence: { browserAvailable: true, oracle: "external-observable" },
    },
    report: { version: "1", verdict: status, channels: { content: { status: channelStatus } }, losses },
    evidenceRun: {
      status,
      channels: { content: channelStatus },
      losses,
      evidence: { runtime: { channels: { content: channelStatus } }, environment: {} },
    },
    metrics: { criticalLossCount: mutated ? 1 : 0, renderSuccess: "pass", provenanceIntegrity: "pass" },
    visual: { status: "unavailable" },
  }
}

test("R3.1 resolves reusable-card content to the slot child instead of its parent", () => {
  const benchmarkCase = [...createWebResearchCases({})].find((entry) => entry.caseId === "reusable-card.web.baseline")
  const document = createR31Document(benchmarkCase.sourceDoc)
  const target = resolveVisibleContentTarget(document)

  assert.equal(target.status, "resolved")
  assert.equal(target.nodeId, "reusable-card-title")
  assert.match(target.path, /slots.leading/)
  assert.notEqual(target.nodeId, "reusable-card")
})

test("R3.1 target text follows the rendered content value in long-copy variants", () => {
  const benchmarkCase = [...createWebResearchCases({})].find((entry) => entry.caseId === "static-page.web.long-copy")
  const target = resolveVisibleContentTarget(createR31Document(benchmarkCase.sourceDoc))

  assert.equal(target.status, "resolved")
  assert.match(target.text, /extends the copy for deterministic content stress/)
})

test("R3.1 external content oracle distinguishes slot content mutation from the baseline", async () => {
  const benchmarkCase = [...createWebResearchCases({})].find((entry) => entry.caseId === "reusable-card.web.baseline")
  const document = createR31Document(benchmarkCase.sourceDoc)
  const target = resolveVisibleContentTarget(document)
  const workflow = createR31ContentWorkflow(target)
  const artifact = renderWebHtml(document, { traceable: true, runtime: "workflow", renderSlots: true })
  const baseline = await runUiIrWebWorkflow(artifact, workflow, { oracle: "external", assertionTimeoutMs: 500 })
  const mutated = await runUiIrWebWorkflow(applyWebMutation(artifact, {
    kind: "text",
    uiIrId: target.nodeId,
    replacement: R31_CONTENT_MUTATION_TEXT,
  }).artifact, workflow, { oracle: "external", assertionTimeoutMs: 500 })

  assert.equal(baseline.channels.content, "pass")
  assert.equal(mutated.channels.content, "fail")
  assert.equal(baseline.evidence.runtimeHookAvailable, false)
  assert.equal(mutated.evidence.runtimeHookAvailable, false)
})

test("R3.1 runner emits one target-specific content mutation for all 12 Web cases", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-r3.1-runner-"))
  try {
    const result = await runR31ContentExperiment({
      manifest: {
        name: "r3.1-test",
        cases: [...createWebResearchCases({})].map((entry) => ({
          caseId: entry.caseId,
          family: entry.family,
          target: "web",
          eligibilityStatus: "eligible",
          provenance: { baseCaseId: entry.caseId },
        })),
      },
      cases: [...createWebResearchCases({})],
      outputRoot: root,
      runEvidence: fakeEvidenceResult,
      options: { bootstrapSamples: 8, seed: "r3.1-test" },
    })

    assert.equal(result.caseCount, 12)
    assert.equal(result.mutationCount, 12)
    assert.equal(result.applicableMutationCount, 12)
    assert.equal(result.notApplicableCount, 0)
    assert.equal(result.detectedCount, 12)
    assert.equal(result.falseFailCount, 0)
    assert.equal(result.attributionCounts.confirmed, 12)
    assert.ok(result.entries.every((entry) => entry.mutation.uiIrId))
    assert.ok(result.entries.every((entry) => entry.mutation.uiIrId !== "reusable-card"))
    await access(path.join(root, "mutations", "reusable-card.web.baseline.mutation.text.web", "projected-artifact.html"))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("R3.1 runner rejects an incomplete eligible-case set before measuring", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-r3.1-incomplete-"))
  let evidenceCalls = 0
  try {
    const cases = [...createWebResearchCases({})]
    const resultManifest = {
      name: "r3.1-incomplete-test",
      cases: cases.slice(0, 11).map((entry) => ({
        caseId: entry.caseId,
        family: entry.family,
        target: "web",
        eligibilityStatus: "eligible",
        provenance: { baseCaseId: entry.caseId },
      })),
    }

    await assert.rejects(runR31ContentExperiment({
      manifest: resultManifest,
      cases,
      outputRoot: root,
      runEvidence: async (...args) => {
        evidenceCalls += 1
        return fakeEvidenceResult(...args)
      },
    }), /exactly 12 eligible Web cases/)
    assert.equal(evidenceCalls, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("R3.1 runner rejects a duplicate case in place of a registered benchmark case", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-r3.1-case-set-"))
  let evidenceCalls = 0
  try {
    const cases = [...createWebResearchCases({})]
    const entries = cases.map((entry) => ({
      caseId: entry.caseId,
      family: entry.family,
      target: "web",
      eligibilityStatus: "eligible",
      provenance: { baseCaseId: entry.caseId },
    }))
    entries[0].caseId = entries[1].caseId

    await assert.rejects(runR31ContentExperiment({
      manifest: { name: "r3.1-duplicate-test", cases: entries },
      cases,
      outputRoot: root,
      runEvidence: async (...args) => {
        evidenceCalls += 1
        return fakeEvidenceResult(...args)
      },
    }), /exactly 12 eligible Web cases from the registered benchmark set/)
    assert.equal(evidenceCalls, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("R3.1 runner refuses to overwrite an existing mutation archive root", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-r3.1-existing-"))
  let evidenceCalls = 0
  try {
    await mkdir(path.join(root, "mutations"))
    const cases = [...createWebResearchCases({})]
    await assert.rejects(runR31ContentExperiment({
      manifest: {
        name: "r3.1-existing-test",
        cases: cases.map((entry) => ({
          caseId: entry.caseId,
          family: entry.family,
          target: "web",
          eligibilityStatus: "eligible",
          provenance: { baseCaseId: entry.caseId },
        })),
      },
      cases,
      outputRoot: root,
      runEvidence: async (...args) => {
        evidenceCalls += 1
        return fakeEvidenceResult(...args)
      },
    }), /refusing to overwrite existing R3.1 mutation archive/)
    assert.equal(evidenceCalls, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
