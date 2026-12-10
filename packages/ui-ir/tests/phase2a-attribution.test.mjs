import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { phase2aAttribute, phase2aCanonicalDigest } from "../src/layout-phase2a/attribution.js"
import { phase2aApplyOverlay, phase2aInitEpistemicMap } from "../src/layout-phase2a/epistemic-map.js"
import { loadLayoutCases } from "./fixtures/layout-2d/index.mjs"

const ARCHIVE = new URL("../../../outputs/research-ui-ir-layout-phase1/attempt-20261127-phase1-05/cases/", import.meta.url)
const archived = (id) => JSON.parse(readFileSync(new URL(id + ".json", ARCHIVE), "utf8"))

// Spec 3.2 / 10.2, stated independently of fixture.expected.
const EXPECTED_CLASS = {
  P1: "none", P2: "none", P3a: "none", P3b: "none", P4: "none", P5: "none", P6: "none", P7: "none", P8: "none", P9: "none",
  N1: "explicit-conflict", N2: "explicit-conflict", N5a: "explicit-conflict",
  N3: "critical-unknown", N5b: "critical-unknown", N4: "critical-unknown",
  N10a: "missing-evidence", N10b: "evidence-unavailable",
  N6: "capability-gap", N7c: "capability-gap", N7a: "harness-config",
  // Task 3: the locator resolves N7b to one declaration; N8 breaks marker coverage (R5) and stays unlocatable.
  N7b: "implementation-defect", N8: "artifact-unlocatable",
  N9a: "none",
  N9b: "runtime-violated-unclassified", N9c: "runtime-violated-unclassified",
}
const EXPECTED_STAGE = {
  N1: "preflight", N2: "preflight", N3: "preflight", N5a: "preflight", N5b: "preflight",
  N4: "grounded", N10a: "grounded", N6: "declaration", N7a: "declaration", N7c: "declaration",
  N7b: "artifact", N8: "artifact",
}

function attributeArchived(fixture, options = {}) {
  const { result } = archived(fixture.caseId)
  return phase2aAttribute(result, { view: fixture.input.view, lossBudget: fixture.input.lossBudget, ...options })
}

test("read-only replay of the 26 attempt-05 primary results yields the spec repair classes", () => {
  const fixtures = loadLayoutCases()
  assert.equal(fixtures.length, 26)
  const counts = {}
  for (const fixture of fixtures) {
    const before = readFileSync(new URL(fixture.caseId + ".json", ARCHIVE), "utf8")
    const records = attributeArchived(fixture)
    assert.equal(records.length, 1, fixture.caseId)
    const [record] = records
    assert.equal(record.repairClass, EXPECTED_CLASS[fixture.caseId], fixture.caseId)
    assert.equal(record.aggregate, archived(fixture.caseId).result.aggregate, fixture.caseId + ": aggregate kept verbatim")
    assert.equal(record.stage, EXPECTED_STAGE[fixture.caseId] ?? "runtime", fixture.caseId + ": stage")
    assert.equal(record.patchable, fixture.caseId === "N7b", fixture.caseId + ": only the located artifact defect is patchable")
    assert.match(record.oracleRun.resultDigest, /^sha256:[0-9a-f]{64}$/)
    assert.match(record.oracleRun.inputDigest, /^sha256:[0-9a-f]{64}$/)
    assert.equal(readFileSync(new URL(fixture.caseId + ".json", ARCHIVE), "utf8"), before, "archive untouched")
    counts[record.repairClass] = (counts[record.repairClass] ?? 0) + 1
  }
  assert.deepEqual(counts, {
    none: 11, "explicit-conflict": 3, "critical-unknown": 3, "missing-evidence": 1, "evidence-unavailable": 1,
    "capability-gap": 2, "harness-config": 1, "implementation-defect": 1, "artifact-unlocatable": 1,
    "runtime-violated-unclassified": 2,
  })
})

test("preflight conflicts carry structured locus and explicit epistemic evidence", () => {
  const cases = Object.fromEntries(loadLayoutCases().map(fixture => [fixture.caseId, fixture]))
  const [n1] = attributeArchived(cases.N1)
  assert.deepEqual(n1.locus, [{ candidateId: "candidate-a", nodeId: "root", field: "size.inline", code: "hug-fill-cycle", families: ["F1"] }])
  assert.ok(n1.epistemic.length > 0)
  assert.ok(n1.epistemic.every(entry => entry.status === "explicit"))
  assert.ok(n1.epistemic.some(entry => entry.path === "candidate-a/root/size.inline.value.kind"))
  assert.deepEqual(n1.allowedPatchScope, [])
  assert.equal(n1.terminal.action, "human-adjudication")
  const [n5a] = attributeArchived(cases.N5a)
  assert.equal(n5a.locus[0].nodeId, null)
  assert.ok(n5a.epistemic.every(entry => entry.path.startsWith("candidate-a/@responsive.variants[")))
  const [n3] = attributeArchived(cases.N3)
  assert.deepEqual(n3.locus, [{ candidateId: "candidate-a", nodeId: "root", field: "gap", code: "critical-unknown", families: [] }])
  assert.equal(n3.terminal.action, "clarification-request")
})

test("an inferred field inside N1 turns an unsatisfiable preflight into a patchable inferred-conflict", () => {
  const n1 = loadLayoutCases().find(fixture => fixture.caseId === "N1")
  const overlay = phase2aApplyOverlay(phase2aInitEpistemicMap(n1.input.view), [{
    path: "candidate-a/root/size.inline.value.kind", status: "inferred",
    provenance: { source: "sample-overlay", evidence: ["sample:attribution-test"] },
  }])
  assert.equal(overlay.ok, true)
  const [record] = phase2aAttribute(archived("N1").result, { view: n1.input.view, map: overlay.map })
  assert.equal(record.repairClass, "inferred-conflict")
  assert.equal(record.patchable, true)
  assert.deepEqual(record.allowedPatchScope, [{ layer: "ir-inferred", path: "candidate-a/root/size.inline.value.kind" }])
  assert.equal(record.terminal, null)
})

test("runtime violations are localized per environment and stay unclassified until the integrity probe exists", () => {
  const n9b = loadLayoutCases().find(fixture => fixture.caseId === "N9b")
  const [record] = attributeArchived(n9b)
  assert.equal(record.pending, "integrity-probe")
  assert.deepEqual(record.locus.map(item => [item.environmentId, item.nodeId, item.field]).sort(), [
    ["web-320", "a", "size.inline"], ["web-320", "b", "position.inline"], ["web-320", "b", "size.inline"],
  ])
  assert.ok(record.locus.every(item => Number.isFinite(item.residual)))
  const n8 = loadLayoutCases().find(fixture => fixture.caseId === "N8")
  const [artifact] = attributeArchived(n8)
  assert.equal(artifact.pending, null)
  assert.deepEqual(artifact.locus, [])
  assert.equal(artifact.evidence.code, "missing-or-duplicate-web-marker")
  assert.equal(artifact.evidence.locatorReason, "marker-coverage-mismatch")
  assert.equal(artifact.terminal.action, "report-artifact-unlocatable")
})

// ---- Task 3: artifact locator wired into attribution (spec 3.2, 3.4, 6.1) ----

test("N7b becomes a patchable implementation-defect scoped to the located source range only", () => {
  const n7b = caseById().N7b
  const source = archived("N7b").result.lowering.source
  const [record] = attributeArchived(n7b)
  assert.equal(record.repairClass, "implementation-defect")
  assert.equal(record.stage, "artifact")
  assert.equal(record.patchable, true)
  assert.equal(record.pending, null)
  assert.equal(record.terminal, null)
  assert.equal(record.locus.length, 1)
  const [locus] = record.locus
  assert.deepEqual([locus.nodeId, locus.field, locus.property], ["root", "gap", "gap"])
  assert.equal(source.slice(locus.traceRange.start, locus.traceRange.end), "gap:1px")
  assert.deepEqual(record.allowedPatchScope, [{ layer: "artifact", nodeId: "root", field: "gap", traceRange: locus.traceRange }])
  assert.equal(record.evidence.code, "css-parameter-mismatch")
  assert.equal(record.evidence.harnessDerivedViolationCount, 1)
  assert.equal(JSON.stringify(record).includes("gap:8px"), false, "the reference value never appears")
})

test("an empty locator difference never overrides an Oracle artifact violation", () => {
  const p1 = caseById().P1
  const result = structuredClone(archived("P1").result)
  result.aggregate = "violated"
  result.artifact = { status: "violated", issues: ["css-parameter-mismatch"] }
  result.runtime = { status: "unavailable", reason: "artifact-audit-failed" }
  const [record] = phase2aAttribute(result, { view: p1.input.view, lossBudget: p1.input.lossBudget })
  assert.equal(record.stage, "artifact")
  assert.equal(record.aggregate, "violated")
  assert.equal(record.repairClass, "artifact-unlocatable")
  assert.equal(record.patchable, false)
  assert.equal(record.evidence.locatorReason, "empty-difference")
  assert.equal(record.evidence.harnessDerivedViolationCount, 0)
})

test("artifact attribution without the loss budget or lowering source stays unlocatable instead of guessing", () => {
  const n7b = caseById().N7b
  const { result } = archived("N7b")
  const [noBudget] = phase2aAttribute(result, { view: n7b.input.view })
  assert.equal(noBudget.repairClass, "artifact-unlocatable")
  assert.equal(noBudget.evidence.locatorReason, "loss-budget-missing")
  const [noSource] = phase2aAttribute({ ...result, lowering: null }, { view: n7b.input.view, lossBudget: n7b.input.lossBudget })
  assert.equal(noSource.repairClass, "artifact-unlocatable")
  assert.equal(noSource.evidence.locatorReason, "lowering-source-missing")
})

test("attribution never reads expected: poisoned expectations change nothing", () => {
  for (const fixture of loadLayoutCases()) {
    const { result } = archived(fixture.caseId)
    const clean = phase2aAttribute(result, { view: fixture.input.view })
    const poisonedFixture = { ...fixture, expected: { aggregate: "pass", stage: "runtime", repairClass: "inferred-conflict" } }
    const poisonedResult = { ...result, expected: { aggregate: "pass" }, expectedAggregate: "pass" }
    const poisoned = phase2aAttribute(poisonedResult, { view: poisonedFixture.input.view, expected: poisonedFixture.expected })
    assert.deepEqual(poisoned.map(({ oracleRun, recordId, ...rest }) => rest),
      clean.map(({ oracleRun, recordId, ...rest }) => rest), fixture.caseId)
  }
  const source = readFileSync(new URL("../src/layout-phase2a/attribution.js", import.meta.url), "utf8")
  assert.equal(/expected/i.test(source), false, "attribution source mentions no expected field")
})

test("canonical digest is key-order and line-ending insensitive", () => {
  assert.equal(phase2aCanonicalDigest({ b: "x\r\ny", a: 1 }), phase2aCanonicalDigest({ a: 1, b: "x\ny" }))
  assert.notEqual(phase2aCanonicalDigest({ a: 1 }), phase2aCanonicalDigest({ a: 2 }))
})

// ---- Item 4 (CP1 re-review): frozen detail contract, grounded loci, N4 locus shape ----

const caseById = () => Object.fromEntries(loadLayoutCases().map((fixture) => [fixture.caseId, fixture]))

function groundedUnsatisfiable(environmentId = "web-320") {
  return {
    aggregate: "fail",
    semantic: {
      preflight: { status: "static-pass", issues: [] },
      grounded: { status: "unsatisfiable", outcomes: [{ candidateId: "candidate-a", environments: [
        { status: "infeasible", reason: "explicit-no-overflow-constraint", candidateId: "candidate-a", environmentId },
      ] }] },
    },
  }
}

function p1WithNoOverflow(extraCoveredNode = false) {
  const view = structuredClone(caseById().P1.input.view)
  const candidate = view.candidates[0]
  candidate.constraints = [{ kind: "no-overflow", nodeId: "root" }]
  if (extraCoveredNode) {
    const b = candidate.nodes.find((node) => node.nodeId === "b")
    b.primitive = { state: "explicit", value: { kind: "Linear", axis: "inline", alignment: "start" } }
    b.children = ["text"]
    candidate.constraints.push({ kind: "no-overflow", nodeId: "b" })
  }
  return view
}

function preflightFail(issue) {
  return { aggregate: "fail", semantic: { preflight: { status: "unsatisfiable", issues: [issue] } } }
}

test("N4 grounded-underdetermined locus names the feasible candidates and the declared values they differ on", () => {
  const [record] = attributeArchived(caseById().N4)
  assert.equal(record.repairClass, "critical-unknown")
  assert.equal(record.locus.length, 1)
  const [locus] = record.locus
  assert.equal(locus.code, "grounded-underdetermined")
  assert.equal(locus.candidateId, null)
  assert.equal(locus.nodeId, null)
  assert.equal(locus.field, null)
  assert.deepEqual(locus.feasibleCandidateIds, ["candidate-a", "candidate-b"])
  assert.ok(locus.differingPaths.includes("root/gap.value"), JSON.stringify(locus.differingPaths))
  assert.ok(locus.differingPaths.every((path) => !/\.(state|evidence|provenance|ambiguityGroupId)(\.|$)/.test(path)),
    "metadata never counts as a differing declared value")
  assert.equal(record.terminal.action, "clarification-request")
})

test("grounded unsatisfiable with one covered node and an inferred gap becomes a patchable inferred-conflict", () => {
  const view = p1WithNoOverflow()
  const overlay = phase2aApplyOverlay(phase2aInitEpistemicMap(view), [{
    path: "candidate-a/root/gap", status: "inferred",
    provenance: { source: "sample-overlay", evidence: ["sample:grounded-unsat-test"] },
  }])
  assert.equal(overlay.ok, true)
  const [record] = phase2aAttribute(groundedUnsatisfiable(), { view, map: overlay.map })
  assert.equal(record.stage, "grounded")
  assert.deepEqual(record.locus, [{ environmentId: "web-320", candidateId: "candidate-a",
    code: "explicit-no-overflow-constraint", nodeId: "root", field: null, families: ["F1", "F2", "F6"] }])
  assert.equal(record.repairClass, "inferred-conflict")
  assert.equal(record.patchable, true)
  assert.ok(record.allowedPatchScope.some((item) => item.layer === "ir-inferred" && item.path === "candidate-a/root/gap"),
    JSON.stringify(record.allowedPatchScope))
  assert.equal(record.terminal, null)
})

test("grounded unsatisfiable with only explicit declarations stays explicit-conflict", () => {
  const view = p1WithNoOverflow()
  const [record] = phase2aAttribute(groundedUnsatisfiable(), { view })
  assert.equal(record.repairClass, "explicit-conflict")
  assert.equal(record.patchable, false)
  assert.deepEqual(record.allowedPatchScope, [])
  assert.ok(record.epistemic.length > 0)
  assert.ok(record.epistemic.every((entry) => entry.status === "explicit"))
  assert.equal(record.terminal.action, "human-adjudication")
})

test("grounded unsatisfiable with two covered nodes is ambiguous and stays unlocatable", () => {
  const view = p1WithNoOverflow(true)
  const overlay = phase2aApplyOverlay(phase2aInitEpistemicMap(view), [{
    path: "candidate-a/root/gap", status: "inferred",
    provenance: { source: "sample-overlay", evidence: ["sample:grounded-unsat-test"] },
  }])
  assert.equal(overlay.ok, true)
  const [record] = phase2aAttribute(groundedUnsatisfiable(), { view, map: overlay.map })
  assert.equal(record.repairClass, "unlocatable")
  assert.equal(record.patchable, false)
  assert.equal(record.locus[0].nodeId, null)
  assert.equal(record.locus[0].field, null)
  assert.deepEqual(record.locus[0].families, [])
})

test("static-overflow-conflict yields a node-level locus whatever its detail says", () => {
  const view = caseById().P1.input.view
  for (const detail of ["inline", "block", "root overflows by 12", undefined]) {
    const [record] = phase2aAttribute(preflightFail({ code: "static-overflow-conflict", candidateId: "candidate-a",
      nodeId: "root", detail }), { view })
    assert.deepEqual(record.locus, [{ candidateId: "candidate-a", nodeId: "root", field: null,
      code: "static-overflow-conflict", families: ["F1", "F2", "F6"] }], String(detail))
    assert.equal(record.repairClass, "explicit-conflict")
  }
})

test("a non-axis detail on an axis-prefixed conflict code never becomes a field", () => {
  const view = caseById().P1.input.view
  for (const detail of ["diagonal", "inline block", "Inline", "size.inline", ""]) {
    const [record] = phase2aAttribute(preflightFail({ code: "hug-fill-cycle", candidateId: "candidate-a",
      nodeId: "root", detail }), { view })
    assert.equal(record.locus[0].field, null, JSON.stringify(detail))
    assert.equal(record.locus[0].nodeId, "root")
  }
  const [axis] = phase2aAttribute(preflightFail({ code: "hug-fill-cycle", candidateId: "candidate-a",
    nodeId: "root", detail: "block" }), { view })
  assert.equal(axis.locus[0].field, "size.block")
})

test("attribution source does not parse free-form detail text", () => {
  const source = readFileSync(new URL("../src/layout-phase2a/attribution.js", import.meta.url), "utf8")
  assert.equal(source.includes('split(" ")'), false)
  assert.equal(source.includes("/^[a-z]+$/"), false)
})

// ---- CP1 re-review P2 follow-ups (Harvey 2026-11-27 13:09) ----

function groundedReason(reason) {
  const result = groundedUnsatisfiable()
  result.semantic.grounded.outcomes[0].environments[0].reason = reason
  return result
}

// A missing axis mirrors frozen Phase 1 semantics (layout-semantics.js: constraint.axis ?? "inline"), so it is
// the Oracle's own default, not a guess. Any other non-axis value never becomes a field.
test("size-equality-constraint never guesses an axis", () => {
  for (const [axis, field] of [[undefined, "size.inline"], ["diagonal", null], ["Inline", null], ["inline", "size.inline"], ["block", "size.block"]]) {
    const view = structuredClone(caseById().P1.input.view)
    view.candidates[0].constraints = [{ kind: "size-equals", nodeId: "b", ...(axis === undefined ? {} : { axis }) }]
    const [record] = phase2aAttribute(groundedReason("size-equality-constraint"), { view })
    assert.equal(record.locus[0].nodeId, "b", String(axis))
    assert.equal(record.locus[0].field, field, String(axis))
    assert.deepEqual(record.locus[0].families, ["F1"], String(axis))
  }
})

test("uniform-grid grounded reasons locate exactly one UniformGrid node, otherwise unlocatable", () => {
  const grid = (view, nodeId) => {
    const node = view.candidates[0].nodes.find((item) => item.nodeId === nodeId)
    node.primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "equal" } }
  }
  for (const [reason, field] of [["uniform-grid-negative-column-track", "primitive.value.columns"],
    ["uniform-grid-equal-rows-unbounded", "primitive.value.rowSizing"],
    ["uniform-grid-equal-rows-negative-track", "primitive.value.rowSizing"]]) {
    const one = structuredClone(caseById().P1.input.view)
    grid(one, "root")
    const [located] = phase2aAttribute(groundedReason(reason), { view: one })
    assert.equal(located.locus[0].nodeId, "root", reason)
    assert.equal(located.locus[0].field, field, reason)
    assert.deepEqual(located.locus[0].families, ["F5"], reason)
    assert.equal(located.repairClass, "explicit-conflict", reason)
    const two = structuredClone(one)
    grid(two, "b")
    const [ambiguous] = phase2aAttribute(groundedReason(reason), { view: two })
    assert.equal(ambiguous.repairClass, "unlocatable", reason)
  }
})

test("a hand-built map with an illegal status is rejected before attribution", () => {
  const view = p1WithNoOverflow()
  const map = { ...phase2aInitEpistemicMap(view) }
  map["candidate-a/root/gap"] = { status: "guessed", provenance: { source: "sample-overlay", evidence: ["x"] } }
  assert.throws(() => phase2aAttribute(groundedUnsatisfiable(), { view, map }), /illegal epistemic status in map/)
  const bare = { ...phase2aInitEpistemicMap(view), "candidate-a/@responsive.variants[x].maxInlineLu": { status: null } }
  assert.throws(() => phase2aAttribute(groundedUnsatisfiable(), { view, map: bare }), /illegal epistemic status in map/)
})
