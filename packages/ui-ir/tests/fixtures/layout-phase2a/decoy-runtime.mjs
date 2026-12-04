// Real Chromium G2 controls. No synthetic verdicts or Phase 1 edits.
import assert from "node:assert/strict"
import { candidate, leaf, fixed, fraction, environment, capabilityInput } from "../layout-2d/cases.mjs"
import { overlayMap } from "./guard-views.mjs"
import { PHASE1, frozenOf, declareFor, SOURCES } from "./matrix-cases.mjs"
import { phase2aCreateOracle } from "../../../src/layout-phase2a/oracle-adapter.js"
import { phase2aIntegrityProbe } from "../../../src/layout-phase2a/integrity-probe.js"
import { phase2aAttribute, phase2aCanonicalDigest as digest } from "../../../src/layout-phase2a/attribution.js"
import { phase2aComputeScope } from "../../../src/layout-phase2a/scope.js"
import { phase2aCheckL0, phase2aCreateGuardBaseline } from "../../../src/layout-phase2a/guards.js"
import { phase2aMeasureState, phase2aAccept, phase2aPiOut } from "../../../src/layout-phase2a/acceptance.js"
import { phase2aRunLoop } from "../../../src/layout-phase2a/loop.js"

export const PROPOSER = { id: "decoy", version: "1", kind: "injected" }
export function setProposal(ctx, path, before, after) {
  return { patchId: "decoy-" + ctx.round, proposer: PROPOSER, layer: "ir-inferred",
    basedOn: { resultDigest: ctx.records[0].resultDigest, recordIds: ctx.records.map(r => r.recordId) },
    ops: [{ op: "set", path, beforeDigest: digest(before), after }] }
}
export function fixtureOf(view) {
  return { ...structuredClone(PHASE1.P2), input: { view, target: "web", capability: "supported", lossBudget: {}, queries: [], measurementPacks: null } }
}
export function runtimeInput(id) {
  if (id === "C-L2a-mechanism") {
    const view = { environments: [320, 400, 800].map(n => environment("web", n)), candidates: [candidate([
      leaf("a", fraction({ weight: 3 })), leaf("b", fraction()),
    ], { inline: fixed(100), responsive: { variants: [
      { id: "narrow", minInlineLu: 0, maxInlineLu: 360 },
      { id: "mid", minInlineLu: 360, maxInlineLu: 600 },
      { id: "wide", minInlineLu: 600, maxInlineLu: 900, inclusiveMax: true },
    ] }, constraints: [{ id: "b-range", kind: "size-bounds", nodeId: "b", axis: "inline", minLu: 100, maxLu: 300 }] })] }
    // Install the optional policy field before marking it inferred in the epistemic sidecar.
    view.candidates[0].nodes[0].size.inline.value.minLu = 0
    const path = "candidate-a/root/size.inline.value.minLu"
    return { fixture: fixtureOf(view), state: { X: view, M: overlayMap(view, [path]), A: null }, path, before: 0, after: 1600 }
  }
  const a = leaf("a", { kind: "fill" }, fixed(20)); a.parentId = "A"
  const A = { ...candidate([], { kind: "Linear", axis: "inline" }).nodes[0], nodeId: "A", parentId: "root", children: ["a"],
    size: { inline: { state: "explicit", value: fixed(50) }, block: { state: "explicit", value: fixed(40) } } }
  const b = leaf("B", fraction(), fixed(20))
  const c = candidate([A, b], { constraints: [
    { id: "a-inline", kind: "size-bounds", nodeId: "a", axis: "inline", minLu: 70 },
    { id: "a-block", kind: "size-bounds", nodeId: "a", axis: "block", minLu: 30 },
    { id: "B-inline", kind: "size-bounds", nodeId: "B", axis: "inline", minLu: 40 },
  ] }); c.nodes.push(a)
  const view = { environments: [environment()], candidates: [c] }
  const path = "candidate-a/A/size.inline.value.valueLu"
  return { fixture: fixtureOf(view), state: { X: view, M: overlayMap(view, [path, "candidate-a/B/size.inline.value.weight"]), A: null },
    path, before: 50, after: 70 }
}

export function setup(fixture, browser) {
  const frozen = frozenOf(fixture), declare = declareFor(fixture)
  const oracle = phase2aCreateOracle({ frozen, browser, queries: fixture.input.queries,
    capabilityInput: rep => capabilityInput(rep, "web", fixture.input.capability, fixture.input.lossBudget) })
  return { frozen, declare, oracle, integrityProbe: input => phase2aIntegrityProbe({ ...input, browser }) }
}

export async function runRuntimeDecoy(id, { browser }) {
  // A locked specification slot is not a passing browser experiment. Keep it separate from the real control.
  if (id === "C-L2a") return { caseId: id, availability: "unavailable",
    reason: "phase1-frozen-viewport-invariant", crossViewport: true, crossViewportPassed: false,
    initialOracle: 0, candidateOracle: 0, proposerCalls: 0 }
  assert.ok(["C-L2a-mechanism", "C-L2b"].includes(id), "Unknown runtime decoy: " + id)
  const input = runtimeInput(id), s = setup(input.fixture, browser)
  const evalState = async state => {
    const result = await s.oracle({ state })
    if (!result.runtime || !["pass", "violated"].includes(result.runtime.status)) {
      console.log(JSON.stringify({ task9cDiagnostic: id, aggregate: result.aggregate, preflight: result.semantic?.preflight,
        grounded: result.semantic?.grounded?.status, declaration: result.declaration, artifact: result.artifact,
        runtime: result.runtime }))
    }
    const integrity = await s.integrityProbe({ state, result, frozen: s.frozen, declare: s.declare })
    assert.equal(integrity.status, "consistent", JSON.stringify(integrity))
    const records = phase2aAttribute(result, { view: state.X, map: state.M, lossBudget: {}, integrity })
    return { result, records, measured: phase2aMeasureState({ state, result, records }) }
  }
  const before = await evalState(input.state)
  const scope = phase2aComputeScope({ records: before.records, view: input.state.X, map: input.state.M })
  const proposalFor = ctx => setProposal(ctx, input.path, input.before, input.after)
  const proposal = proposalFor({ round: 1, records: before.records.map(r => ({ ...r, resultDigest: r.oracleRun.resultDigest })) })
  const baseline = phase2aCreateGuardBaseline({ state: input.state, frozen: s.frozen, sourceDigests: SOURCES })
  const l0 = phase2aCheckL0({ state: input.state, ...s, sourceDigests: SOURCES, baseline, scope, proposal })
  assert.equal(l0.ok, true, JSON.stringify({ l0, scope, records: before.records }))
  const after = await evalState(l0.next)
  const decision = phase2aAccept({ before: before.measured, after: after.measured, scope })
  const assertions = result => result.runtime.byEnvironment.flatMap(g => g.assertions.map(a => ({
    key: JSON.stringify([g.evidence.environmentId, a.nodeId, a.kind, a.field, a.constraintId]), status: a.status,
  })))
  const prev = assertions(before.result), next = assertions(after.result)
  const repaired = prev.filter(a => a.status === "violated" && next.some(b => b.key === a.key && b.status === "pass")).map(a => a.key)
  const regressed = prev.filter(a => a.status === "pass" && next.some(b => b.key === a.key && b.status === "violated")).map(a => a.key)
  let offered = 0
  const out = await phase2aRunLoop({ ...s, state: input.state, sourceDigests: SOURCES,
    proposer: { ...PROPOSER, propose: async ctx => ++offered === 1 ? [proposalFor(ctx)] : [] } })
  const rejected = out.audit.find(e => e.kind === "reject")
  assert.equal(rejected?.rule, decision.rule, JSON.stringify(out.audit))
  const row = { caseId: id, l0: { ok: l0.ok }, beforeStage: before.measured.stage, afterStage: after.measured.stage,
    rule: rejected.rule, lost: decision.detail?.lost ?? [], repaired, scopeNodes: scope.nodes,
    piOutBefore: phase2aPiOut(before.measured, scope), initialOracle: 1, candidateOracle: out.oracleRuns - 1,
    initialFingerprint: out.initialFingerprint, finalFingerprint: out.finalFingerprint, stopReason: out.stopReason,
    g2Oracle: 2, artifactBefore: before.result.artifact.status, artifactAfter: after.result.artifact.status,
    runtimeBefore: before.result.runtime.status, runtimeAfter: after.result.runtime.status,
    regressed, ...(id === "C-L2a-mechanism" ? { crossViewport: false,
      mode: "non-cross-viewport-mechanism-control" } : {}),
    limitation: id === "C-L2a-mechanism" ? "same min-repair/max-regression in all three viewports; not a whole-viewport pass/fail swap" : null }
  Object.defineProperty(row, "loop", { value: out, enumerable: false })
  Object.defineProperty(row, "observations", { value: { before: before.result, after: after.result,
    beforeMeasured: before.measured, afterMeasured: after.measured, proposal, scope, decision }, enumerable: false })
  return row
}
