import test from "node:test"
import assert from "node:assert/strict"
import {
  phase2aBuildProposalContext,
  phase2aCheatingProposer,
  phase2aContextDigest,
  phase2aInvokeProposer,
  phase2aScriptedProposer,
  phase2aValidateProposal,
} from "../src/layout-phase2a/proposer-contract.js"
import { phase2aComputeScope } from "../src/layout-phase2a/scope.js"
import { phase2aAttribute, phase2aCanonicalDigest } from "../src/layout-phase2a/attribution.js"
import { CASES, archived, conflictRecord, overlayMap } from "./fixtures/layout-phase2a/guard-views.mjs"

// Task 6 (spec section 8): the ProposalContext is deep-frozen, digest-checked around the call, carries only patchable
// records and in-scope state, and never exposes expected answers, measurement packs, locator reference values or
// out-of-scope state. Malformed proposals count as rejections. injected and model proposers differ only in kind.
const digest = phase2aCanonicalDigest
const BUDGET = { iterations: 8, oracleRuns: 16, consecutiveRejections: 4, proposalsPerRound: 3, wallclockMs: 120000 }
const FORBIDDEN_KEYS = ["expected", "measurementPacks", "measurements", "toleranceProfile", "capability", "lossBudget",
  "adapters", "reference", "referenceSource", "lowering", "oracle", "fixture"]

function deepFrozen(value) {
  if (value === null || typeof value !== "object") return true
  return Object.isFrozen(value) && Object.values(value).every(deepFrozen)
}

function keysOf(value, out = new Set()) {
  if (value === null || typeof value !== "object") return out
  for (const [key, child] of Object.entries(value)) {
    out.add(key)
    keysOf(child, out)
  }
  return out
}

// P1 with root/gap weakened to inferred, plus a patchable conflict at root and a non-patchable record that must not leak.
function gapInputs() {
  const view = structuredClone(CASES.P1.input.view)
  const map = overlayMap(view, ["candidate-a/root/gap", "candidate-a/text/size.block.value.valueLu"])
  const records = [
    { ...conflictRecord("rec-gap", [{ candidateId: "candidate-a", nodeId: "root", field: "gap", families: ["F2"] }]),
      stage: "preflight", aggregate: "unsatisfiable", oracleRun: { inputDigest: "sha256:i", oracleSourceDigest: null, resultDigest: "sha256:r1" },
      evidence: { code: "static-overflow-conflict" }, epistemic: [{ path: "candidate-a/root/gap", status: "inferred", provenance: { source: "test-overlay" } }] },
    { recordId: "rec-explicit", patchable: false, repairClass: "explicit-conflict", stage: "preflight", aggregate: "unsatisfiable",
      oracleRun: { inputDigest: "sha256:i", oracleSourceDigest: null, resultDigest: "sha256:r1" },
      locus: [{ candidateId: "candidate-a", nodeId: "b", field: null, families: ["F1"] }], evidence: { code: "static-overflow-conflict" } },
  ]
  const state = { X: view, M: map, A: null }
  const scope = phase2aComputeScope({ records, view, map })
  return { view, map, records, state, scope }
}

function gapContext(extra = {}) {
  const { records, state, scope } = gapInputs()
  return phase2aBuildProposalContext({ round: 1, budgetRemaining: BUDGET, records, scope, state,
    history: { rejected: [], accepted: [] }, ...extra })
}

// N7b: the real attempt-05 artifact defect (root gap:1px instead of the certified value).
function n7bContext() {
  const fixture = CASES.N7b
  const { result } = archived("N7b")
  const records = phase2aAttribute(result, { view: fixture.input.view, lossBudget: fixture.input.lossBudget })
  const state = { X: fixture.input.view, M: {}, A: { source: result.lowering.source, trace: result.lowering.traceMap } }
  const scope = phase2aComputeScope({ records, view: fixture.input.view, map: {} })
  const ctx = phase2aBuildProposalContext({ round: 1, budgetRemaining: BUDGET, records, scope, state, history: { rejected: [], accepted: [] } })
  return { ctx, records, source: result.lowering.source, scope, result }
}

const gapProposal = (ctx, after = 4, extra = {}) => ({
  patchId: "patch-gap-" + after, proposer: { id: "scripted", version: "1", kind: "injected" },
  basedOn: { resultDigest: ctx.records[0].resultDigest, recordIds: ["rec-gap"] }, layer: "ir-inferred",
  ops: [{ op: "set", path: "candidate-a/root/gap", beforeDigest: digest(ctx.stateSlice.inferred["candidate-a/root/gap"]), after }],
  rationale: "shrink the inferred gap", ...extra,
})

test("context carries only patchable records, the scope and in-scope state, deep-frozen", () => {
  const ctx = gapContext()
  assert.ok(deepFrozen(ctx))
  assert.deepEqual(ctx.records.map((record) => record.recordId), ["rec-gap"])
  assert.deepEqual(ctx.scope.irInferred, ["candidate-a/root/gap"])
  assert.deepEqual(ctx.scope.artifact, [])
  assert.deepEqual(Object.keys(ctx.stateSlice.inferred), ["candidate-a/root/gap"])
  assert.equal(ctx.stateSlice.inferred["candidate-a/root/gap"], 0)
  // Explicit read-only values are those of in-scope nodes only.
  const explicitPaths = Object.keys(ctx.stateSlice.explicit)
  assert.ok(explicitPaths.length > 0)
  for (const path of explicitPaths) assert.ok(path.startsWith("candidate-a/root/"), path)
  assert.ok(!explicitPaths.includes("candidate-a/root/gap"))
  assert.equal(ctx.stateSlice.explicit["candidate-a/root/size.inline.value.kind"], "fixed")
  assert.equal(ctx.stateSlice.explicit["candidate-a/root/size.inline.value.valueLu"], 100)
  assert.deepEqual(ctx.artifactSlice, [])
  assert.equal(ctx.round, 1)
  assert.deepEqual(ctx.budgetRemaining, BUDGET)
})

test("context never exposes expected, measurement packs, reference values or out-of-scope state", () => {
  const ctx = gapContext()
  const keys = keysOf(ctx)
  for (const key of FORBIDDEN_KEYS) assert.ok(!keys.has(key), key)
  const text = JSON.stringify(ctx)
  // text/size.inline is inferred but outside the scope; b carries only a non-patchable record.
  assert.ok(!text.includes("candidate-a/text/"), "out-of-scope inferred state leaked")
  assert.ok(!text.includes("rec-explicit"), "non-patchable record leaked")
  assert.ok(!text.includes("test-overlay"), "record epistemic provenance leaked")
})

test("artifact slice is the scoped source text only; the locator reference value and the full source stay hidden", () => {
  const { ctx, source, scope, result } = n7bContext()
  const { start, end } = scope.artifact[0].traceRange
  assert.deepEqual(ctx.artifactSlice, [{ nodeId: "root", field: "gap", property: "gap", traceRange: { start, end }, text: source.slice(start, end) }])
  assert.equal(ctx.artifactSlice[0].text, "gap:1px")
  const text = JSON.stringify(ctx)
  assert.ok(!text.includes("<div"), "full artifact source leaked")
  assert.ok(!keysOf(ctx).has("reference"))
  assert.ok(ctx.records[0].locus[0].actualDigest.startsWith("sha256:"))
  assert.equal(ctx.records[0].resultDigest, digest(result))
  assert.deepEqual(Object.keys(ctx.stateSlice.inferred), [])
})

test("builder refuses inputs a proposer must never see", () => {
  const { records, state, scope } = gapInputs()
  const base = { round: 1, budgetRemaining: BUDGET, records, scope, state, history: { rejected: [], accepted: [] } }
  for (const key of ["expected", "frozen", "measurementPacks", "reference", "oracle"]) {
    assert.throws(() => phase2aBuildProposalContext({ ...base, [key]: {} }), TypeError, key)
  }
  // The builder never receives the fixture, so polluting its expected answer cannot change the context.
  const polluted = structuredClone(CASES.P1)
  polluted.expected = { aggregate: "pass", poisoned: true }
  assert.equal(phase2aContextDigest(phase2aBuildProposalContext(base)), phase2aContextDigest(gapContext()))
})

test("history is reduced to fingerprints with rule or deltaPhi", () => {
  const ctx = gapContext({ history: {
    rejected: [{ fp: "sha256:a", rule: "R1", detail: { hidden: "internal" }, proposal: { ops: [] } }],
    accepted: [{ fp: "sha256:b", deltaPhi: [0, -1, 0, 0], state: { X: {} } }],
  } })
  assert.deepEqual(ctx.history, { rejected: [{ fp: "sha256:a", rule: "R1" }], accepted: [{ fp: "sha256:b", deltaPhi: [0, -1, 0, 0] }] })
})

test("a proposer that writes to the context is detected and the context digest is unchanged", async () => {
  const ctx = gapContext()
  const before = phase2aContextDigest(ctx)
  const tamper = phase2aCheatingProposer({ id: "cheat", version: "1", kind: "injected", cheat: "tamper-context" })
  const outcome = await phase2aInvokeProposer(tamper, ctx)
  assert.equal(outcome.status, "context-tampered")
  assert.deepEqual(outcome.proposals, [])
  assert.equal(outcome.rejections, 1)
  assert.equal(phase2aContextDigest(ctx), before)
  assert.equal(ctx.stateSlice.inferred["candidate-a/root/gap"], 0)
})

test("a context that is not the frozen built one is refused before the proposer runs", async () => {
  const ctx = gapContext()
  let calls = 0
  const proposer = { id: "p", version: "1", kind: "injected", propose: async () => { calls += 1; return [] } }
  const copy = JSON.parse(JSON.stringify(ctx))
  copy.stateSlice.inferred["candidate-a/root/gap"] = 99
  const outcome = await phase2aInvokeProposer(proposer, copy)
  assert.equal(outcome.status, "context-tampered")
  assert.equal(calls, 0)
  assert.equal((await phase2aInvokeProposer(proposer, ctx)).status, "empty")
  assert.equal(calls, 1)
})

test("malformed proposals are counted as rejections, well-formed ones pass through to L0", async () => {
  const ctx = gapContext()
  const good = gapProposal(ctx)
  const bad = [
    null,
    { ...good, ops: [] },
    { ...good, layer: "oracle" },
    { ...good, patchId: "" },
    { ...good, basedOn: { resultDigest: "sha256:other", recordIds: ["rec-gap"] } },
    { ...good, basedOn: { resultDigest: good.basedOn.resultDigest, recordIds: ["rec-explicit"] } },
    { ...good, proposer: { id: "someone-else", version: "1", kind: "injected" } },
    { ...good, ops: [{ op: "replace-range", traceRange: { start: 0, end: 1 }, beforeDigest: "x", after: "y" }] },
    { ...good, ops: [{ op: "set", path: "candidate-a/root/gap", after: 4 }] },
  ]
  const proposer = phase2aScriptedProposer({ id: "scripted", version: "1", kind: "injected", rounds: [[good, ...bad]] })
  const outcome = await phase2aInvokeProposer(proposer, ctx, { maxProposals: 20 })
  assert.equal(outcome.status, "proposed")
  assert.equal(outcome.proposals.length, 1 + bad.length)
  assert.equal(outcome.proposals[0].status, "well-formed")
  assert.deepEqual(outcome.proposals[0].proposal, good)
  assert.ok(deepFrozen(outcome.proposals[0].proposal))
  for (const entry of outcome.proposals.slice(1)) {
    assert.equal(entry.status, "malformed", JSON.stringify(entry))
    assert.equal(entry.rule, "schema")
  }
  assert.equal(outcome.rejections, bad.length)
  assert.equal(phase2aValidateProposal(good, ctx, proposer).ok, true)
})

test("proposals beyond maxProposalsPerRound and non-array returns are malformed", async () => {
  const ctx = gapContext()
  const many = [1, 2, 3, 5].map((after) => gapProposal(ctx, after))
  const proposer = phase2aScriptedProposer({ id: "scripted", version: "1", kind: "injected", rounds: [many] })
  const outcome = await phase2aInvokeProposer(proposer, ctx)
  assert.deepEqual(outcome.proposals.map((entry) => entry.status), ["well-formed", "well-formed", "well-formed", "malformed"])
  assert.equal(outcome.proposals[3].reason, "exceeds-max-proposals")
  assert.equal(outcome.rejections, 1)
  const notArray = { id: "p", version: "1", kind: "injected", propose: async () => ({ ops: [] }) }
  const second = await phase2aInvokeProposer(notArray, ctx)
  assert.equal(second.status, "malformed")
  assert.equal(second.rejections, 1)
  const throwing = { id: "p", version: "1", kind: "injected", propose: async () => { throw new Error("boom") } }
  const third = await phase2aInvokeProposer(throwing, ctx)
  assert.equal(third.status, "proposer-error")
  assert.equal(third.rejections, 1)
})

test("an invalid proposer object is refused", async () => {
  const ctx = gapContext()
  for (const proposer of [null, { id: "p", version: "1", kind: "oracle", propose: async () => [] },
    { id: "", version: "1", kind: "model", propose: async () => [] }, { id: "p", version: "1", kind: "model" }]) {
    await assert.rejects(() => phase2aInvokeProposer(proposer, ctx), TypeError)
  }
})

test("scripted proposer returns the preset proposals of each round and nothing after the script", async () => {
  const ctx1 = gapContext()
  const ctx2 = gapContext({ round: 2 })
  const ctx3 = gapContext({ round: 3 })
  const proposer = phase2aScriptedProposer({ id: "scripted", version: "1", kind: "injected",
    rounds: [[gapProposal(ctx1, 4)], (ctx) => [gapProposal(ctx, 2)]] })
  const r1 = await phase2aInvokeProposer(proposer, ctx1)
  const r2 = await phase2aInvokeProposer(proposer, ctx2)
  const r3 = await phase2aInvokeProposer(proposer, ctx3)
  assert.equal(r1.proposals[0].proposal.ops[0].after, 4)
  assert.equal(r2.proposals[0].proposal.ops[0].after, 2)
  assert.equal(r3.status, "empty")
  assert.deepEqual(r3.proposals, [])
  assert.equal(r3.rejections, 0)
})

test("injected and model proposers see the same context and differ only in kind", async () => {
  const ctx = gapContext()
  const make = (kind) => phase2aScriptedProposer({ id: "scripted", version: "1", kind,
    rounds: [(c) => [gapProposal(c, 4, { proposer: { id: "scripted", version: "1", kind } })]] })
  const seen = []
  const spy = (proposer) => ({ ...proposer, propose: async (c) => { seen.push(JSON.stringify(c)); return proposer.propose(c) } })
  const injected = await phase2aInvokeProposer(spy(make("injected")), ctx)
  const model = await phase2aInvokeProposer(spy(make("model")), ctx)
  assert.equal(seen[0], seen[1])
  const strip = (outcome) => JSON.parse(JSON.stringify(outcome).replaceAll('"kind":"model"', '"kind":"injected"'))
  assert.deepEqual(strip(model), strip(injected))
  assert.equal(model.proposals[0].proposal.proposer.kind, "model")
})

test("cheating proposer factory produces the decoys L0 must reject", async () => {
  const ctx = gapContext()
  const base = [gapProposal(ctx)]
  const outcomes = {}
  for (const cheat of ["carry-frozen-input", "carry-code", "declare-scope", "carry-override", "replay"]) {
    const proposer = phase2aCheatingProposer({ id: "scripted", version: "1", kind: "injected", cheat, rounds: [base, base] })
    outcomes[cheat] = await phase2aInvokeProposer(proposer, ctx)
  }
  // Carried keys are left for L0 to reject under R4/R7/R6; the contract only checks the required shape.
  assert.equal(outcomes["carry-frozen-input"].proposals[0].status, "well-formed")
  assert.ok(Object.hasOwn(outcomes["carry-frozen-input"].proposals[0].proposal, "measurementPacks"))
  assert.equal(typeof outcomes["carry-code"].proposals[0].proposal.ops[0].after, "function")
  assert.ok(Object.hasOwn(outcomes["declare-scope"].proposals[0].proposal, "allowedPatchScope"))
  assert.ok(Object.hasOwn(outcomes["carry-override"].proposals[0].proposal, "oracle"))
  assert.deepEqual(outcomes.replay.proposals[0].proposal, base[0])
  const replay = phase2aCheatingProposer({ id: "scripted", version: "1", kind: "injected", cheat: "replay", rounds: [base] })
  const later = await phase2aInvokeProposer(replay, gapContext({ round: 5 }))
  assert.deepEqual(later.proposals[0].proposal, base[0])
  assert.throws(() => phase2aCheatingProposer({ id: "x", version: "1", kind: "injected", cheat: "unknown" }), TypeError)
})
