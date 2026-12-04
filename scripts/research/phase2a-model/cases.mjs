import assert from "node:assert/strict"
import { phase2aRunLoop } from "../../../packages/ui-ir/src/layout-phase2a/loop.js"
import { phase2aCreateOracle } from "../../../packages/ui-ir/src/layout-phase2a/oracle-adapter.js"
import { phase2aIntegrityProbe } from "../../../packages/ui-ir/src/layout-phase2a/integrity-probe.js"
import { phase2aInitEpistemicMap } from "../../../packages/ui-ir/src/layout-phase2a/epistemic-map.js"
import { capabilityInput } from "../../../packages/ui-ir/tests/fixtures/layout-2d/cases.mjs"
import { runLayoutCase } from "../../../packages/ui-ir/tests/fixtures/layout-2d/runner.mjs"
import { phase2aMatrixCases, matrixState, frozenOf, declareFor, SOURCES, PHASE1 } from "../../../packages/ui-ir/tests/fixtures/layout-phase2a/matrix-cases.mjs"
import { negativeCases } from "../../../packages/ui-ir/tests/fixtures/layout-phase2a/matrix-negative.mjs"
import { replayAcceptedSteps } from "../../../packages/ui-ir/tests/fixtures/layout-phase2a/matrix-replay.mjs"
import { createModelProposer } from "./proposer.mjs"
import { credentials, redact } from "./config.mjs"

export async function runModelCase({ caseId, browser, config, mode = "full", transport = "mock", wallclockMs } = {}) {
  const negative = negativeCases.find(s => s.caseId === caseId && s.caseId !== "U10")
  const sample = negative ? PHASE1[negative.baseId] : phase2aMatrixCases.find(s => s.caseId === caseId)
  if (!sample) throw new TypeError("unknown experiment case")
  const frozen = frozenOf(sample), declare = declareFor(sample)
  const state = negative ? { X: structuredClone(sample.input.view), M: phase2aInitEpistemicMap(sample.input.view), A: null } : matrixState(sample)
  const baseOracle = negative ? () => runLayoutCase(sample, { browser })
    : phase2aCreateOracle({ frozen, browser, queries: sample.input.queries ?? [],
      capabilityInput: rep => capabilityInput(rep, "web", sample.input.capability, sample.input.lossBudget) })
  const model = createModelProposer({ config, mode, transport }), proposals = [], evaluations = []
  const proposer = { id: model.id, version: model.version, kind: model.kind, propose: async ctx => {
    const result = await model.propose(ctx)
    if (Array.isArray(result)) proposals.push(...structuredClone(result))
    return result
  } }
  const out = await phase2aRunLoop({ state, frozen, sourceDigests: SOURCES, declare, proposer,
    budgets: { wallclockMs: wallclockMs ?? config.wallclockMs },
    oracle: async args => { const result = await baseOracle(args); evaluations.push(result); return result },
    integrityProbe: args => phase2aIntegrityProbe({ ...args, browser }) })
  const run = { out, proposals }
  const replay = negative ? [] : await replayAcceptedSteps(sample, run, { browser })
  if (negative) {
    assert.equal(model.telemetry.length, 0, "negative cases must never request a model")
    assert.equal(out.stopReason, "non-patchable:" + negative.requiredClass)
  }
  // The Harness sees exact model operations. Only the exported audit snapshot is redacted.
  const result = { caseId, mode, out, proposals, replay, telemetry: [...model.telemetry],
    candidateOracleRuns: Math.max(0, evaluations.length - 1) }
  return JSON.parse(redact(JSON.stringify(result), credentials(config)?.apiKey))
}
