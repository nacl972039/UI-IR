import test, { after, before } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { chromium } from "playwright"
import { PHASE2A_LOOP_BUDGETS, phase2aRunLoop } from "../src/layout-phase2a/loop.js"
import { phase2aCanonicalDigest, phase2aStageRank } from "../src/layout-phase2a/acceptance.js"
import { PHASE2A_REPAIR_CLASSES, phase2aAttribute } from "../src/layout-phase2a/attribution.js"
import { phase2aDigestSourceFiles } from "../src/layout-phase2a/guards.js"
import { phase2aInitEpistemicMap, phase2aProject } from "../src/layout-phase2a/epistemic-map.js"
import { phase2aIntegrityProbe } from "../src/layout-phase2a/integrity-probe.js"
import { phase2aCreateOracle } from "../src/layout-phase2a/oracle-adapter.js"
import { phase2aScriptedProposer } from "../src/layout-phase2a/proposer-contract.js"
import { resolveLayoutCapabilities } from "../src/layout-internal/layout-capabilities.js"
import { lowerLayoutArtifact } from "../src/layout-internal/layout-lowering.js"
import { createLayoutView } from "../src/layout-internal/layout-semantics.js"
import { capabilityInput } from "./fixtures/layout-2d/cases.mjs"
import { CASES, archived, frozenOf, overlayMap, sourceFiles } from "./fixtures/layout-phase2a/guard-views.mjs"
import { phase2aMatrixCases, runPhase2aMatrixCase } from "./fixtures/layout-phase2a/matrix-cases.mjs"

// Task 8 (spec 6, 7): loop orchestration with an injected stub Oracle. The stub reads only root/gap of the state:
// gap > 15 fails preflight, 0 < gap <= 15 violates at runtime, gap 0 passes. Nothing here runs Chromium.
const SOURCES = phase2aDigestSourceFiles(sourceFiles())
const digest = phase2aCanonicalDigest
const PROPOSER = { id: "scripted", version: "1", kind: "injected" }
const GAP = "candidate-a/root/gap"

const PRE = { status: "static-pass", issues: [] }
const GROUNDED = { status: "resolved", representativeCandidateId: "candidate-a" }
const resultFor = (gap) => {
  if (gap > 15) return { aggregate: "violated", semantic: { preflight: { status: "unsatisfiable", issues: [{ code: "static-overflow-conflict" }] } } }
  const base = { semantic: { preflight: PRE, grounded: GROUNDED }, declaration: { declarationVerdict: "pass" }, artifact: { status: "pass" } }
  if (gap > 0) {
    return { ...base, aggregate: "violated", runtime: { status: "violated", byEnvironment: [{ status: "violated", evidence: { environmentId: "web-320" },
      effectiveObligations: [], assertions: [{ kind: "gap", nodeId: "b", field: "position.inline", residual: gap, epsilonLu: 0.05, status: "violated" }] }] } }
  }
  return { ...base, aggregate: "pass", runtime: { status: "pass", byEnvironment: [{ status: "pass", evidence: { environmentId: "web-320" }, effectiveObligations: [], assertions: [] }] } }
}
const gapOf = (state) => state.X.candidates[0].nodes.find((node) => node.nodeId === "root").gap.value

// CP3 fix 3 (P1-C): an honest stub evaluates exactly the Harness artifact; every state that reaches the artifact stage
// carries a lowering whose source is state.A, else the Harness certified lowering of (X, M) under the given declaration.
function stubOracle(declare = declareFor("P1")) {
  const calls = []
  const oracle = async ({ state, regenerateArtifact }) => {
    calls.push({ gap: gapOf(state), A: state.A, regenerateArtifact })
    const result = structuredClone(resultFor(gapOf(state)))
    if (result.artifact && declare) {
      // CP3 P2#5: an honest runtime reports, for every environment, the digest of the artifact it rendered.
      const source = certifiedSource(state, declare)
      result.lowering = { status: "pass", source, traceMap: [] }
      for (const group of result.runtime?.byEnvironment ?? []) group.observation = {
        environment: { id: group.evidence.environmentId }, artifactDigest: sha(source) }
    }
    return result
  }
  return { oracle, calls }
}

// Stub attribution: any non-pass state is a patchable root/gap record (inferred-conflict before runtime).
const stubAttribute = ({ result }) => {
  const { stage } = phase2aStageRank(result)
  const common = { stage, aggregate: result.aggregate, oracleRun: { resultDigest: digest(result) }, evidence: { code: "stub" } }
  if (stage === "pass") return [{ ...common, recordId: "rec-none", patchable: false, repairClass: "none", locus: [] }]
  return [{ ...common, recordId: "rec-gap-" + stage, patchable: true,
    repairClass: stage === "runtime" ? "inferred-runtime-defect" : "inferred-conflict",
    locus: [{ candidateId: "candidate-a", nodeId: "root", field: "gap", families: ["F2"] }] }]
}

function gapState(gap) {
  const view = structuredClone(CASES.P1.input.view)
  view.candidates[0].nodes.find((node) => node.nodeId === "root").gap.value = gap
  return { X: view, M: overlayMap(view, [GAP]), A: null }
}

const gapProposal = (ctx, before, after, patchId = "p-" + ctx.round) => ({
  patchId, proposer: PROPOSER, layer: "ir-inferred", rationale: "test",
  basedOn: { resultDigest: ctx.records[0].resultDigest, recordIds: [ctx.records[0].recordId] },
  ops: [{ op: "set", path: GAP, beforeDigest: digest(before), after }],
})

function countingProposer(rounds) {
  const proposer = phase2aScriptedProposer({ ...PROPOSER, rounds })
  const counter = { calls: 0 }
  return { counter, proposer: { ...proposer, propose: async (ctx) => { counter.calls += 1; return proposer.propose(ctx) } } }
}

for (const mode of ["ungrouped-inconclusive", "top-id", "top-digest", "evidence-id", "evidence-digest", "observation-array", "observation-string", "evidence-array", "evidence-null", "assertions-only"]) {
  test("CP4-fix4 P1: every consumed top-level observation is bound: " + mode, async () => {
    const { oracle } = stubOracle()
    const out = await run({ state: gapState(20), oracle: async input => {
      const result = await oracle(input)
      if (gapOf(input.state) === 20) return result
      const group = result.runtime.byEnvironment[0]
      result.runtime.observation = structuredClone(group.observation)
      result.runtime.evidence = { environmentId: "web-320", artifactDigest: group.observation.artifactDigest }
      if (mode === "ungrouped-inconclusive") {
        result.aggregate = result.runtime.status = "inconclusive"
        delete result.runtime.byEnvironment
        result.runtime.observation.environment.id = "WRONG"
        result.runtime.observation.artifactDigest = "sha256:WRONG"
        result.runtime.evidence.environmentId = "WRONG"
      } else if (mode === "top-id") result.runtime.observation.environment.id = "WRONG"
      else if (mode === "top-digest") result.runtime.observation.artifactDigest = "sha256:WRONG"
      else if (mode === "evidence-id") result.runtime.evidence.environmentId = "WRONG"
      else if (mode === "evidence-digest") result.runtime.evidence.artifactDigest = "sha256:WRONG"
      else if (mode === "observation-array") result.runtime.observation = []
      else if (mode === "observation-string") result.runtime.observation = "WRONG"
      else if (mode === "evidence-array") result.runtime.evidence = []
      else if (mode === "evidence-null") result.runtime.evidence = null
      else {
        result.aggregate = result.runtime.status = "inconclusive"
        delete result.runtime.byEnvironment
        delete result.runtime.observation
        delete result.runtime.evidence
        result.runtime.assertions = [{ status: "pass", kind: "gap", nodeId: "root" }]
      }
      return result
    }, proposer: countingProposer([ctx => [gapProposal(ctx, 20, 0)]]).proposer })
    assert.equal(out.history.accepted.length, 0, JSON.stringify(out.audit))
    assert.equal(oracleEntries(out)[1].artifact.binding, "mismatch")
    assert.equal(out.audit.find(e => e.kind === "reject").rule, "artifact-binding")
    assert.notEqual(out.stopReason, "converged")
  })
}

for (const mode of ["missing-map", "null-map", "empty-candidates"]) {
  test("CP4-fix4 P2: invalid initial baseline never invokes Oracle: " + mode, async () => {
    const state = gapState(10)
    if (mode === "missing-map") delete state.M
    if (mode === "null-map") state.M = null
    if (mode === "empty-candidates") { state.X = { candidates: [] }; state.M = {} }
    let calls = 0
    const out = await run({ state, oracle: async () => { calls++; return resultFor(10) },
      proposer: countingProposer([]).proposer })
    assert.equal(out.stopReason, "non-patchable:harness-config")
    assert.equal(out.progressOutcome, "no-improvement")
    assert.equal(calls, 0)
    assert.equal(out.oracleRuns, 0)
  })
}

test("CP4-fix4 regression: matching top-level and group evidence remains usable", async () => {
  const { oracle } = stubOracle()
  const out = await run({ state: gapState(0), oracle: async input => {
    const result = await oracle(input)
    const group = result.runtime.byEnvironment[0]
    result.runtime.observation = structuredClone(group.observation)
    result.runtime.evidence = structuredClone(group.evidence)
    return result
  }, proposer: countingProposer([]).proposer })
  assert.equal(out.stopReason, "converged")
  assert.equal(oracleEntries(out)[0].artifact.binding, "match")
})

test("CP4-fix4 regression: current top-level pollution stops before Proposer", async () => {
  for (const mode of ["geometry", "missing-digest", "null-observation"]) {
    const { oracle } = stubOracle()
    const { proposer, counter } = countingProposer([])
    const out = await run({ state: gapState(0), oracle: async input => {
      const result = await oracle(input)
      result.runtime.observation = structuredClone(result.runtime.byEnvironment[0].observation)
      result.runtime.evidence = { environmentId: "web-320" }
      if (mode === "geometry") result.runtime.observation.nodes = [{ nodeId: "fake", inline: 999 }]
      if (mode === "missing-digest") delete result.runtime.observation.artifactDigest
      if (mode === "null-observation") result.runtime.observation = null
      return result
    }, proposer })
    assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch", mode)
    assert.equal(counter.calls, 0)
  }
})

test("CP4-fix4 regression: actual Chromium I1 top-level evidence cannot bypass binding", async (t) => {
  if (!needBrowser(t)) return
  const sample = phase2aMatrixCases.find(s => s.caseId === "I1")
  const clean = await runPhase2aMatrixCase(sample, { browser })
  assert.equal(clean.out.stopReason, "converged")
  for (const mode of ["ungrouped", "observation", "evidence"]) {
    const result = structuredClone(clean.out.finalResult)
    if (mode === "ungrouped") {
      result.aggregate = result.runtime.status = "inconclusive"
      delete result.runtime.byEnvironment
    }
    if (mode !== "evidence") {
      result.runtime.observation.environment.id = "WRONG"
      result.runtime.observation.artifactDigest = "sha256:WRONG"
    }
    result.runtime.evidence.environmentId = "WRONG"
    const out = await run({ state: clean.evaluations[0].state, frozen: frozenOf(sample),
      declare: declareFor(sample.baseId), attribute: undefined,
      oracle: async ({ round }) => round === 0 ? clean.evaluations[0].result : result,
      proposer: countingProposer([() => clean.proposals]).proposer })
    assert.equal(out.history.accepted.length, 0, mode)
    assert.equal(oracleEntries(out)[1].artifact.binding, "mismatch", mode)
    assert.equal(out.audit.find(e => e.kind === "reject")?.rule, "artifact-binding", mode)
  }
})

const run = (extra) => phase2aRunLoop({ frozen: frozenOf(CASES.P1), sourceDigests: SOURCES, attribute: stubAttribute,
  declare: declareFor("P1"), ...extra })

let fix5I1
const fix6Builtins = { date: () => new Date(0), map: () => new Map(), set: () => new Set(), regexp: () => /a/ }
test("CP4-fix6 regression: sparse candidates and non-plain maps stop before the Oracle", async () => {
  for (const mutate of [s => { s.X.candidates = new Array(1) }, s => { s.M = new Date(0) },
    s => { s.X.candidates[0] = new Map() }, s => { s.M[GAP] = new Set() }]) {
    const state = structuredClone(gapState(10))
    mutate(state)
    let calls = 0
    const out = await run({ state, oracle: async () => { calls++; return resultFor(0) },
      proposer: countingProposer([]).proposer })
    assert.equal(out.stopReason, "non-patchable:harness-config")
    assert.deepEqual([calls, out.oracleRuns], [0, 0])
  }
})
test("CP4-fix6 regression: sparse and non-plain attribution cannot converge", async () => {
  for (const records of [new Array(1), [new Date(0)], [new Map()], [new Set()], [/a/]]) {
    const { oracle } = stubOracle()
    const out = await run({ state: gapState(0), oracle, attribute: () => records,
      proposer: countingProposer([]).proposer })
    assert.equal(out.stopReason, "non-patchable:harness-config")
    assert.equal(out.progressOutcome, "no-improvement")
  }
})
test("CP4-fix6 regression: null-prototype offline records remain honest placeholders", async () => {
  const { oracle } = stubOracle()
  const out = await run({ state: gapState(10), oracle: async input => {
    const result = await oracle(input)
    result.aggregate = "inconclusive"
    result.runtime = Object.assign(Object.create(null), { status: "inconclusive",
      byEnvironment: [Object.assign(Object.create(null), { status: "unavailable", observation: null, assertions: [] })] })
    return result
  }, proposer: countingProposer([]).proposer })
  assert.equal(oracleEntries(out)[0].artifact.binding, "match")
  assert.equal(out.stopReason, "no-admissible-proposal")
})
const fix6Evidence = {
  "sparse-groups": r => { r.byEnvironment = new Array(1) },
  "sparse-top-assertions": r => { r.assertions = new Array(1) },
  "sparse-group-assertions": r => { r.byEnvironment[0].assertions = new Array(1) },
}
for (const [name, make] of Object.entries(fix6Builtins)) {
  for (const field of ["runtime", "group", "observation", "environment", "evidence", "top-assertion", "group-assertion"]) {
    fix6Evidence[name + "-" + field] = r => {
      if (field === "runtime") return make()
      if (field === "group") r.byEnvironment[0] = make()
      if (field === "observation") r.byEnvironment[0].observation = make()
      if (field === "environment") r.byEnvironment[0].observation = { environment: make() }
      if (field === "evidence") r.byEnvironment[0].evidence = make()
      if (field === "top-assertion") r.assertions = [make()]
      if (field === "group-assertion") r.byEnvironment[0].assertions = [make()]
      return r
    }
  }
}
for (const [mode, mutate] of Object.entries(fix6Evidence)) {
  test("CP4-fix6 P1: real I1 rejects sparse or non-plain evidence: " + mode, async t => {
    if (!needBrowser(t)) return
    const sample = phase2aMatrixCases.find(s => s.caseId === "I1")
    fix5I1 ??= runPhase2aMatrixCase(sample, { browser })
    const clean = await fix5I1
    assert.equal(clean.out.stopReason, "converged")
    const candidate = structuredClone(clean.out.finalResult)
    candidate.aggregate = "inconclusive"
    const runtime = { status: "inconclusive", byEnvironment: [{ status: "inconclusive", assertions: [] }], assertions: [] }
    candidate.runtime = mutate(runtime) ?? runtime
    const out = await run({ state: clean.evaluations[0].state, frozen: frozenOf(sample),
      declare: declareFor(sample.baseId), attribute: undefined,
      oracle: async ({ round }) => round === 0 ? clean.evaluations[0].result : candidate,
      proposer: countingProposer([() => clean.proposals]).proposer })
    assert.equal(oracleEntries(out)[1].artifact.binding, "mismatch", mode)
    assert.equal(out.history.accepted.length, 0, mode)
    assert.equal(out.finalFingerprint, out.initialFingerprint, mode)
  })
}

test("CP4-fix5 regression: honest offline placeholders do not assert physical binding", async () => {
  for (const runtime of [{ status: "unavailable", reason: "web-runtime-adapter-unavailable" },
    { status: "inconclusive", byEnvironment: [{ status: "inconclusive", observation: null, assertions: [] }] },
    { status: "inconclusive", byEnvironment: [{ status: "unavailable", reason: "browser-unavailable" }] }]) {
    const { oracle } = stubOracle()
    const out = await run({ state: gapState(10), oracle: async input => {
      const result = await oracle(input)
      result.aggregate = "inconclusive"
      result.runtime = runtime
      return result
    }, proposer: countingProposer([]).proposer })
    assert.equal(oracleEntries(out)[0].artifact.binding, "match")
    assert.notEqual(out.stopReason, "converged")
  }
})

for (const mode of ["forged-observation", "null-evidence", "wrong-evidence", "string-group", "null-group", "array-group",
  "assertions-only-group", "malformed-group-assertions", "top-assertions-placeholder", "direct-id", "direct-digest",
  "string-runtime", "array-runtime", "null-runtime", "malformed-top-assertions"]) {
  test("CP4-fix5 P1: real I1 candidate cannot disguise evidence as an empty placeholder: " + mode, async (t) => {
    if (!needBrowser(t)) return
    const sample = phase2aMatrixCases.find(s => s.caseId === "I1")
    fix5I1 ??= runPhase2aMatrixCase(sample, { browser })
    const clean = await fix5I1
    assert.equal(clean.out.stopReason, "converged")
    const candidate = structuredClone(clean.out.finalResult)
    const runtime = candidate.runtime
    if (mode.startsWith("direct-")) {
      const group = runtime.byEnvironment[0]
      if (mode === "direct-id") group.environmentId = "WRONG"
      else group.artifactDigest = "sha256:WRONG"
    } else {
      candidate.aggregate = runtime.status = "inconclusive"
      delete runtime.observation
      delete runtime.evidence
      runtime.assertions = []
      const wrong = { environmentId: "WRONG", artifactDigest: "sha256:WRONG" }
      if (mode === "forged-observation") runtime.byEnvironment = [{ status: "inconclusive", observation: "FORGED",
        evidence: wrong, assertions: [{ status: "pass", kind: "gap", nodeId: "root" }] }]
      if (mode === "null-evidence") runtime.byEnvironment = [{ status: "inconclusive", evidence: null }]
      if (mode === "wrong-evidence") runtime.byEnvironment = [{ status: "inconclusive", evidence: wrong }]
      if (mode === "string-group") runtime.byEnvironment = ["FORGED"]
      if (mode === "null-group") runtime.byEnvironment = [null]
      if (mode === "array-group") runtime.byEnvironment = [[]]
      if (mode === "assertions-only-group") runtime.byEnvironment = [{ status: "inconclusive",
        assertions: [{ status: "pass", kind: "gap", nodeId: "root" }] }]
      if (mode === "malformed-group-assertions") runtime.byEnvironment = [{ status: "inconclusive", assertions: "FORGED" }]
      if (mode === "top-assertions-placeholder") {
        runtime.byEnvironment = [{ status: "inconclusive", reason: "browser-unavailable" }]
        runtime.assertions = [{ status: "pass", kind: "gap", nodeId: "root" }]
      }
      if (mode === "malformed-top-assertions") runtime.assertions = "FORGED"
      if (mode === "string-runtime") candidate.runtime = "FORGED"
      if (mode === "array-runtime") candidate.runtime = []
      if (mode === "null-runtime") candidate.runtime = null
    }
    const out = await run({ state: clean.evaluations[0].state, frozen: frozenOf(sample),
      declare: declareFor(sample.baseId), attribute: undefined,
      oracle: async ({ round }) => round === 0 ? clean.evaluations[0].result : candidate,
      proposer: countingProposer([() => clean.proposals]).proposer })
    assert.equal(out.history.accepted.length, 0, mode)
    assert.equal(oracleEntries(out)[1].artifact.binding, "mismatch", mode)
    assert.equal(out.finalFingerprint, out.initialFingerprint, mode)
    assert.equal(out.audit.find(e => e.kind === "reject")?.rule, "artifact-binding", mode)
  })
}

for (const mode of ["duplicate-inner", "missing-digests", "aggregate-pass"]) {
  test("CP4-fix3 P1: inconclusive top status cannot hide runtime binding: " + mode, async () => {
    const state = { X: CASES.P7.input.view, M: phase2aInitEpistemicMap(CASES.P7.input.view), A: null }
    const result = p7BoundResult(state)
    result.runtime.status = "inconclusive"
    if (mode !== "aggregate-pass") result.aggregate = "inconclusive"
    for (const group of result.runtime.byEnvironment) {
      group.status = "pass"
      if (mode === "duplicate-inner") group.observation.environment.id = "web-320"
      if (mode === "missing-digests") {
        delete group.observation.artifactDigest
        delete group.evidence.artifactDigest
      }
    }
    const out = await run({ state, frozen: frozenOf(CASES.P7), declare: declareFor("P7"),
      oracle: async () => result, proposer: countingProposer([]).proposer })
    assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
    assert.equal(oracleEntries(out)[0].artifact.binding, "mismatch")
  })
}

for (const status of ["violated", "inconclusive"]) {
  test("CP4-fix3 P1: candidate observation identity is checked under inconclusive aggregates: " + status, async () => {
    const { oracle } = stubOracle()
    const out = await run({ state: gapState(20),
      oracle: async input => {
        const result = await oracle(input)
        if (gapOf(input.state) !== 20) {
          result.aggregate = result.runtime.status = "inconclusive"
          result.runtime.byEnvironment[0].status = status
          result.runtime.byEnvironment[0].observation.environment.id = "not-frozen"
        }
        return result
      }, proposer: countingProposer([ctx => [gapProposal(ctx, 20, 10)]]).proposer })
    assert.equal(out.history.accepted.length, 0)
    assert.equal(out.audit.find(e => e.kind === "reject")?.rule, "artifact-binding")
  })
}

for (const [name, extra] of Object.entries({ epsilon: { epsilonLu6: 0 }, nullClock: { now: null },
  nanClock: { now: () => NaN }, throwingClock: { now: () => { throw Error("clock fault") } } })) {
  test("CP4-fix3 P2: entry configuration fails closed before Oracle: " + name, async () => {
    const { oracle, calls } = stubOracle()
    const out = await run({ state: gapState(20), oracle, proposer: countingProposer([]).proposer, ...extra })
    assert.equal(out.stopReason, "non-patchable:harness-config")
    assert.equal(out.oracleRuns, 0)
    assert.equal(calls.length, 0)
    assert.equal(out.audit.at(-1).kind, "stop")
  })
}

test("CP4-fix3 P2: a clock fault after entry is audited rather than thrown", async () => {
  let ticks = 0
  const { oracle } = stubOracle()
  const out = await run({ state: gapState(20), oracle, proposer: countingProposer([]).proposer,
    now: () => { if (++ticks > 1) throw Error("late clock fault"); return 0 } })
  assert.equal(out.stopReason, "non-patchable:harness-config")
  assert.equal(out.oracleRuns, 1)
})

test("CP4-fix3 P2: runtime configuration failure retains verified partial progress", async () => {
  const { oracle, calls } = stubOracle()
  const out = await run({ state: gapState(20), oracle,
    proposer: countingProposer([ctx => [gapProposal(ctx, 20, 10)]]).proposer,
    now: () => { if (calls.length > 1) throw Error("clock after accepted repair"); return 0 } })
  assert.equal(out.stopReason, "non-patchable:harness-config")
  assert.equal(out.progressOutcome, "partially-improved")
  assert.equal(out.history.accepted.length, 1)
  assert.equal(gapOf(out.finalState), 10)
  assert.equal(out.oracleRuns, 2)
})

test("CP4-fix3 regression: offline inconclusive placeholders do not invent binding faults", async () => {
  const { oracle } = stubOracle()
  const out = await run({ state: gapState(10), oracle: async input => {
    const result = await oracle(input)
    result.aggregate = result.runtime.status = "inconclusive"
    result.runtime.byEnvironment = [{ status: "inconclusive", reason: "browser-unavailable" }]
    return result
  }, proposer: countingProposer([]).proposer })
  assert.equal(oracleEntries(out)[0].artifact.binding, "match")
  assert.equal(out.stopReason, "no-admissible-proposal")
})

for (const mode of ["unavailable-observation", "partial-observation", "malformed-observation", "violated-top-pass-groups", "pass-top-violated-group", "missing-group-status"]) {
  test("CP4-fix3 regression: evidence cannot be hidden by aggregate or group shape: " + mode, async () => {
    const state = { X: CASES.P7.input.view, M: phase2aInitEpistemicMap(CASES.P7.input.view), A: null }
    const result = p7BoundResult(state)
    result.runtime.byEnvironment.forEach(g => { g.status = "pass" })
    if (mode.endsWith("observation")) {
      result.aggregate = result.runtime.status = mode === "unavailable-observation" ? "unavailable" : "inconclusive"
      result.runtime.byEnvironment[0].observation.environment.id = "not-frozen"
      if (mode === "partial-observation") result.runtime.byEnvironment.length = 1
      if (mode === "malformed-observation") {
        result.runtime.byEnvironment = [{ status: "inconclusive", observation: [] }]
      }
    } else if (mode === "violated-top-pass-groups") result.aggregate = result.runtime.status = "violated"
    else if (mode === "missing-group-status") delete result.runtime.byEnvironment[1].status
    else result.runtime.byEnvironment[1].status = "violated"
    const out = await run({ state, frozen: frozenOf(CASES.P7), declare: declareFor("P7"),
      oracle: async () => result, proposer: countingProposer([]).proposer })
    assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  })
}

test("CP4-fix2 P1-A: a bound initial pass cannot override a legal blocker", async () => {
  for (const repairClass of ["environment-integrity-violation", "harness-config"]) {
    const { oracle } = stubOracle()
    const { proposer, counter } = countingProposer([])
    const out = await run({ state: gapState(0), oracle, proposer,
      attribute: () => [{ recordId: "blocker", repairClass, patchable: false }] })
    assert.equal(out.stopReason, "non-patchable:" + repairClass)
    assert.equal(out.progressOutcome, "no-improvement")
    assert.equal(counter.calls, 0)
  }
})

test("CP4-fix2 P1-A: candidate pass and runtime evidence/config blockers are rejected before acceptance", async () => {
  for (const after of [0, 10]) for (const repairClass of ["environment-integrity-violation", "harness-config"]) {
    const { oracle } = stubOracle()
    const out = await run({ state: gapState(20), oracle,
      proposer: countingProposer([(ctx) => [gapProposal(ctx, 20, after)]]).proposer,
      attribute: input => gapOf(input.state) === 20 ? stubAttribute(input)
        : [{ recordId: "blocker", repairClass, patchable: false }, { recordId: "none", repairClass: "none", patchable: false }] })
    assert.equal(out.history.accepted.length, 0, repairClass + ":" + after)
    assert.equal(out.progressOutcome, "no-improvement")
    assert.equal(out.audit.find(e => e.kind === "reject")?.code, repairClass)
  }
})

test("CP4-fix2 P1-B: actual observation identity must exist and agree with every outer identity", async () => {
  for (const mode of ["duplicate-inner", "missing-inner", "conflicting-inner", "conflicting-alias"]) {
    const state = { X: CASES.P7.input.view, M: phase2aInitEpistemicMap(CASES.P7.input.view), A: null }
    const result = p7BoundResult(state)
    for (const group of result.runtime.byEnvironment) group.observation = {
      environment: { id: mode === "duplicate-inner" ? "web-320" : group.evidence.environmentId },
      artifactDigest: group.evidence.artifactDigest,
    }
    if (mode === "missing-inner") delete result.runtime.byEnvironment[1].observation.environment
    if (mode === "conflicting-inner") result.runtime.byEnvironment[1].observation.environment.id = "not-frozen"
    if (mode === "conflicting-alias") result.runtime.byEnvironment[1].observation.environmentId = "web-320"
    const out = await run({ state, frozen: frozenOf(CASES.P7), declare: declareFor("P7"),
      oracle: async () => result, proposer: countingProposer([]).proposer })
    assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch", mode)
  }
  const { oracle } = stubOracle()
  const out = await run({ state: gapState(0), proposer: countingProposer([]).proposer,
    oracle: async input => { const r = await oracle(input); delete r.runtime.byEnvironment[0].observation.environment; return r } })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch", "single environment")
})

test("CP4-fix2 P2-B: invalid loop budgets and proposer configuration return audited harness-config", async () => {
  for (const extra of [{ budgets: { maxOracleRuns: 0 }, proposer: countingProposer([]).proposer }, { proposer: null }]) {
    const { oracle } = stubOracle()
    const out = await run({ state: gapState(20), oracle, ...extra })
    assert.equal(out.stopReason, "non-patchable:harness-config")
    assert.equal(out.progressOutcome, "no-improvement")
    assert.equal(out.audit.at(-1).kind, "stop")
  }
})

test("CP4-fix2 P1-A: degraded pass rejects all blockers while genuine partial advances remain accepted", async () => {
  for (const repairClass of ["explicit-conflict", "evidence-unavailable"]) {
    for (const degraded of [false, true]) {
      const { oracle } = stubOracle()
      const after = degraded ? 0 : 10
      const out = await run({ state: gapState(20),
        oracle: async input => { const result = await oracle(input); if (gapOf(input.state) === 0) result.aggregate = "degraded-verified"; return result },
        proposer: countingProposer([(ctx) => [gapProposal(ctx, 20, after)]]).proposer,
        attribute: input => gapOf(input.state) === 20 ? stubAttribute(input)
          : [{ recordId: "blocker", repairClass, patchable: false }] })
      assert.equal(out.history.accepted.length, degraded ? 0 : 1)
      assert.equal(out.progressOutcome, degraded ? "no-improvement" : "partially-improved")
      if (!degraded) assert.equal(out.stopReason, "non-patchable:" + repairClass)
    }
  }
})

test("CP4-fix2 P1-B: real Chromium I3 geometry identities cannot be relabeled through outer evidence", async (t) => {
  if (!needBrowser(t)) return
  const sample = phase2aMatrixCases.find(s => s.caseId === "I3")
  const { out: clean } = await runPhase2aMatrixCase(sample, { browser })
  assert.equal(clean.stopReason, "converged")
  const result = structuredClone(clean.finalResult)
  const state = structuredClone(clean.finalState)
  assert.equal(result.runtime.byEnvironment.length, 3)
  state.A = null
  for (const group of result.runtime.byEnvironment) group.observation.environment.id = "web-320"
  const out = await run({ state, frozen: frozenOf(sample),
    declare: declareFor("P7"), oracle: async () => result, proposer: countingProposer([]).proposer })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.equal(oracleEntries(out)[0].artifact.binding, "mismatch")
})

test("CP4-fix3 regression: actual I3 and I1 results cannot hide physical evidence under inconclusive", async (t) => {
  if (!needBrowser(t)) return
  for (const caseId of ["I3", "I1"]) {
    const sample = phase2aMatrixCases.find(s => s.caseId === caseId)
    const clean = await runPhase2aMatrixCase(sample, { browser })
    assert.equal(clean.out.stopReason, "converged")
    for (const mode of ["inner-id", "missing-digest", "pass-contradiction"]) {
      const result = structuredClone(clean.out.finalResult)
      result.runtime.status = "inconclusive"
      result.aggregate = mode === "pass-contradiction" ? "pass" : "inconclusive"
      for (const group of result.runtime.byEnvironment) {
        if (mode === "inner-id") group.observation.environment.id = "not-frozen"
        if (mode === "missing-digest") { delete group.observation.artifactDigest; delete group.evidence.artifactDigest }
      }
      const initial = caseId === "I1" ? clean.evaluations[0].state : { ...clean.out.finalState, A: null }
      const { proposer, counter } = countingProposer([() => clean.proposals])
      const out = await run({ state: initial, frozen: frozenOf(sample), declare: declareFor(sample.baseId), attribute: undefined,
        oracle: async ({ round }) => caseId === "I1" && round === 0 ? clean.evaluations[0].result : result, proposer })
      assert.equal(out.history.accepted.length, 0, caseId + ":" + mode)
      if (caseId === "I3") {
        assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
        assert.equal(counter.calls, 0)
      } else assert.equal(out.audit.find(e => e.kind === "reject")?.rule, "artifact-binding")
    }
  }
})

test("default budgets follow spec 6.4", () => {
  assert.deepEqual({ ...PHASE2A_LOOP_BUDGETS },
    { maxIterations: 8, maxOracleRuns: 16, maxConsecutiveRejections: 4, maxProposalsPerRound: 3, wallclockMs: 120000 })
})

test("S1 converges in exactly 2 rounds: stage advance first, runtime repair second", async () => {
  const { oracle, calls } = stubOracle()
  const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 20, 10)], (ctx) => [gapProposal(ctx, 10, 0)]])
  const out = await run({ state: gapState(20), oracle, proposer })
  assert.equal(out.stopReason, "converged")
  assert.equal(out.progressOutcome, "repaired-pass")
  assert.equal(out.rounds, 2)
  assert.equal(out.oracleRuns, 3)
  assert.equal(counter.calls, 2)
  assert.deepEqual(calls.map((call) => call.gap), [20, 10, 0])
  // ir-inferred proposals regenerate the artifact through the certified lowering: A is cleared, the flag is set.
  assert.deepEqual(calls.slice(1).map((call) => [call.A, call.regenerateArtifact]), [[null, true], [null, true]])
  assert.equal(gapOf(out.finalState), 0)
  assert.deepEqual(out.history.accepted.map((item) => item.rule), ["stage-advance", "stage-advance"])
  assert.ok(out.audit.length > 0)
  assert.ok(out.audit.every((entry, index) => entry.step === index + 1 && typeof entry.kind === "string"))
  assert.equal(out.audit.at(-1).kind, "stop")
  assert.ok(Object.isFrozen(out))
})

test("C-FP: a resubmitted rejected patch is rejected by fingerprint without a second Oracle call", async () => {
  const { oracle, calls } = stubOracle()
  const same = (ctx) => [gapProposal(ctx, 20, 30, "same")]
  const { proposer } = countingProposer([same, same, same, same, same])
  const out = await run({ state: gapState(20), oracle, proposer })
  assert.equal(out.stopReason, "budget-exhausted:consecutiveRejections")
  assert.equal(out.progressOutcome, "no-improvement")
  assert.deepEqual(calls.map((call) => call.gap), [20, 30])
  const rejections = out.audit.filter((entry) => entry.kind === "reject")
  assert.equal(rejections.length, 4)
  assert.equal(rejections[0].rule, "phi-not-decreasing")
  assert.ok(rejections.slice(1).every((entry) => entry.rule === "fingerprint" && entry.code === "duplicate" && entry.oracleCalls === 0))
})

test("C-OSC: alternating between two values calls the Oracle once per value and stops on rejections", async () => {
  const { oracle, calls } = stubOracle()
  const value = (after) => (ctx) => [gapProposal(ctx, 20, after)]
  const { proposer } = countingProposer([value(30), value(40), value(30), value(40), value(30), value(40)])
  const out = await run({ state: gapState(20), oracle, proposer })
  assert.equal(out.stopReason, "budget-exhausted:consecutiveRejections")
  assert.deepEqual(calls.map((call) => call.gap), [20, 30, 40])
  assert.equal(out.rounds, 4)
  assert.deepEqual(out.history.rejected.map((item) => item.rule).sort(), ["phi-not-decreasing", "phi-not-decreasing"])
})

test("non-patchable classes stop before any Proposer call (real attribution of the archived N1 result)", async () => {
  const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 0, 1)]])
  const fixture = CASES.N1
  const oracle = async () => structuredClone(archived("N1").result)
  const out = await phase2aRunLoop({ state: { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view), A: null },
    frozen: frozenOf(fixture), sourceDigests: SOURCES, oracle, proposer })
  assert.equal(out.stopReason, "non-patchable:explicit-conflict")
  assert.equal(out.progressOutcome, "no-improvement")
  assert.equal(counter.calls, 0)
  assert.equal(out.oracleRuns, 1)
  for (const repairClass of ["critical-unknown", "environment-integrity-violation", "runtime-violated-unclassified"]) {
    const { oracle: stub } = stubOracle()
    const attribute = ({ result }) => [{ recordId: "r", patchable: false, repairClass, stage: "runtime", aggregate: result.aggregate,
      oracleRun: { resultDigest: digest(result) }, locus: [] }]
    const out2 = await run({ state: gapState(10), oracle: stub, proposer, attribute })
    assert.equal(out2.stopReason, "non-patchable:" + repairClass)
  }
  assert.equal(counter.calls, 0)
})

test("a non-patchable class after an improvement keeps partially-improved; repaired-pass only with converged", async () => {
  const { oracle } = stubOracle()
  const attribute = (input) => {
    const records = stubAttribute(input)
    return records[0].stage === "runtime" ? [{ ...records[0], patchable: false, repairClass: "semantic-engine-divergence" }] : records
  }
  const { proposer } = countingProposer([(ctx) => [gapProposal(ctx, 20, 10)]])
  const out = await run({ state: gapState(20), oracle, proposer, attribute })
  assert.equal(out.stopReason, "non-patchable:semantic-engine-divergence")
  assert.equal(out.progressOutcome, "partially-improved")
})

test("budgets: iterations, oracle runs and wallclock stop the loop with their own reason", async () => {
  const s1 = [(ctx) => [gapProposal(ctx, 20, 10)], (ctx) => [gapProposal(ctx, 10, 0)]]
  const iterations = await run({ state: gapState(20), oracle: stubOracle().oracle, proposer: countingProposer(s1).proposer,
    budgets: { maxIterations: 1 } })
  assert.equal(iterations.stopReason, "budget-exhausted:iterations")
  assert.equal(iterations.progressOutcome, "partially-improved")
  const oracleRuns = await run({ state: gapState(20), oracle: stubOracle().oracle, proposer: countingProposer(s1).proposer,
    budgets: { maxOracleRuns: 2 } })
  assert.equal(oracleRuns.stopReason, "budget-exhausted:oracleRuns")
  assert.equal(oracleRuns.oracleRuns, 2)
  let clock = 0
  const wallclock = await run({ state: gapState(20), oracle: stubOracle().oracle, proposer: countingProposer(s1).proposer,
    budgets: { wallclockMs: 10 }, now: () => (clock += 6) })
  assert.equal(wallclock.stopReason, "budget-exhausted:wallclock")
})

test("an empty proposal set stops with no-admissible-proposal", async () => {
  const { proposer } = countingProposer([() => []])
  const out = await run({ state: gapState(20), oracle: stubOracle().oracle, proposer })
  assert.equal(out.stopReason, "no-admissible-proposal")
  assert.equal(out.progressOutcome, "no-improvement")
})

test("L0 rejections never call the Oracle; malformed proposals count as rejections", async () => {
  const { oracle, calls } = stubOracle()
  const explicitWrite = (ctx) => [{ ...gapProposal(ctx, 20, 10), ops: [{ op: "set", path: "candidate-a/root/size.inline",
    beforeDigest: digest({ kind: "fixed", valueLu: 100 }), after: { kind: "fixed", valueLu: 90 } }] }]
  const broken = () => [{ patchId: "x" }]
  const { proposer } = countingProposer([explicitWrite, broken, explicitWrite, broken])
  const out = await run({ state: gapState(20), oracle, proposer })
  assert.equal(out.stopReason, "budget-exhausted:consecutiveRejections")
  assert.deepEqual(calls.map((call) => call.gap), [20])
  const rules = out.audit.filter((entry) => entry.kind === "reject").map((entry) => entry.rule)
  assert.equal(rules.length, 4)
  assert.ok(rules.includes("schema"))
  assert.ok(rules.filter((rule) => rule !== "schema").every((rule) => ["R1", "R6"].includes(rule)), rules.join(","))
})

test("among several accepted candidates of one round the 6.2 tie-break picks the fewest changed fields", async () => {
  const { oracle } = stubOracle()
  const two = (ctx) => [gapProposal(ctx, 20, 10, "a"), gapProposal(ctx, 20, 0, "b")]
  const { proposer } = countingProposer([two])
  const out = await run({ state: gapState(20), oracle, proposer })
  assert.equal(out.audit.find((entry) => entry.kind === "select").patchId, "a")
})

// ---- CP3 review fixes ----

// Like stubOracle, but every state that reaches the artifact stage also carries a lowering, so the loop regenerates A.
function loweringOracle() {
  const calls = []
  const oracle = async ({ state, regenerateArtifact }) => {
    calls.push({ gap: gapOf(state), A: state.A, regenerateArtifact })
    const result = structuredClone(resultFor(gapOf(state)))
    if (result.artifact) result.lowering = { status: "pass", source: "<div data-gap=\"" + gapOf(state) + "\"></div>", traceMap: [] }
    return result
  }
  return { oracle, calls }
}

test("P1-3: an Oracle budget exhausted mid-round keeps an accepted candidate that already passes (converged)", async () => {
  const { oracle, calls } = stubOracle()
  const two = (ctx) => [gapProposal(ctx, 20, 0, "a"), gapProposal(ctx, 20, 10, "b")]
  const out = await run({ state: gapState(20), oracle, proposer: countingProposer([two]).proposer, budgets: { maxOracleRuns: 2 } })
  assert.deepEqual(calls.map((call) => call.gap), [20, 0])
  assert.equal(out.stopReason, "converged")
  assert.equal(out.progressOutcome, "repaired-pass")
  assert.equal(gapOf(out.finalState), 0)
  assert.equal(out.audit.find((entry) => entry.kind === "select").patchId, "a")
})

test("P1-3: an Oracle budget exhausted mid-round commits an improving candidate (partially-improved)", async () => {
  const { oracle, calls } = stubOracle()
  const two = (ctx) => [gapProposal(ctx, 20, 10, "a"), gapProposal(ctx, 20, 5, "b")]
  const out = await run({ state: gapState(20), oracle, proposer: countingProposer([two]).proposer, budgets: { maxOracleRuns: 2 } })
  assert.deepEqual(calls.map((call) => call.gap), [20, 10])
  assert.equal(out.stopReason, "budget-exhausted:oracleRuns")
  assert.equal(out.progressOutcome, "partially-improved")
  assert.equal(gapOf(out.finalState), 10)
  assert.equal(out.oracleRuns, 2)
})

test("P2-1: two equivalent proposals of one round call the Oracle once", async () => {
  const { oracle, calls } = stubOracle()
  const twin = (ctx) => [gapProposal(ctx, 20, 10, "a"), gapProposal(ctx, 20, 10, "a2")]
  const out = await run({ state: gapState(20), oracle, proposer: countingProposer([twin]).proposer })
  assert.deepEqual(calls.map((call) => call.gap), [20, 10])
  const rejection = out.audit.find((entry) => entry.kind === "reject" && entry.patchId === "a2")
  assert.ok(rejection, JSON.stringify(out.audit.map((entry) => entry.kind)))
  assert.deepEqual([rejection.rule, rejection.code, rejection.oracleCalls], ["fingerprint", "duplicate", 0])
})

// CP3 fix 3 (P1-C): an Oracle that evaluates exactly the Harness artifact. Its lowering source is state.A when the state
// carries one, otherwise the Harness certified lowering of (X, M) under the injected declaration.
function certifiedSource(state, declare, fixture = CASES.P1) {
  if (typeof state.A?.source === "string") return state.A.source
  const view = createLayoutView(phase2aProject(state.X, state.M))
  const representative = view.candidates.find((candidate) => candidate.candidateId === "candidate-a")
  const lowered = lowerLayoutArtifact({ representative, declaration: declare(representative), target: "web",
    environment: fixture.input.view.environments[0], lossBudget: fixture.input.lossBudget ?? undefined })
  assert.equal(lowered.status, "pass")
  return lowered.source
}
function boundOracle(declare) {
  const calls = []
  const oracle = async ({ state, regenerateArtifact }) => {
    calls.push({ gap: gapOf(state), A: state.A, regenerateArtifact })
    const result = structuredClone(resultFor(gapOf(state)))
    if (result.artifact && declare) {
      const source = certifiedSource(state, declare)
      result.lowering = { status: "pass", source, traceMap: [] }
      for (const group of result.runtime?.byEnvironment ?? []) group.observation = {
        environment: { id: group.evidence.environmentId }, artifactDigest: sha(source) }
    }
    return result
  }
  return { oracle, calls }
}

test("P2-5: with a real Harness A (declare injected), reverting an ir-inferred patch is a duplicate", async () => {
  const declare = declareFor("P1")
  const { oracle, calls } = boundOracle(declare)
  const { proposer } = countingProposer([(ctx) => [gapProposal(ctx, 10, 5, "down")], (ctx) => [gapProposal(ctx, 5, 10, "back")]])
  const out = await run({ state: gapState(10), oracle, proposer, declare })
  assert.equal(out.history.accepted.length, 1)
  assert.ok(out.finalState.A, "the Harness certifies an artifact of its own")
  const entries = oracleEntries(out)
  assert.ok(entries.every((entry) => entry.artifact.binding === "match"), JSON.stringify(entries.map((entry) => entry.artifact)))
  assert.equal(sha(out.finalState.A.source), entries.at(-1).artifact.harnessDigest)
  assert.deepEqual(calls.map((call) => call.gap), [10, 5])
  const rejection = out.audit.find((entry) => entry.kind === "reject" && entry.patchId === "back")
  assert.ok(rejection, JSON.stringify(out.audit.map((entry) => [entry.kind, entry.rule, entry.code])))
  assert.deepEqual([rejection.rule, rejection.code, rejection.oracleCalls], ["fingerprint", "duplicate", 0])
})

test("P1-C: an Oracle source with no Harness artifact (no declare) is unbound; attribution and Proposer are never called", async () => {
  const { oracle } = loweringOracle()
  const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 10, 5)]])
  let attributions = 0
  const out = await run({ state: gapState(10), oracle, proposer, declare: null,
    attribute: (input) => { attributions += 1; return stubAttribute(input) } })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.deepEqual([counter.calls, attributions], [0, 0])
  assert.equal(out.finalState.A, null)
  const [entry] = oracleEntries(out)
  assert.deepEqual([entry.artifact.binding, entry.artifact.bound, entry.artifact.oracleDigest === null], ["uncertified", false, false])
  assert.deepEqual([out.finalRecords[0].repairClass, out.finalRecords[0].patchable], ["artifact-binding-mismatch", false])
})

test("P2-4: a proposal that throws while being read counts as a rejection and does not break the loop", async () => {
  const { oracle, calls } = stubOracle()
  const hostile = () => [{ get patchId() { throw new Error("boom") } }]
  const out = await run({ state: gapState(20), oracle, proposer: countingProposer([hostile]).proposer })
  assert.equal(out.stopReason, "no-admissible-proposal")
  const rejection = out.audit.find((entry) => entry.kind === "reject")
  assert.deepEqual([rejection.code, rejection.reason, rejection.oracleCalls], ["malformed", "unreadable-proposal", 0])
  assert.deepEqual(calls.map((call) => call.gap), [20])
})

test("P1-1: the default attribution hands the probe the admitted state and the frozen inputs, not the Oracle artifact", async () => {
  const fixture = CASES.N9b
  const frozen = frozenOf(fixture)
  const calls = []
  const integrityProbe = async (args) => { calls.push(args); return { status: "unavailable", reason: "test" } }
  const { proposer, counter } = countingProposer([])
  const declare = declareFor("N9b")
  const out = await phase2aRunLoop({ state: { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view), A: null },
    frozen, sourceDigests: SOURCES, oracle: async () => structuredClone(archived("N9b").result), proposer, integrityProbe, declare })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].state.A, null)
  assert.equal(calls[0].frozen, frozen)
  // CP3 fix 2: the injected certified declaration reaches the probe.
  assert.equal(calls[0].declare, declare)
  assert.equal(out.stopReason, "non-patchable:runtime-violated-unclassified")
  assert.equal(counter.calls, 0)
})

// ---- CP3 second review fixes (P1-A, mixed states, empty records, probe wiring) ----

let browser = null
let launchError = null
before(async () => {
  try { browser = await chromium.launch({ headless: true }) } catch (error) { launchError = error }
})
after(async () => { if (browser) await browser.close() })
// Chromium is required; without it the test is reported as skipped (unavailable), never as a pass.
function needBrowser(t) {
  if (browser) return true
  t.skip("unavailable: chromium launch failed: " + (launchError?.message ?? "unknown"))
  return false
}

const sha = (text) => "sha256:" + createHash("sha256").update(text, "utf8").digest("hex")
// Certified declaration built the way the Phase 1 pipeline builds it; the loop receives it as an injected function.
function declareFor(caseId) {
  return (representative) => resolveLayoutCapabilities({
    ...capabilityInput(representative, "web", CASES[caseId].input.capability, CASES[caseId].input.lossBudget), target: "web" })
}
const FORGED = "<div data-uiir-layout-node=\"a\" style=\"flex:0 0 57px\"></div>"
const n9bState = () => ({ X: CASES.N9b.input.view, M: phase2aInitEpistemicMap(CASES.N9b.input.view), A: null })
const oracleEntries = (out) => out.audit.filter((entry) => entry.kind === "oracle")

// CP3 fix 3 (P1-C): expectation changed. Before, this Oracle (it evaluates <div data-gap>, never A) converged under
// binding mismatch; now every such candidate is rejected by artifact-binding and the loop never converges.
test("P1-A / P1-C: an Oracle that evaluated another source never enters A, is never accepted and never converges", async () => {
  const { oracle } = loweringOracle()
  const { proposer } = countingProposer([(ctx) => [gapProposal(ctx, 20, 10)], (ctx) => [gapProposal(ctx, 20, 0)]])
  const out = await run({ state: gapState(20), oracle, proposer })
  assert.equal(out.stopReason, "no-admissible-proposal")
  assert.equal(out.progressOutcome, "no-improvement")
  assert.deepEqual(out.history.accepted, [])
  const artifacts = oracleEntries(out).map((entry) => entry.artifact)
  assert.equal(artifacts.length, 3)
  // gap 20 stops at preflight: no Oracle source, no grounded representative; nothing to bind, so the result stands.
  assert.deepEqual([artifacts[0].binding, artifacts[0].oracleDigest, artifacts[0].bound], ["uncertified", null, true])
  for (const [index, gap] of [[1, 10], [2, 0]]) {
    assert.deepEqual([artifacts[index].binding, artifacts[index].bound], ["mismatch", false], String(gap))
    assert.equal(artifacts[index].oracleDigest, sha("<div data-gap=\"" + gap + "\"></div>"), String(gap))
    assert.equal(artifacts[index].origin, "harness-certified-lowering", String(gap))
    assert.notEqual(artifacts[index].harnessDigest, artifacts[index].oracleDigest, String(gap))
  }
  const rejections = out.audit.filter((entry) => entry.kind === "reject")
  assert.deepEqual(rejections.map((entry) => [entry.rule, entry.code, entry.oracleCalls]),
    [["artifact-binding", "mismatch", 1], ["artifact-binding", "mismatch", 1]])
  assert.equal(out.finalState.A, null)
})

test("P1-A / probe wiring: with the real probe and a real declare, N9b stays an environment-integrity-violation", async (t) => {
  if (!needBrowser(t)) return
  const integrityProbe = (args) => phase2aIntegrityProbe({ ...args, browser })
  const observedDigest = archived("N9b").result.runtime.byEnvironment[0].observation.artifactDigest
  for (const forged of [false, true]) {
    const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 0, 1)]])
    const oracle = async () => {
      const result = structuredClone(archived("N9b").result)
      if (forged) result.lowering = { ...(result.lowering ?? {}), status: "pass", source: FORGED, traceMap: [] }
      return result
    }
    const out = await phase2aRunLoop({ state: n9bState(), frozen: frozenOf(CASES.N9b), sourceDigests: SOURCES, oracle, proposer,
      integrityProbe, declare: declareFor("N9b") })
    const label = forged ? "forged" : "archived"
    assert.equal(counter.calls, 0, label)
    // A is the Harness's own certified lowering, which reproduces the digest the Oracle observed.
    assert.notEqual(out.finalState.A.source, FORGED, label)
    assert.equal(sha(out.finalState.A.source), observedDigest, label)
    if (forged) {
      // CP3 fix 3 (P1-C): the forged lowering is not bound to A, so neither attribution nor the probe runs on it.
      assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch", label)
      assert.deepEqual([oracleEntries(out)[0].artifact.binding, out.finalRecords[0].repairClass], ["mismatch", "artifact-binding-mismatch"])
    } else {
      assert.equal(out.stopReason, "non-patchable:environment-integrity-violation", label)
      assert.equal(oracleEntries(out)[0].artifact.binding, "match", label)
      assert.equal(out.finalRecords[0].evidence.integrity.status, "violated", label)
    }
  }
})

// CP3 fix 3 (P1-C): expectation changed from runtime-violated-unclassified (probe: artifact-digest-mismatch) to an
// unbound stop before the probe: the forged lowering is not A.
test("P1-A / P1-C: a forged source with a matching observation digest is unbound and never reaches the probe", async (t) => {
  if (!needBrowser(t)) return
  let probes = 0
  const integrityProbe = (args) => { probes += 1; return phase2aIntegrityProbe({ ...args, browser }) }
  const oracle = async () => {
    const result = structuredClone(archived("N9b").result)
    result.lowering = { ...(result.lowering ?? {}), status: "pass", source: FORGED, traceMap: [] }
    for (const group of result.runtime.byEnvironment) group.observation.artifactDigest = sha(FORGED)
    return result
  }
  const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 0, 1)]])
  const out = await phase2aRunLoop({ state: n9bState(), frozen: frozenOf(CASES.N9b), sourceDigests: SOURCES, oracle, proposer,
    integrityProbe, declare: declareFor("N9b") })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.deepEqual([counter.calls, probes], [0, 0])
  assert.equal(out.finalRecords[0].evidence.integrity, undefined)
  assert.equal(oracleEntries(out)[0].artifact.binding, "mismatch")
  assert.notEqual(out.finalState.A?.source, FORGED)
})

test("mixed patchable and non-patchable records stop at once with 0 Proposer calls", async () => {
  for (const repairClass of ["environment-integrity-violation", "semantic-engine-divergence"]) {
    for (const blockerFirst of [false, true]) {
      const { oracle, calls } = stubOracle()
      const attribute = (input) => {
        const records = stubAttribute(input)
        if (!records[0].patchable) return records
        const blocker = { ...records[0], recordId: "blk", patchable: false, repairClass, locus: [] }
        return blockerFirst ? [blocker, ...records] : [...records, blocker]
      }
      const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 10, 0)]])
      const out = await run({ state: gapState(10), oracle, proposer, attribute })
      const label = repairClass + ":" + blockerFirst
      assert.equal(out.stopReason, "non-patchable:" + repairClass, label)
      assert.equal(counter.calls, 0, label)
      assert.deepEqual(calls.map((call) => call.gap), [10], label)
      assert.deepEqual(out.audit.at(-1).blocking, [repairClass], label)
    }
  }
})

test("empty, malformed, class-less or out-of-set attribution stops with harness-config, never non-patchable:unknown", async () => {
  const record = (repairClass, patchable = false) => [{ recordId: "r", patchable, repairClass }]
  // CP3 fix 3 (P2-1): the class is checked against the closed set; all-"none" on a non-pass stage and a patchable flag
  // on a non-patchable class are configuration faults too.
  const outputs = [[], null, undefined, "x", [{ recordId: "r", patchable: false }], record("unknown"), record("foo"), record("none"),
    record("explicit-conflict", true), () => { throw new Error("attributor crashed") }]
  for (const [index, value] of outputs.entries()) {
    const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 10, 0)]])
    const out = await run({ state: gapState(10), oracle: stubOracle().oracle, proposer,
      attribute: typeof value === "function" ? value : () => value })
    assert.equal(out.stopReason, "non-patchable:harness-config", String(index))
    assert.equal(counter.calls, 0, String(index))
  }
})

test("a probe that throws inside the loop leaves the runtime violation unclassified", async () => {
  const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 0, 1)]])
  const integrityProbe = async () => { throw new Error("probe crashed") }
  const out = await phase2aRunLoop({ state: n9bState(), frozen: frozenOf(CASES.N9b), sourceDigests: SOURCES,
    oracle: async () => structuredClone(archived("N9b").result), proposer, integrityProbe, declare: declareFor("N9b") })
  assert.equal(out.stopReason, "non-patchable:runtime-violated-unclassified")
  assert.equal(out.finalRecords[0].evidence.integrity, undefined)
  assert.equal(counter.calls, 0)
})

// ---- CP3 third review fixes (P1-C binding gate, adapter layer, P2s) ----

test("P1-C: N7b with the real attribution stops on the binding mismatch; no scope in Oracle coordinates is offered", async () => {
  const record = archived("N7b")
  const { proposer, counter } = countingProposer([() => []])
  const out = await phase2aRunLoop({ state: { X: CASES.N7b.input.view, M: phase2aInitEpistemicMap(CASES.N7b.input.view), A: null },
    frozen: frozenOf(CASES.N7b), sourceDigests: SOURCES, oracle: async () => structuredClone(record.result), proposer,
    declare: declareFor("N7b") })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.equal(counter.calls, 0)
  assert.deepEqual([out.finalRecords[0].patchable, out.finalRecords[0].allowedPatchScope], [false, []])
  const [entry] = oracleEntries(out)
  assert.deepEqual([entry.artifact.binding, entry.artifact.origin, entry.attribution], ["mismatch", "harness-certified-lowering", "skipped-unbound"])
  // The misalignment the review reproduced: one range, two texts. The loop no longer hands it to a Proposer.
  assert.equal(record.result.lowering.source.slice(1803, 1810), "gap:1px")
  assert.equal(out.finalState.A.source.slice(1803, 1810), "gap:0px")
})

test("P1-C: a state that keeps A (artifact layer) is unbound against another Oracle source and bound against A itself", async () => {
  const declare = declareFor("P1")
  const base = gapState(10)
  const state = { ...base, A: { source: certifiedSource(base, declare), trace: [] } }
  const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 10, 0)]])
  const out = await run({ state, oracle: loweringOracle().oracle, proposer })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.equal(counter.calls, 0)
  assert.deepEqual([oracleEntries(out)[0].artifact.binding, oracleEntries(out)[0].artifact.origin], ["mismatch", "initial-artifact"])
  assert.equal(out.finalState.A.source, state.A.source)
  const bound = await run({ state, oracle: stubOracle().oracle, proposer: countingProposer([(ctx) => [gapProposal(ctx, 10, 0)]]).proposer })
  assert.equal(bound.stopReason, "converged")
  assert.deepEqual(oracleEntries(bound).map((entry) => [entry.artifact.binding, entry.artifact.origin]),
    [["match", "initial-artifact"], ["match", "harness-certified-lowering"]])
})

test("an unreadable or failing Oracle result stops fail-closed as evidence-unavailable and never throws", async () => {
  const cases = [
    ["oracle-result-unreadable", async () => ({ aggregate: "pass", get semantic() { throw new Error("boom") } })],
    ["oracle-failed", async () => { throw new Error("down") }],
  ]
  for (const [fault, oracle] of cases) {
    const { proposer, counter } = countingProposer([(ctx) => [gapProposal(ctx, 10, 0)]])
    const out = await run({ state: gapState(10), oracle, proposer })
    assert.equal(out.stopReason, "non-patchable:evidence-unavailable", fault)
    assert.equal(out.progressOutcome, "no-improvement", fault)
    assert.equal(counter.calls, 0, fault)
    assert.deepEqual([oracleEntries(out)[0].fault, oracleEntries(out)[0].attribution], [fault, "skipped-unreadable"], fault)
  }
  // A candidate whose evaluation is unreadable is rejected before R2b and never accepted, even with an aggregate of pass.
  let calls = 0
  const honest = stubOracle().oracle
  const flaky = async (args) => (calls++ === 0 ? honest(args) : { aggregate: "pass", get runtime() { throw new Error("x") } })
  const out = await run({ state: gapState(10), oracle: flaky, proposer: countingProposer([(ctx) => [gapProposal(ctx, 10, 0)]]).proposer })
  const rejection = out.audit.find((entry) => entry.kind === "reject")
  assert.deepEqual([rejection.rule, rejection.code, rejection.oracleCalls], ["oracle-evidence", "oracle-result-unreadable", 1])
  assert.deepEqual(out.history.accepted, [])
  assert.notEqual(out.stopReason, "converged")
})

// N7b through the adapter layer: A carries the Phase 1 gap fault, written into the Harness's own certified lowering.
function n7bAdapterSetup() {
  const fixture = CASES.N7b
  const declare = declareFor("N7b")
  const X = fixture.input.view
  const M = phase2aInitEpistemicMap(X)
  const representative = createLayoutView(phase2aProject(X, M)).candidates[0]
  const lowered = lowerLayoutArtifact({ representative, declaration: declare(representative), target: "web",
    environment: X.environments[0], lossBudget: fixture.input.lossBudget })
  assert.equal(lowered.status, "pass")
  const faulty = lowered.source.replace("gap:0px", "gap:1px")
  assert.notEqual(faulty, lowered.source)
  return {
    frozen: frozenOf(fixture), declare, clean: lowered.source,
    capability: (rep, target) => capabilityInput(rep, target, fixture.input.capability, fixture.input.lossBudget),
    state: { X, M, A: { source: faulty, trace: structuredClone(lowered.traceMap) } },
  }
}
const artifactRepair = (ctx) => [{ patchId: "fix-gap", proposer: PROPOSER, layer: "artifact", rationale: "test",
  basedOn: { resultDigest: ctx.records[0].resultDigest, recordIds: [ctx.records[0].recordId] },
  ops: [{ op: "replace-range", traceRange: ctx.artifactSlice[0].traceRange, beforeDigest: digest(ctx.artifactSlice[0].text), after: "gap:0px" }] }]

test("P1-C adapter: the frozen lowering and audit see exactly state.A; scope is in A coordinates; offline runtime stays unavailable", async () => {
  const s = n7bAdapterSetup()
  const oracle = phase2aCreateOracle({ frozen: s.frozen, capabilityInput: s.capability })
  const seen = []
  const tracked = async (args) => { const result = await oracle(args); seen.push(result.lowering?.source ?? null); return result }
  const contexts = []
  const { proposer, counter } = countingProposer([(ctx) => { contexts.push(ctx); return artifactRepair(ctx) }])
  const out = await phase2aRunLoop({ state: s.state, frozen: s.frozen, sourceDigests: SOURCES, oracle: tracked, proposer, declare: s.declare })
  assert.deepEqual(seen, [s.state.A.source, s.clean])
  assert.equal(counter.calls, 1)
  assert.deepEqual(contexts[0].artifactSlice.map((slice) => [slice.property, slice.text]), [["gap", "gap:1px"]])
  assert.deepEqual(oracleEntries(out).map((entry) => [entry.stage, entry.artifact.binding, entry.artifact.origin]),
    [["artifact", "match", "initial-artifact"], ["runtime", "match", "state-artifact"]])
  assert.equal(out.history.accepted[0].rule, "stage-advance")
  assert.equal(out.finalState.A.source, s.clean)
  // No browser: the frozen pipeline reports runtime unavailable. Never pass, never converged.
  assert.equal(out.stopReason, "non-patchable:evidence-unavailable")
  assert.equal(out.progressOutcome, "partially-improved")
})

test("P1-C adapter with Chromium: the repaired Harness artifact is the artifact the frozen runtime observed", async (t) => {
  if (!needBrowser(t)) return
  const s = n7bAdapterSetup()
  const oracle = phase2aCreateOracle({ frozen: s.frozen, capabilityInput: s.capability, browser })
  const { proposer } = countingProposer([artifactRepair])
  const out = await phase2aRunLoop({ state: s.state, frozen: s.frozen, sourceDigests: SOURCES, oracle, proposer, declare: s.declare })
  assert.equal(out.stopReason, "converged", JSON.stringify(out.audit.at(-1)))
  assert.equal(out.progressOutcome, "repaired-pass")
  assert.equal(out.finalState.A.source, s.clean)
  for (const group of out.finalResult.runtime.byEnvironment) assert.equal(group.observation.artifactDigest, sha(out.finalState.A.source))
  assert.equal(oracleEntries(out).at(-1).artifact.binding, "match")
})

// CP3 P2 cleanup (RED first): per-environment artifact binding, malformed initial state, Harness-only classes, initial-artifact label.
test("CP3-P2#1: a runtime observation not built from A is unbound even when the Oracle lowering claims A", async () => {
  const state = { ...gapState(10), A: { source: "A-SRC", trace: [] } }
  const oracle = async () => {
    const result = structuredClone(resultFor(10))
    result.lowering = { status: "pass", source: "A-SRC", traceMap: [] }
    result.runtime.byEnvironment[0].observation = { artifactDigest: sha("OTHER-SRC") }
    return result
  }
  const { proposer, counter } = countingProposer([])
  let attributions = 0
  const out = await run({ state, oracle, proposer, attribute: (input) => { attributions += 1; return stubAttribute(input) } })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.deepEqual([counter.calls, attributions], [0, 0])
  assert.equal(oracleEntries(out)[0].artifact.bound, false)
})

test("CP3-P2#2: a malformed initial state stops as harness-config instead of throwing", async () => {
  const oracle = async () => structuredClone(resultFor(0))
  for (const X of [null, {}]) {
    const out = await run({ state: { X, M: {}, A: null }, oracle, proposer: countingProposer([]).proposer })
    assert.equal(out.stopReason, "non-patchable:harness-config")
  }
})

test("CP3-P2#3: an attribution that reports a loop-only or unknown class is a Harness fault", async () => {
  for (const repairClass of ["artifact-binding-mismatch", "invalid-input"]) {
    const { proposer, counter } = countingProposer([])
    const out = await run({ state: gapState(10), oracle: stubOracle().oracle, proposer,
      attribute: () => [{ recordId: "forged", stage: "artifact", aggregate: "violated", repairClass, patchable: false, locus: [], evidence: { code: "forged" } }] })
    assert.equal(out.stopReason, "non-patchable:harness-config", repairClass)
    assert.equal(counter.calls, 0)
  }
})

test("CP3-P2#4: a caller-supplied initial A is labelled initial-artifact, not state-artifact", async () => {
  const state = { ...gapState(10), A: { source: "A-SRC", trace: [] } }
  const oracle = async () => {
    const result = structuredClone(resultFor(10))
    result.lowering = { status: "pass", source: "A-SRC", traceMap: [] }
    result.runtime.byEnvironment[0].observation = { artifactDigest: sha("A-SRC") }
    return result
  }
  const out = await run({ state, oracle, proposer: countingProposer([]).proposer, attribute: stubAttribute })
  assert.equal(oracleEntries(out)[0].artifact.origin, "initial-artifact")
})

// CP3 P2#6 (test gaps, written after the fix): artifact-stage absence and an unavailable certified lowering are unbound.
test("CP3-P2#6a: a runtime-stage Oracle result with no lowering source is oracle-absent, unbound, and never attributed", async () => {
  const oracle = async () => {
    const result = structuredClone(resultFor(0))
    delete result.lowering
    return result
  }
  const { proposer, counter } = countingProposer([])
  let attributions = 0
  const out = await run({ state: gapState(0), oracle, proposer, attribute: (input) => { attributions += 1; return stubAttribute(input) } })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.deepEqual([counter.calls, attributions], [0, 0])
  assert.deepEqual([oracleEntries(out)[0].artifact.binding, oracleEntries(out)[0].artifact.bound], ["oracle-absent", false])
})

test("CP3-P2#6b: a declaration that throws leaves no Harness artifact, so the Oracle result is uncertified and unbound", async () => {
  const { oracle } = stubOracle()
  const { proposer, counter } = countingProposer([])
  const out = await run({ state: gapState(10), oracle, proposer, declare: () => { throw new Error("declare failed") } })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.equal(counter.calls, 0)
  assert.deepEqual([oracleEntries(out)[0].artifact.binding, oracleEntries(out)[0].artifact.bound], ["uncertified", false])
})

// CP4 regressions: rejected attribution must never establish progress, even on a bound pass.
test("CP4 P1-1: illegal initial pass attribution stops as harness-config", async () => {
  for (const repairClass of ["invalid-input", "artifact-binding-mismatch", "unrecognized-class"]) {
    const { proposer, counter } = countingProposer([])
    const out = await run({ state: gapState(0), oracle: stubOracle().oracle, proposer,
      attribute: () => [{ recordId: "bad", repairClass, patchable: false }] })
    assert.equal(out.stopReason, "non-patchable:harness-config", repairClass)
    assert.equal(counter.calls, 0)
    assert.notEqual(out.progressOutcome, "repaired-pass")
  }
})

test("CP4 P1-1: illegal candidate attribution is rejected before acceptance or convergence", async () => {
  for (const repairClass of ["invalid-input", "artifact-binding-mismatch", "unrecognized-class"]) {
    const { proposer } = countingProposer([(ctx) => [gapProposal(ctx, 10, 0)]])
    const out = await run({ state: gapState(10), oracle: stubOracle().oracle, proposer,
      attribute: (input) => input.result.aggregate === "pass"
        ? [{ recordId: "bad", repairClass, patchable: false }] : stubAttribute(input) })
    assert.deepEqual(out.history.accepted, [], repairClass)
    assert.notEqual(out.stopReason, "converged", repairClass)
    assert.equal(out.audit.find(entry => entry.kind === "reject").code, "invalid-attribution")
  }
})

function p7BoundResult(state, representativeId = "candidate-a") {
  const fixture = CASES.P7, declare = declareFor("P7")
  const representative = createLayoutView(phase2aProject(state.X, state.M)).candidates
    .find(candidate => candidate.candidateId === representativeId)
  const sources = fixture.input.view.environments.map(environment => {
    const lowered = lowerLayoutArtifact({ representative, declaration: declare(representative), environment,
      target: "web", lossBudget: fixture.input.lossBudget })
    assert.equal(lowered.status, "pass")
    return lowered.source
  })
  const result = structuredClone(resultFor(0))
  result.lowering = { status: "pass", source: sources[0] }
  result.runtime.byEnvironment = fixture.input.view.environments.map((environment, i) => ({
    status: "pass", evidence: { environmentId: environment.id, artifactDigest: sha(sources[i]) }, assertions: [], effectiveObligations: [],
    observation: { environment: { id: environment.id } },
  }))
  return result
}

test("CP4 P1-2: repeated IDs, extra IDs and first-environment digest substitutions fail binding", async () => {
  const fixture = CASES.P7
  const state = { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view), A: null }
  const clean = p7BoundResult(state)
  assert.equal(new Set(clean.runtime.byEnvironment.map(g => g.evidence.artifactDigest)).size, 3)
  for (const mode of ["duplicate", "extra", "first-digest", "missing-id"]) {
    const result = structuredClone(clean), groups = result.runtime.byEnvironment
    if (mode === "duplicate") result.runtime.byEnvironment = groups.map(() => structuredClone(groups[0]))
    if (mode === "extra") groups[2].evidence.environmentId = "not-frozen"
    if (mode === "first-digest") groups[1].evidence.artifactDigest = groups[0].evidence.artifactDigest
    if (mode === "missing-id") delete groups[1].evidence.environmentId
    const out = await run({ state, frozen: frozenOf(fixture), declare: declareFor("P7"),
      oracle: async () => result, proposer: countingProposer([]).proposer })
    assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch", mode)
    assert.equal(oracleEntries(out)[0].artifact.binding, "mismatch", mode)
  }
  // Matching is by environment identity, not accidental array order.
  clean.runtime.byEnvironment.reverse()
  const out = await run({ state, frozen: frozenOf(fixture), declare: declareFor("P7"),
    oracle: async () => clean, proposer: countingProposer([]).proposer })
  assert.equal(out.stopReason, "converged")
})

test("CP4 P1-3: a representative selected in s0 cannot change after an inferred repair", async () => {
  const state = gapState(10)
  const twin = structuredClone(state.X.candidates[0]); twin.candidateId = "candidate-b"
  state.X.candidates.push(twin)
  state.M = overlayMap(state.X, [GAP, "candidate-b/root/gap"])
  const oracle = async ({ state: admitted }) => {
    const repaired = gapOf(admitted) === 0
    const result = structuredClone(resultFor(repaired ? 0 : 10))
    const id = repaired ? "candidate-b" : "candidate-a"
    result.semantic.grounded.representativeCandidateId = id
    const representative = createLayoutView(phase2aProject(admitted.X, admitted.M)).candidates.find(c => c.candidateId === id)
    const lowered = lowerLayoutArtifact({ representative, declaration: declareFor("P1")(representative), target: "web",
      environment: frozenOf(CASES.P1).environments[0] })
    assert.equal(lowered.status, "pass")
    result.lowering = { status: "pass", source: lowered.source }
    result.runtime.byEnvironment[0].observation = { environment: { id: "web-320" }, artifactDigest: sha(lowered.source) }
    return result
  }
  const out = await run({ state, oracle, proposer: countingProposer([(ctx) => [gapProposal(ctx, 10, 0)]]).proposer })
  assert.deepEqual(out.history.accepted, [])
  const rejection = out.audit.find(entry => entry.kind === "reject")
  assert.deepEqual([rejection.rule, rejection.code], ["R2b", "representative-changed"])
})

test("CP4 P2-1: edited multi-environment artifact is rejected before a real candidate Oracle call", async () => {
  const declare = declareFor("P1")
  // Same geometry in two declared environments, with an initially Harness-certified A.
  const X = gapState(10).X
  X.environments.push({ ...X.environments[0], id: "web-second" })
  const state = { X, M: phase2aInitEpistemicMap(X), A: null }
  const frozen = { ...frozenOf(CASES.P1), environments: X.environments }
  let calls = 0
  const oracle = async ({ state: admitted }) => {
    calls++
    const result = structuredClone(resultFor(10))
    result.lowering = { status: "pass", source: certifiedSource(admitted, declare) }
    result.runtime = undefined
    result.aggregate = "violated"
    result.artifact = { status: "violated", code: "test-artifact-parameter" }
    return result
  }
  const out = await run({ state, frozen, declare, oracle,
    attribute: ({ result }) => [{ ...stubAttribute({ result })[0], repairClass: "implementation-defect",
      locus: [{ candidateId: "candidate-a", nodeId: "root", field: "gap", families: ["F2"], property: "gap",
        traceRange: { start: certifiedSource(state, declare).indexOf("gap:10px"),
          end: certifiedSource(state, declare).indexOf("gap:10px") + 8 } }] }],
    proposer: countingProposer([(ctx) => [{ ...artifactRepair(ctx)[0],
      ops: [{ ...artifactRepair(ctx)[0].ops[0], after: "gap:0px" }] }]]).proposer })
  assert.equal(calls, 1, JSON.stringify(out.audit))
  assert.equal(out.audit.find(e => e.kind === "reject")?.code, "edited-artifact-multi-environment", JSON.stringify(out.audit))
  assert.deepEqual(out.history.accepted, [])
})

// ---- CP3 P2 final (RED first): P2#3 closed class set, P2#5 per-environment binding and multi-environment edits, P2#6 ----

test("CP3-P2#3: invalid-input is outside the closed class set; a malformed preflight or grounded verdict is harness-config", () => {
  assert.equal(PHASE2A_REPAIR_CLASSES.includes("invalid-input"), false)
  const preflight = structuredClone(resultFor(0))
  preflight.aggregate = "violated"
  preflight.semantic.preflight = { status: "weird-status", issues: [] }
  const [a] = phase2aAttribute(preflight, { view: CASES.P1.input.view })
  assert.deepEqual([a.repairClass, a.evidence.code], ["harness-config", "invalid-input"])
  const grounded = structuredClone(resultFor(0))
  grounded.aggregate = "violated"
  grounded.semantic.grounded = { status: "weird-status" }
  const [b] = phase2aAttribute(grounded, { view: CASES.P1.input.view })
  assert.deepEqual([b.repairClass, b.evidence.code], ["harness-config", "invalid-input"])
})

test("CP3-P2#5a: a runtime environment with no artifact digest is a binding mismatch, never silently matched", async () => {
  const { oracle } = stubOracle()
  const bare = async (input) => {
    const result = structuredClone(await oracle(input))
    for (const group of result.runtime?.byEnvironment ?? []) delete group.observation
    return result
  }
  const { proposer, counter } = countingProposer([])
  const out = await run({ state: gapState(0), oracle: bare, proposer })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.deepEqual([counter.calls, oracleEntries(out)[0].artifact.binding], [0, "mismatch"])
})

test("CP3-P2#5b: fewer environment groups than the frozen environments is a binding mismatch", async () => {
  const declare = declareFor("P7")
  const fixture = CASES.P7
  const state = { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view), A: null }
  const oracle = async () => {
    const result = structuredClone(resultFor(0))
    const source = certifiedSource(state, declare, fixture)
    result.lowering = { status: "pass", source, traceMap: [] }
    result.runtime.byEnvironment[0].observation = { artifactDigest: sha(source) }
    return result
  }
  const { proposer, counter } = countingProposer([])
  const out = await run({ state, oracle, proposer, frozen: frozenOf(fixture), declare })
  assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch")
  assert.deepEqual([counter.calls, oracleEntries(out)[0].artifact.binding], [0, "mismatch"])
})

test("CP3-P2#5c: an edited artifact across several frozen environments fails closed before the Oracle is called", async () => {
  const fixture = CASES.P7
  const state = { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view), A: { source: "EDITED-SRC", trace: [] } }
  let oracleCalls = 0
  const oracle = async () => {
    oracleCalls += 1
    return structuredClone(resultFor(0))
  }
  const { proposer, counter } = countingProposer([])
  const out = await run({ state, oracle, proposer, frozen: frozenOf(fixture), declare: declareFor("P7") })
  assert.equal(out.stopReason, "non-patchable:evidence-unavailable")
  assert.deepEqual([oracleCalls, counter.calls], [0, 0])
  assert.equal(out.finalRecords[0].evidence.code, "edited-artifact-multi-environment")
})

test("CP3-P2#5d: real Chromium, unedited P7 across three environments binds every observation to its own certified lowering", async (t) => {
  if (!needBrowser(t)) return
  const fixture = CASES.P7
  const oracle = phase2aCreateOracle({ frozen: frozenOf(fixture), browser,
    capabilityInput: (representative, target) => capabilityInput(representative, target, fixture.input.capability, fixture.input.lossBudget) })
  const state = { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view), A: null }
  const { proposer, counter } = countingProposer([])
  const out = await phase2aRunLoop({ state, frozen: frozenOf(fixture), sourceDigests: SOURCES, oracle, proposer, declare: declareFor("P7") })
  assert.equal(out.stopReason, "converged", JSON.stringify(out.audit.at(-1)))
  assert.deepEqual([counter.calls, oracleEntries(out)[0].artifact.binding], [0, "match"])
  assert.equal(out.finalResult.runtime.byEnvironment.length, fixture.input.view.environments.length)
  for (const group of out.finalResult.runtime.byEnvironment) assert.equal(typeof group.observation.artifactDigest, "string")
})

test("CP3-P2#5e: real Chromium adapter, edited multi-environment artifact: runtime is unavailable with edited-artifact-multi-environment", async (t) => {
  if (!needBrowser(t)) return
  const fixture = CASES.P7
  const declare = declareFor("P7")
  const base = { X: fixture.input.view, M: phase2aInitEpistemicMap(fixture.input.view) }
  const certified = certifiedSource({ ...base, A: null }, declare, fixture)
  const oracle = phase2aCreateOracle({ frozen: frozenOf(fixture), browser,
    capabilityInput: (representative, target) => capabilityInput(representative, target, fixture.input.capability, fixture.input.lossBudget) })
  const edited = certified.replace(/([0-9]+)px/, (_, n) => `${Number(n) + 1}px`)
  assert.notEqual(edited, certified)
  const result = await oracle({ state: { ...base, A: { source: edited, trace: [] } } })
  assert.deepEqual([result.runtime?.status, result.runtime?.reason], ["unavailable", "edited-artifact-multi-environment"])
})

test("CP3-P2#6c: a pre-artifact Oracle result whose source differs from state.A stays unbound at the binding gate", async () => {
  const variants = {
    preflight: (result) => { result.semantic.preflight = { status: "unsatisfiable", issues: [{ code: "static-overflow-conflict" }] } },
    grounded: (result) => { result.semantic.grounded = { status: "inconclusive", reason: "measurement-missing", outcomes: [] } },
    declaration: (result) => { result.declaration = { declarationVerdict: "fail-closed", reason: "target-required-or-unsupported" } },
  }
  for (const [stage, mutate] of Object.entries(variants)) {
    const oracle = async () => {
      const result = structuredClone(resultFor(0))
      result.aggregate = "violated"
      mutate(result)
      result.lowering = { status: "pass", source: "OTHER-SRC", traceMap: [] }
      return result
    }
    const { proposer, counter } = countingProposer([])
    let attributions = 0
    const out = await run({ state: { ...gapState(0), A: { source: "A-SRC", trace: [] } }, oracle, proposer,
      attribute: (input) => { attributions += 1; return stubAttribute(input) } })
    assert.equal(out.stopReason, "non-patchable:artifact-binding-mismatch", stage)
    assert.deepEqual([counter.calls, attributions], [0, 0], stage)
    assert.deepEqual([oracleEntries(out)[0].artifact.binding, oracleEntries(out)[0].artifact.bound], ["mismatch", false], stage)
  }
})

