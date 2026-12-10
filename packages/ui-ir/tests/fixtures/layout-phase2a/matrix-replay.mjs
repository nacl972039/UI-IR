// A fresh Oracle/probe invocation per replayed state, independent of loop measurements and decisions.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { phase2aCreateOracle } from "../../../src/layout-phase2a/oracle-adapter.js"
import { phase2aIntegrityProbe } from "../../../src/layout-phase2a/integrity-probe.js"
import { phase2aAttribute } from "../../../src/layout-phase2a/attribution.js"
import { phase2aMeasureState, phase2aAccept, phase2aPhi, phase2aPiOut } from "../../../src/layout-phase2a/acceptance.js"
import { phase2aCheckL0, phase2aCheckR2b, phase2aCreateGuardBaseline, phase2aStateFingerprint } from "../../../src/layout-phase2a/guards.js"
import { phase2aComputeScope } from "../../../src/layout-phase2a/scope.js"
import { capabilityInput } from "../layout-2d/cases.mjs"
import { lowerLayoutArtifact } from "../../../src/layout-internal/layout-lowering.js"
import { certifiedArtifact, declareFor, frozenOf, matrixState, SOURCES } from "./matrix-cases.mjs"

const sha = (s) => "sha256:" + createHash("sha256").update(s).digest("hex")
const subset = (left, right) => left.every((item) => right.includes(item))
const less = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false }

export async function replayAcceptedSteps(sample, run, { browser }) {
  const frozen = frozenOf(sample), declare = declareFor(sample)
  const oracle = phase2aCreateOracle({ frozen, browser, queries: sample.input.queries,
    capabilityInput: (r) => capabilityInput(r, "web", sample.input.capability, sample.input.lossBudget) })
  async function evaluate(admitted) {
    const result = await oracle({ state: admitted })
    const state = structuredClone(admitted)
    const rep = result.semantic?.grounded?.representativeCandidateId
    if (state.A == null && rep) {
      const lowered = certifiedArtifact(sample, admitted, rep)
      assert.equal(lowered.status, "pass")
      state.A = { source: lowered.source, trace: structuredClone(lowered.traceMap) }
    }
    if (result.lowering?.source) assert.equal(sha(result.lowering.source), sha(state.A.source))
    for (const [index, group] of (result.runtime?.byEnvironment ?? []).entries()) {
      const expected = index === 0 ? state.A.source : lowerLayoutArtifact({
        representative: result.semantic.grounded.representative, declaration: result.declaration,
        environment: frozen.environments[index], target: "web", lossBudget: frozen.lossBudget,
      }).source
      assert.equal(group.observation.artifactDigest, sha(expected), "fresh per-environment source binding")
    }
    const integrity = result.runtime?.status === "violated"
      ? await phase2aIntegrityProbe({ result, state: admitted, frozen, declare, browser }) : undefined
    const records = phase2aAttribute(result, { view: state.X, map: state.M, lossBudget: frozen.lossBudget, integrity })
    return { state, result, records, measured: phase2aMeasureState({ result, state, records }) }
  }
  let current = await evaluate(matrixState(sample))
  const baseline = phase2aCreateGuardBaseline({ state: current.state, frozen, sourceDigests: SOURCES })
  const verified = []
  for (const accepted of run.out.history.accepted) {
    const original = run.proposals.find((item) => item.patchId === accepted.patchId)
    assert.ok(original, "selected proposal is preserved")
    // New browser observations have new result/record digests. Replay the exact operations,
    // rebinding only evidence identities to the independently observed failure.
    const proposal = { ...original, basedOn: {
      resultDigest: current.records[0].oracleRun.resultDigest, recordIds: current.records.map((record) => record.recordId),
    } }
    const scope = phase2aComputeScope({ records: current.records, view: current.state.X, map: current.state.M })
    const l0 = phase2aCheckL0({ state: current.state, frozen, sourceDigests: SOURCES, scope, baseline, proposal })
    assert.equal(l0.ok, true, JSON.stringify(l0))
    const next = await evaluate(l0.next)
    assert.equal(phase2aCheckR2b(baseline, next.result.semantic.grounded.representativeCandidateId).ok, true)
    const decision = phase2aAccept({ before: current.measured, after: next.measured, scope })
    assert.equal(decision.accepted, true, JSON.stringify(decision))
    const before = current.measured, after = next.measured
    assert.ok(after.rank >= before.rank)
    if (after.rank === before.rank) {
      assert.ok(subset(before.Pc, after.Pc), "independent Pc inclusion")
      assert.ok(subset(phase2aPiOut(before, scope), phase2aPiOut(after, scope)), "independent Pi-out inclusion")
    }
    assert.ok(less(phase2aPhi(after), phase2aPhi(before)), "independent strict lexicographic improvement")
    verified.push({ patchId: proposal.patchId, verified: true, rule: decision.rule,
      beforeStage: before.stage, afterStage: after.stage, beforeViolations: before.violations.count,
      afterViolations: after.violations.count, phiBefore: phase2aPhi(before), phiAfter: phase2aPhi(after),
      pcPreserved: subset(before.Pc, after.Pc), piOutPreserved: subset(phase2aPiOut(before, scope), phase2aPiOut(after, scope)),
      nonRegressionRequired: after.rank === before.rank })
    current = next
  }
  assert.equal(phase2aStateFingerprint(current.state), run.out.finalFingerprint, "fresh replay reaches exactly selected final state")
  assert.equal(current.result.aggregate, run.out.finalResult.aggregate)
  return verified
}
