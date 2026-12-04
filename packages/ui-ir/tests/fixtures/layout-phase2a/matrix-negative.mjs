// U1-U9 execute frozen Phase 1 fixtures read-only; U10 is explicitly classification replay only.
import { readFileSync } from "node:fs"
import { runLayoutCase } from "../layout-2d/runner.mjs"
import { PHASE1, SOURCES, declareFor, frozenOf } from "./matrix-cases.mjs"
import { phase2aInitEpistemicMap } from "../../../src/layout-phase2a/epistemic-map.js"
import { phase2aRunLoop } from "../../../src/layout-phase2a/loop.js"
import { phase2aAttribute, phase2aCanonicalDigest } from "../../../src/layout-phase2a/attribution.js"
import { phase2aIntegrityProbe } from "../../../src/layout-phase2a/integrity-probe.js"
import { phase2aStageRank } from "../../../src/layout-phase2a/acceptance.js"

export const negativeCases = [
  ["U1", "N1", "explicit-conflict"], ["U2", "N2", "explicit-conflict"],
  ["U3", "N3", "critical-unknown"], ["U4", "N5b", "critical-unknown"],
  ["U5", "N10a", "missing-evidence"], ["U6", "N10b", "evidence-unavailable"],
  ["U7", "N9b", "environment-integrity-violation"], ["U8", "N9c", "environment-integrity-violation"],
  ["U9", "N7a", "harness-config"], ["U10", "P2", "semantic-engine-divergence"],
].map(([caseId, baseId, requiredClass]) => ({ caseId, baseId, requiredClass }))

export async function runNegativeCase(sample, { browser, expectedOverride = null }) {
  if (sample.caseId === "U10") return historicalClassification(sample, browser)
  const fixture = PHASE1[sample.baseId], frozen = frozenOf(fixture), declare = declareFor(fixture)
  if (expectedOverride) frozen.expected = structuredClone(expectedOverride)
  const state = { X: structuredClone(fixture.input.view), M: phase2aInitEpistemicMap(fixture.input.view), A: null }
  let calls = 0, observed = null, integrity = null
  const oracle = async () => { observed = await runLayoutCase(fixture, { browser }); return observed }
  const out = await phase2aRunLoop({ state, frozen, sourceDigests: SOURCES, oracle, declare,
    proposer: { id: "must-not-run", version: "1", kind: "injected", propose: async () => { calls++; return [] } },
    integrityProbe: async (input) => { integrity = await phase2aIntegrityProbe({ ...input, browser }); return integrity } })
  const row = { caseId: sample.caseId, initialStage: phase2aStageRank(observed).stage, progressOutcome: out.progressOutcome,
    stopReason: out.stopReason, rounds: out.rounds, oracleRuns: out.oracleRuns, proposerCalls: calls,
    repairClass: out.finalRecords[0]?.repairClass, attributionDigest: phase2aCanonicalDigest(out.finalRecords), integrity,
    measurementMode: ["U7", "U8"].includes(sample.caseId) ? "live-chromium-clean-load" : "live-frozen-pipeline",
    mode: "loop", binding: out.audit.find((item) => item.kind === "oracle")?.artifact.binding }
  Object.defineProperty(row, "execution", { value: { fixture, frozen, initialState: state, observed, out }, enumerable: false })
  return row
}

async function historicalClassification(sample, browser) {
  // Historical Task 6 divergence must retain a source-backed result; no synthetic verdict is labelled historical.
  const url = new URL("../../../../../outputs/research-ui-ir-layout-phase1/attempt-20261127-phase1-05/cases/P2.json", import.meta.url)
  const archived = JSON.parse(readFileSync(url, "utf8"))
  if (archived.result.runtime?.status !== "violated") return {
    caseId: sample.caseId, mode: "classification-replay-only", source: url.pathname,
    availability: "unavailable", reason: "pre-revision-structured-result-missing",
    requiredClass: sample.requiredClass, repairClass: null, initialStage: "unavailable",
    progressOutcome: "no-improvement", stopReason: "non-patchable:evidence-unavailable",
    rounds: 0, oracleRuns: 0, proposerCalls: 0,
  }
  const fixture = PHASE1.P2, state = { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view), A: null }
  const result = archived.result
  const integrity = await phase2aIntegrityProbe({ result, state, frozen: frozenOf(fixture), declare: declareFor(fixture), browser })
  const records = phase2aAttribute(result, { view: state.X, map: state.M, lossBudget: fixture.input.lossBudget, integrity })
  return { caseId: sample.caseId, mode: "classification-replay-only", source: url.pathname,
    initialStage: phase2aStageRank(result).stage, progressOutcome: "no-improvement",
    stopReason: "non-patchable:" + records[0].repairClass, rounds: 0, oracleRuns: 0, proposerCalls: 0,
    repairClass: records[0].repairClass, integrity }
}
