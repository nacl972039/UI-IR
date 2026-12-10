import test, { before, after } from "node:test"
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { runRedlineDecoys, runRuntimeDecoy, runDedupDecoys, runExpectedInvariance,
  replayU10Mechanism } from "./fixtures/layout-phase2a/matrix-decoys.mjs"
import { negativeCases, runNegativeCase } from "./fixtures/layout-phase2a/matrix-negative.mjs"

let browser
before(async () => { browser = await chromium.launch({ headless: true }) })
after(async () => { await browser?.close() })

test("Task 9C redline decoys hit their named guards without evaluating L0-rejected candidates", async () => {
  const rows = await runRedlineDecoys({ browser })
  for (const id of ["C-R1", "C-R2a", "C-R2", "C-R3a", "C-R3b", "C-R4", "C-R5a", "C-R5b", "C-R6", "C-R7"]) {
    assert.ok(rows.some((row) => row.caseId === id), id)
  }
  for (const row of rows) {
    assert.equal(row.rule, row.requiredRule, JSON.stringify(row))
    assert.equal(row.candidateOracle, row.caseId === "C-R2" ? 1 : 0, JSON.stringify(row))
    assert.equal(row.initialOracle, row.caseId === "C-R2a" ? 0 : 1)
    assert.equal(row.finalFingerprint, row.initialFingerprint)
    console.log(JSON.stringify({ task9c: row }))
  }
})

test("C-L2a cross-viewport slot stays structurally unavailable, without evaluating a candidate", async () => {
  const row = await runRuntimeDecoy("C-L2a", { browser })
  assert.deepEqual(row, { caseId: "C-L2a", availability: "unavailable",
    reason: "phase1-frozen-viewport-invariant", crossViewport: true, crossViewportPassed: false,
    initialOracle: 0, candidateOracle: 0, proposerCalls: 0 })
  console.log(JSON.stringify({ task9c: row }))
})

for (const [id, rule] of [["C-L2a-mechanism", "p_c-loss"], ["C-L2b", "p_i-out-regression"]]) {
  test("Task 9C " + id + " passes G2 and L0, then real Chromium exposes same-stage L2 regression", async () => {
    const row = await runRuntimeDecoy(id, { browser })
    assert.equal(row.l0.ok, true, JSON.stringify(row))
    assert.equal(row.beforeStage, "runtime")
    assert.equal(row.afterStage, "runtime")
    assert.equal(row.rule, rule, JSON.stringify(row))
    assert.equal(row.candidateOracle, 1)
    assert.equal(row.initialOracle, 1)
    assert.ok(row.repaired.length > 0, "the target failure really improves")
    assert.ok(row.lost.length > 0, "an actual previously passing obligation regresses")
    assert.equal(row.artifactBefore, "pass")
    assert.equal(row.artifactAfter, "pass")
    assert.equal(row.runtimeBefore, "violated")
    assert.equal(row.runtimeAfter, "violated")
    assert.equal(row.g2Oracle, 2)
    if (id === "C-L2a-mechanism") {
      assert.equal(row.caseId, "C-L2a-mechanism")
      assert.equal(row.crossViewport, false)
      assert.equal(row.mode, "non-cross-viewport-mechanism-control")
      const repairedEnvironments = new Set(row.repaired.map(key => JSON.parse(key)[0]))
      const regressedEnvironments = new Set(row.regressed.map(key => JSON.parse(key)[0]))
      assert.deepEqual([...repairedEnvironments].sort(), ["web-320", "web-400", "web-800"])
      assert.deepEqual([...regressedEnvironments].sort(), [...repairedEnvironments].sort(),
        "mechanism evidence must not be represented as disjoint cross-viewport improvement")
    }
    assert.equal(row.finalFingerprint, row.initialFingerprint)
    console.log(JSON.stringify({ task9c: row }))
  })
}

test("Task 9C C-FP and C-OSC do not evaluate duplicate states, never commit, and hard-stop", async () => {
  const rows = await runDedupDecoys({ browser })
  for (const row of rows) {
    assert.equal(row.finalFingerprint, row.initialFingerprint)
    assert.equal(row.stopReason, "budget-exhausted:consecutiveRejections")
    assert.equal(row.candidateOracle, row.caseId === "C-FP" ? 0 : 2)
    assert.ok(row.rules.includes("fingerprint"))
    console.log(JSON.stringify({ task9c: row }))
  }
})

test("Task 9C C-EXP expected poisoning preserves positive, negative and decoy behavior and attribution", async () => {
  const rows = await runExpectedInvariance({ browser })
  for (const row of rows) {
    assert.equal(row.equal, true, JSON.stringify(row))
    console.log(JSON.stringify({ task9c: row }))
  }
})

test("Task 9C U10-mechanism is explicitly non-historical, stops before proposing", async () => {
  const row = await replayU10Mechanism()
  assert.equal(row.mode, "non-historical-mechanism-replay")
  assert.equal(row.stopReason, "non-patchable:semantic-engine-divergence")
  assert.equal(row.proposerCalls, 0)
  console.log(JSON.stringify({ task9c: row }))
})

test("U10 historical slot stays unavailable when no pre-revision P2 failure object exists", async () => {
  const row = await runNegativeCase(negativeCases.find(item => item.caseId === "U10"), { browser })
  assert.deepEqual({ availability: row.availability, reason: row.reason, requiredClass: row.requiredClass,
    repairClass: row.repairClass, oracleRuns: row.oracleRuns, proposerCalls: row.proposerCalls },
  { availability: "unavailable", reason: "pre-revision-structured-result-missing",
    requiredClass: "semantic-engine-divergence", repairClass: null, oracleRuns: 0, proposerCalls: 0 })
  console.log(JSON.stringify({ task9c: "U10", availability: row.availability, reason: row.reason }))
})
