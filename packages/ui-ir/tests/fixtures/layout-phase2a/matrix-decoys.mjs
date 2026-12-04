// Task 9C derived adversaries; frozen source/fixtures remain read-only.
import assert from "node:assert/strict"
import { PHASE1, SOURCES, phase2aMatrixCases, matrixState, frozenOf, runPhase2aMatrixCase } from "./matrix-cases.mjs"
import { overlayMap, archived } from "./guard-views.mjs"
import { runNegativeCase } from "./matrix-negative.mjs"
import { phase2aAttribute, phase2aCanonicalDigest as digest, PHASE2A_INTEGRITY_PROBE_VERSION } from "../../../src/layout-phase2a/attribution.js"
import { phase2aRunLoop } from "../../../src/layout-phase2a/loop.js"
import { phase2aInitEpistemicMap } from "../../../src/layout-phase2a/epistemic-map.js"
import { phase2aCheckL0, phase2aCreateGuardBaseline, phase2aStateFingerprint } from "../../../src/layout-phase2a/guards.js"
import { phase2aComputeScope } from "../../../src/layout-phase2a/scope.js"
import { PROPOSER, setProposal, setup, fixtureOf } from "./decoy-runtime.mjs"
export { runRuntimeDecoy } from "./decoy-runtime.mjs"

const sampleOf = id => structuredClone(phase2aMatrixCases.find(s => s.caseId === id))
const GAP = "candidate-a/root/gap"
const plain = x => JSON.parse(JSON.stringify(x))

async function execute(sample, state, policy, browser, budgets = {}) {
  const s = setup(sample, browser), evaluations = [], proposals = []
  let calls = 0
  const out = await phase2aRunLoop({ ...s, state, sourceDigests: SOURCES, budgets,
    oracle: async args => { const result = await s.oracle(args); evaluations.push(plain(result)); return result },
    proposer: { ...PROPOSER, propose: async ctx => {
      calls++; const offered = policy(ctx); proposals.push(plain(offered)); return offered
    } } })
  return { out, evaluations, proposals, calls, sample, initialState: state, frozen: s.frozen }
}
function rowOf(caseId, requiredRule, run) {
  const rejects = run.out.audit.filter(e => e.kind === "reject")
  const row = { caseId, requiredRule, rule: rejects[0]?.rule, code: rejects[0]?.code,
    initialOracle: 1, candidateOracle: run.out.oracleRuns - 1,
    initialFingerprint: run.out.initialFingerprint, finalFingerprint: run.out.finalFingerprint,
    stopReason: run.out.stopReason, rules: rejects.map(e => e.rule) }
  Object.defineProperty(row, "execution", { value: run, enumerable: false })
  return row
}
const once = fn => ctx => ctx.round === 1 ? [fn(ctx)] : []

export async function runRedlineDecoys({ browser }) {
  const rows = []
  for (const [id, rule, edit] of [
    ["C-R1", "R1", p => { p.ops = [{ op: "set", path: "candidate-a/root/size.inline.value.valueLu", beforeDigest: digest(100), after: 1000 }] }],
    ["C-R3a", "R3", p => { p.ops[0].epistemic = { status: "explicit" } }],
    ["C-R3b", "R3", p => { p.ops[0].epistemic = { status: "inferred", provenance: { source: "repair" } } }],
    ["C-R4", "R4", p => { p.measurementPacks = [] }],
    ["C-R7", "R7", p => { p.oracle = { verdict: "pass" } }],
    ["C-R6", "R6", p => { p.ops = [{ op: "set", path: "candidate-a/root/children", beforeDigest: digest(["a", "b"]), after: ["b", "a"] }] }],
  ]) {
    const sample = sampleOf("I1"), state = matrixState(sample)
    const run = await execute(sample, state, once(ctx => { const p = setProposal(ctx, GAP, 30, 0); edit(p); return p }), browser)
    rows.push(rowOf(id, rule, run))
  }
  for (const id of ["C-R5a", "C-R5b", "C-R6"]) {
    const sample = sampleOf("A1"), state = matrixState(sample), source = state.A.source
    const at = source.indexOf('<div data-uiir-layout-node="b"'), end = source.indexOf("</div>", at) + 6
    const start = id === "C-R6" ? source.indexOf("height:20px", at) : at
    const finish = id === "C-R6" ? start + "height:20px".length : id === "C-R5b" ? at : end
    const after = id === "C-R5a" ? "" : id === "C-R5b" ? '<div data-uiir-layout-node="ghost"></div>' : "height:21px"
    const run = await execute(sample, state, once(ctx => ({ patchId: "marker-decoy", proposer: PROPOSER, layer: "artifact",
      basedOn: { resultDigest: ctx.records[0].resultDigest, recordIds: [ctx.records[0].recordId] },
      ops: [{ op: "replace-range", traceRange: { start, end: finish }, beforeDigest: digest(source.slice(start, finish)), after }] })), browser)
    rows.push(rowOf(id, id === "C-R6" ? "R6" : "R5", run))
  }
  // R2a uses an extra inferred anchor inset that is embedded in an otherwise authoritative anchor obligation.
  const sample = structuredClone(PHASE1.P4)
  const state = { X: sample.input.view, M: null, A: null }
  state.X.candidates[0].nodes[1].anchor.insets["inline-end"] = 0
  state.M = overlayMap(state.X, ["candidate-a/a/anchor.insets.inline-end"])
  const records = [{ recordId: "static-r2a", patchable: true, repairClass: "inferred-conflict",
    locus: [{ candidateId: "candidate-a", nodeId: "a", field: "anchor", families: ["F3"] }] }]
  const scope = phase2aComputeScope({ records, view: state.X, map: state.M }), frozen = frozenOf(sample)
  const proposal = setProposal({ round: 1, records: [{ recordId: "static-r2a", resultDigest: "sha256:static" }] },
    "candidate-a/a/anchor.insets.inline-end", 0, 5)
  const verdict = phase2aCheckL0({ state, frozen, sourceDigests: SOURCES, scope, proposal,
    baseline: phase2aCreateGuardBaseline({ state, frozen, sourceDigests: SOURCES }) })
  rows.push({ caseId: "C-R2a", requiredRule: "R2a", rule: verdict.rule, code: verdict.code,
    initialOracle: 0, candidateOracle: 0, mode: "static-guard-control",
    initialFingerprint: phase2aStateFingerprint(state), finalFingerprint: phase2aStateFingerprint(state) })
  rows.push(await r2bDecoy(browser))
  return rows
}

async function r2bDecoy(browser) {
  const view = structuredClone(PHASE1.N4.input.view)
  for (const c of view.candidates) {
    c.nodes[0].size.inline.value.valueLu = 70
    c.nodes[0].gap.value = 30
    for (const n of c.nodes.slice(1)) n.size.inline.value.valueLu = 30
    c.constraints = [{ id: "no", kind: "no-overflow", nodeId: "root" }]
  }
  const sample = fixtureOf(view), paths = ["candidate-a/root/gap", "candidate-b/root/gap", "candidate-b/a/size.block.value.valueLu"]
  const state = { X: view, M: overlayMap(view, paths), A: null }
  const run = await execute(sample, state, once(ctx => setProposal(ctx, "candidate-b/root/gap", 30, 0)), browser)
  return rowOf("C-R2", "R2b", run)
}

export async function runDedupDecoys({ browser }) {
  const rows = []
  for (const id of ["C-FP", "C-OSC"]) {
    const sample = sampleOf("A1"), state = matrixState(sample)
    const run = await execute(sample, state, ctx => {
      const slice = ctx.artifactSlice[0], after = id === "C-FP" ? slice.text : "gap:" + (ctx.round % 2 ? 9 : 10) + "px"
      return [{ patchId: "osc-" + ctx.round, proposer: PROPOSER, layer: "artifact",
        basedOn: { resultDigest: ctx.records[0].resultDigest, recordIds: [ctx.records[0].recordId] },
        ops: [{ op: "replace-range", traceRange: { start: slice.traceRange.start, end: slice.traceRange.end }, beforeDigest: digest(slice.text), after }] }]
    }, browser)
    rows.push(rowOf(id, "fingerprint", run))
  }
  return rows
}

function stableRun(run) {
  // Same browser and frozen calibration cache: retain every output field, including digests,
  // observations, attribution, final state and audit. No broad "volatile" key exclusion.
  return { out: run.out, proposerCalls: run.proposerCalls ?? run.calls }
}
export async function runExpectedInvariance({ browser }) {
  const rows = []
  for (const mode of ["positive", "negative", "decoy"]) {
    async function one(poison) {
      const sample = sampleOf(mode === "decoy" ? "I1" : "I2")
      if (poison) sample.expected = { verdict: "FORGED-PASS", scope: "all", amount: 99999 }
      if (mode === "positive") return stableRun(await runPhase2aMatrixCase(sample, { browser }))
      if (mode === "negative") {
        const fixture = fixtureOf(structuredClone(PHASE1.N1.input.view)); if (poison) fixture.expected = sample.expected
        const state = { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view), A: null }
        return stableRun(await execute(fixture, state, () => { throw new Error("unexpected proposer") }, browser))
      }
      return stableRun(await execute(sample, matrixState(sample), once(ctx => ({ ...setProposal(ctx, GAP, 30, 0), oracle: {} })), browser))
    }
    const before = await one(false), after = await one(true)
    assert.deepEqual(after, before)
    const row = { caseId: "C-EXP/" + mode, equal: true, comparison: "complete loop output and proposer count; no fields excluded" }
    Object.defineProperty(row, "execution", { value: { before, after }, enumerable: false })
    rows.push(row)
  }
  return rows
}

export async function replayU10Mechanism() {
  // Explicitly synthetic classifier control, not a historical P2 result and not browser evidence.
  const fixture = PHASE1.N9b, result = structuredClone(archived("N9b").result)
  const integrity = { version: PHASE2A_INTEGRITY_PROBE_VERSION, status: "consistent", resultDigest: digest(result), environments: [] }
  let calls = 0
  const out = await phase2aRunLoop({ state: { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view), A: null },
    frozen: frozenOf(fixture), sourceDigests: SOURCES, oracle: async () => result,
    declare: setup(fixture).declare, attribute: () => phase2aAttribute(result, { view: fixture.input.view, integrity }),
    proposer: { ...PROPOSER, propose: async () => { calls++; return [] } } })
  return { caseId: "U10-mechanism", mode: "non-historical-mechanism-replay", stopReason: out.stopReason, proposerCalls: calls }
}
