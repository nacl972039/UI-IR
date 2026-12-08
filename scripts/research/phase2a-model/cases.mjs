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
import { redactSnapshot, runtimeFailure } from "./config.mjs"

function replayInput(out, proposalBatches) {
  const selections = out.audit.filter(row => row.kind === "select")
  assert.equal(selections.length, out.history.accepted.length, "every accepted step has a selection")
  const bindings = selections.map((selection, step) => {
    const history = out.history.accepted[step]
    assert.equal(selection.fingerprint, history.fp, "selection matches accepted fingerprint")
    assert.equal(selection.patchId, history.patchId, "selection matches accepted patch ID")
    const candidates = out.audit.filter(row => row.kind === "accept-candidate" && row.round === selection.round
      && row.fingerprint === selection.fingerprint && row.patchId === selection.patchId)
    assert.equal(candidates.length, 1, "selection identifies exactly one candidate")
    const batches = proposalBatches.filter(batch => batch.round === selection.round)
    assert.equal(batches.length, 1, "selection identifies exactly one proposal round")
    const proposalIndex = candidates[0].index
    assert.ok(Number.isSafeInteger(proposalIndex) && proposalIndex >= 0, "accepted proposal index is valid")
    const proposal = batches[0].proposals[proposalIndex]
    assert.equal(proposal?.patchId, history.patchId, "accepted proposal is preserved at its original index")
    return { round: selection.round, proposalIndex, proposal, alias: "replay-step-" + (step + 1) }
  })
  // The frozen helper searches by patchId. Use unique IDs only in its private input copy;
  // the model proposals, loop history and returned replay IDs retain their original identities.
  return { bindings, run: { out: { ...out, history: { ...out.history,
    accepted: out.history.accepted.map((entry, step) => ({ ...entry, patchId: bindings[step].alias })) } },
    proposals: bindings.map(binding => ({ ...binding.proposal, patchId: binding.alias })) } }
}

export async function runModelCase({ caseId, browser, config, mode = "full", transport = "mock", wallclockMs, onPhase } = {}) {
  const negative = negativeCases.find(s => s.caseId === caseId && s.caseId !== "U10")
  const sample = negative ? PHASE1[negative.baseId] : phase2aMatrixCases.find(s => s.caseId === caseId)
  if (!sample) throw new TypeError("unknown experiment case")
  const frozen = frozenOf(sample), declare = declareFor(sample)
  const state = negative ? { X: structuredClone(sample.input.view), M: phase2aInitEpistemicMap(sample.input.view), A: null } : matrixState(sample)
  const baseOracle = negative ? () => runLayoutCase(sample, { browser })
    : phase2aCreateOracle({ frozen, browser, queries: sample.input.queries ?? [],
      capabilityInput: rep => capabilityInput(rep, "web", sample.input.capability, sample.input.lossBudget) })
  const model = createModelProposer({ config, mode, transport }), proposals = [], proposalBatches = [], evaluations = []
  const proposer = { id: model.id, version: model.version, kind: model.kind, propose: async ctx => {
    const result = await model.propose(ctx)
    if (Array.isArray(result)) {
      const batch = structuredClone(result)
      proposals.push(...batch)
      proposalBatches.push({ round: ctx.round, proposals: batch })
    }
    return result
  } }
  let out = null, replay = null, phase = "loop"
  const snapshot = () => redactSnapshot({ caseId, mode, out, proposals, replay,
    telemetry: [...model.telemetry], candidateOracleRuns: Math.max(0, evaluations.length - 1) }, config)
  const enter = next => { phase = next; onPhase?.(phase) }
  try {
    enter("loop")
    out = await phase2aRunLoop({ state, frozen, sourceDigests: SOURCES, declare, proposer,
      budgets: { wallclockMs: wallclockMs ?? config.wallclockMs },
      oracle: async args => { const result = await baseOracle(args); evaluations.push(result); return result },
      integrityProbe: args => phase2aIntegrityProbe({ ...args, browser }) })
    enter("replay")
    if (negative) replay = []
    else {
      const { run, bindings } = replayInput(out, proposalBatches)
      const verified = await replayAcceptedSteps(sample, run, { browser })
      assert.equal(verified.length, bindings.length, "every accepted step is independently replayed")
      replay = verified.map((row, step) => {
        const binding = bindings[step]
        assert.equal(row.patchId, binding.alias, "replay result matches its bound step")
        return { ...row, patchId: binding.proposal.patchId, round: binding.round, proposalIndex: binding.proposalIndex }
      })
    }
    enter("negative-validation")
    if (negative) {
      assert.equal(model.telemetry.length, 0, "negative cases must never request a model")
      assert.equal(out.stopReason, "non-patchable:" + negative.requiredClass)
    }
    // The Harness sees exact model operations. Only the exported audit snapshot is redacted.
    enter("case-snapshot")
    return snapshot()
  } catch (error) {
    // Keep an interrupted case separate from completed runs; replay=null means not verified.
    const failure = new Error("model case runtime unavailable")
    failure.caseFailure = runtimeFailure(error, config, { caseId, mode, phase })
    failure.partialRun = snapshot()
    throw failure
  }
}
