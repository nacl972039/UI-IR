import test, { before, after } from "node:test"
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { phase2aMatrixCases, runPhase2aMatrixCase } from "./fixtures/layout-phase2a/matrix-cases.mjs"
import { negativeCases, runNegativeCase } from "./fixtures/layout-phase2a/matrix-negative.mjs"
import { replayAcceptedSteps } from "./fixtures/layout-phase2a/matrix-replay.mjs"

let browser = null
let launchError = null
before(async () => { try { browser = await chromium.launch({ headless: true }) } catch (error) { launchError = error } })
after(async () => { if (browser) await browser.close() })

test("Task 9B all nine positives converge and every selected step independently replays", async (t) => {
  if (!browser) { t.skip("unavailable: chromium launch failed: " + (launchError?.message ?? "unknown")); return }
  assert.deepEqual(phase2aMatrixCases.map((item) => item.caseId), ["A1", "A2", "A3", "A4", "A5", "I1", "I2", "I3", "S1"])
  for (const sample of phase2aMatrixCases) {
    const run = await runPhase2aMatrixCase(sample, { browser })
    const { out, proposerCalls } = run
    assert.equal(out.audit.find((entry) => entry.kind === "oracle").stage,
      sample.caseId.startsWith("A") ? "artifact" : ["I1", "S1"].includes(sample.caseId) ? "preflight" : "runtime")
    const rounds = sample.caseId === "S1" ? 2 : 1
    assert.deepEqual([out.progressOutcome, out.stopReason, out.rounds, proposerCalls], ["repaired-pass", "converged", rounds, rounds], sample.caseId)
    assert.equal(out.oracleRuns, rounds + 1, sample.caseId)
    assert.deepEqual(run.diagnostics, [], sample.caseId)
    const replay = await replayAcceptedSteps(sample, run, { browser })
    console.log(JSON.stringify({ task9b: sample.caseId, initialStage: out.audit.find((entry) => entry.kind === "oracle").stage,
      progressOutcome: out.progressOutcome, stopReason: out.stopReason, rounds: out.rounds,
      oracleRuns: out.oracleRuns, proposerCalls, replay }))
    assert.equal(replay.length, rounds, sample.caseId)
    assert.ok(replay.every((step) => step.verified), JSON.stringify(replay))
    if (sample.caseId === "S1") {
      assert.deepEqual(replay.map((step) => [step.beforeStage, step.afterStage]), [["preflight", "runtime"], ["runtime", "pass"]])
      assert.ok(replay[0].afterViolations > replay[0].beforeViolations, "stage advance must allow newly exposed violations")
    }
  }
})

test("Task 9B I1 advances from preflight without a representative and converges in one round", async (t) => {
  if (!browser) { t.skip("unavailable: chromium launch failed: " + (launchError?.message ?? "unknown")); return }
  const sample = phase2aMatrixCases.find((item) => item.caseId === "I1")
  const { out, diagnostics } = await runPhase2aMatrixCase(sample, { browser })
  assert.equal(out.audit.find((entry) => entry.kind === "oracle").stage, "preflight")
  assert.deepEqual([out.progressOutcome, out.stopReason, out.rounds], ["repaired-pass", "converged", 1], JSON.stringify(diagnostics))
})

test("Task 9B U1-U9 terminate; U10 preserves missing historical evidence; zero Proposer calls", async (t) => {
  if (!browser) { t.skip("unavailable: chromium launch failed: " + (launchError?.message ?? "unknown")); return }
  assert.equal(new Set(negativeCases.map((item) => item.caseId)).size, 10)
  for (const sample of negativeCases) {
    const result = await runNegativeCase(sample, { browser })
    console.log(JSON.stringify({ task9b: sample.caseId, ...result }))
    if (sample.caseId === "U10" && result.availability === "unavailable") {
      assert.equal(result.reason, "pre-revision-structured-result-missing")
      assert.equal(result.requiredClass, "semantic-engine-divergence")
      assert.equal(result.repairClass, null, "missing history cannot establish the required classification")
      assert.equal(result.proposerCalls, 0)
      assert.equal(result.stopReason, "non-patchable:evidence-unavailable")
      continue
    }
    assert.equal(result.repairClass, sample.requiredClass, sample.caseId + ": " + JSON.stringify(result))
    assert.equal(result.proposerCalls, 0, sample.caseId)
    assert.equal(result.stopReason, "non-patchable:" + sample.requiredClass, sample.caseId)
    if (sample.caseId === "U9") {
      for (const baseId of ["N6", "N7c"]) {
        const extra = await runNegativeCase({ ...sample, baseId }, { browser })
        assert.ok(["capability-gap", "harness-config"].includes(extra.repairClass), JSON.stringify(extra))
        assert.equal(extra.proposerCalls, 0)
        console.log(JSON.stringify({ task9b: "U9/" + baseId, ...extra }))
      }
    }
    if (["U7", "U8"].includes(sample.caseId)) {
      assert.equal(result.integrity.status, "violated")
      assert.ok(result.integrity.environments.some((env) => env.violations.some((item) => item.criterion === "geometry")))
      assert.equal(result.measurementMode, "live-chromium-clean-load")
    }
    if (sample.caseId === "U10") assert.equal(result.mode, "classification-replay-only")
  }
})

test("Task 9B fixture diagnostics are not repair targets or pass conditions", async (t) => {
  if (!browser) { t.skip("unavailable: chromium launch failed: " + (launchError?.message ?? "unknown")); return }
  const sample = structuredClone(phase2aMatrixCases.find((item) => item.caseId === "I1"))
  sample.restoredOriginal = { path: "poisoned", value: 999999 }
  const { out } = await runPhase2aMatrixCase(sample, { browser })
  assert.deepEqual([out.progressOutcome, out.stopReason], ["repaired-pass", "converged"])
})
