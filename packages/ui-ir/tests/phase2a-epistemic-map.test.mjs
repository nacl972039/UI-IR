import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  phase2aApplyOverlay,
  phase2aInitEpistemicMap,
  phase2aParsePath,
  phase2aProject,
} from "../src/layout-phase2a/epistemic-map.js"
import { analyzeLayoutPreflight, createLayoutView } from "../src/layout-internal/layout-semantics.js"
import { hash } from "./fixtures/layout-2d/cases.mjs"
import { PRIMARY_CASE_IDS, loadLayoutCases } from "./fixtures/layout-2d/index.mjs"

const ARCHIVE = new URL("../../../outputs/research-ui-ir-layout-phase1/attempt-20261127-phase1-05/cases/", import.meta.url)
const byId = () => Object.fromEntries(loadLayoutCases().map(fixture => [fixture.caseId, fixture]))

test("path syntax distinguishes node and candidate-level paths", () => {
  assert.deepEqual(phase2aParsePath("candidate-a/root/gap"), { candidateId: "candidate-a", nodeId: "root", fieldPath: "gap" })
  assert.deepEqual(phase2aParsePath("candidate-a/@responsive.variants[wide].maxInlineLu"),
    { candidateId: "candidate-a", nodeId: null, fieldPath: "@responsive.variants[wide].maxInlineLu" })
  assert.equal(phase2aParsePath("no-slash"), null)
  assert.equal(phase2aParsePath("a/b/"), null)
})

test("initial map uses the strictest default", () => {
  const cases = byId()
  const p9 = phase2aInitEpistemicMap(cases.P9.input.view)
  assert.equal(p9["candidate-a/root/gap"].status, "inferred")
  assert.deepEqual(p9["candidate-a/root/gap"].provenance, { source: "phase1-state", wrapper: "gap", evidence: ["fixture:gap"] })
  assert.equal(p9["candidate-a/root/size.inline.value.valueLu"].status, "explicit")
  assert.equal(p9["candidate-a/root/primitive.value.alignment"].status, "explicit")
  assert.equal(p9["candidate-a/root/primitive.value.alignment"].provenance.source, "inherited")
  const n3 = phase2aInitEpistemicMap(cases.N3.input.view)
  assert.equal(n3["candidate-a/root/gap"].status, "unknown")
  const p4 = phase2aInitEpistemicMap(cases.P4.input.view)
  assert.deepEqual(p4["candidate-a/b/anchor.insets.inline"], { status: "explicit", provenance: { source: "default-explicit" } })
  const p7 = phase2aInitEpistemicMap(cases.P7.input.view)
  assert.equal(p7["candidate-a/@responsive.variants[wide].maxInlineLu"].status, "explicit")
  for (const path of Object.keys(p4)) {
    assert.equal(/\/(nodeId|parentId|children|constraints)(\.|$)/.test(path), false, path)
    assert.equal(/\.(state|evidence)(\.|$)/.test(path), false, path)
  }
  assert.ok(Object.isFrozen(p4))
})

test("overlay may only weaken to inferred with provenance and evidence", () => {
  const p1 = byId().P1.input.view
  const m0 = phase2aInitEpistemicMap(p1)
  const ok = phase2aApplyOverlay(m0, [{ path: "candidate-a/root/gap", status: "inferred",
    provenance: { source: "sample-overlay", evidence: ["sample:I1"] } }])
  assert.equal(ok.ok, true)
  assert.equal(ok.map["candidate-a/root/gap"].status, "inferred")
  assert.equal(m0["candidate-a/root/gap"].status, "explicit", "input map is not mutated")

  const p9m = phase2aInitEpistemicMap(byId().P9.input.view)
  const upgrade = phase2aApplyOverlay(p9m, [{ path: "candidate-a/root/gap", status: "explicit", provenance: { source: "x", evidence: ["y"] } }])
  assert.equal(upgrade.ok, false)
  assert.deepEqual(upgrade.issues.map(issue => issue.code), ["overlay-upgrade-to-explicit"])

  const cases = [
    [{ path: "candidate-a/root/gap", status: "inferred" }, "overlay-provenance-missing"],
    [{ path: "candidate-a/root/gap", status: "inferred", provenance: { source: "s" } }, "overlay-evidence-missing"],
    [{ path: "candidate-a/root/nope", status: "inferred", provenance: { source: "s", evidence: ["e"] } }, "overlay-unknown-path"],
    [{ path: "candidate-a/root/gap", status: "maybe", provenance: { source: "s", evidence: ["e"] } }, "overlay-invalid-status"],
    [{ path: "candidate-a/root/gap", status: "inferred", provenance: { source: "repair", evidence: ["e"] } }, "overlay-source-reserved"],
  ]
  for (const [entry, code] of cases) {
    const result = phase2aApplyOverlay(m0, [entry])
    assert.equal(result.ok, false, code)
    assert.deepEqual(result.issues.map(issue => issue.code), [code])
  }
  const p4m = phase2aInitEpistemicMap(byId().P4.input.view)
  const bareUnknown = phase2aApplyOverlay(p4m, [{ path: "candidate-a/b/anchor.insets.inline", status: "unknown",
    provenance: { source: "s", evidence: ["e"] } }])
  assert.deepEqual(bareUnknown.issues.map(issue => issue.code), ["overlay-bare-unknown-unprojectable"])
  const bareInferred = phase2aApplyOverlay(p4m, [{ path: "candidate-a/b/anchor.insets.inline", status: "inferred",
    provenance: { source: "s", evidence: ["e"] } }])
  assert.equal(bareInferred.ok, true)
})

test("projection takes the weakest sub-path state and keeps repair provenance out of the view", () => {
  const view = byId().P5.input.view
  const m0 = phase2aInitEpistemicMap(view)
  const mixed = phase2aApplyOverlay(m0, [{ path: "candidate-a/root/primitive.value.columns", status: "inferred",
    provenance: { source: "sample-overlay", evidence: ["sample:grid"] } }])
  assert.equal(mixed.ok, true)
  const projected = phase2aProject(view, mixed.map)
  const root = projected.candidates[0].nodes[0]
  assert.equal(root.primitive.state, "inferred")
  assert.deepEqual(root.primitive.evidence, ["sample:grid"])
  assert.equal(view.candidates[0].nodes[0].primitive.state, "explicit", "input view is not mutated")

  const withUnknown = { ...mixed.map, "candidate-a/root/primitive.value.rowSizing": { status: "unknown", provenance: { source: "t" } } }
  assert.equal(phase2aProject(view, withUnknown).candidates[0].nodes[0].primitive.state, "unknown")

  const repaired = { ...m0, "candidate-a/root/gap": { status: "inferred",
    provenance: { source: "repair", patchId: "patch-1", proposer: "scripted", recordIds: ["r1"] } } }
  const repairedView = phase2aProject(view, repaired)
  const text = JSON.stringify(repairedView)
  for (const leaked of ["patch-1", "scripted", "recordIds", "repair"]) assert.equal(text.includes(leaked), false, leaked)
  assert.equal(repairedView.candidates[0].nodes[0].gap.state, "inferred")
  assert.ok(repairedView.candidates[0].nodes[0].gap.evidence.length > 0)
  assert.equal(analyzeLayoutPreflight(createLayoutView(repairedView)).issues
    .some(issue => issue.code === "inference-evidence-missing"), false)
})

test("G3 identity gate: pi(X0, M0) is byte-identical for all 26 primary fixtures", () => {
  const fixtures = loadLayoutCases()
  assert.equal(fixtures.length, 26)
  assert.equal(PRIMARY_CASE_IDS.length, 26)
  for (const fixture of fixtures) {
    const original = JSON.stringify(fixture.input.view)
    const projected = phase2aProject(fixture.input.view, phase2aInitEpistemicMap(fixture.input.view))
    assert.equal(JSON.stringify(projected), original, fixture.caseId + ": byte identity")
    assert.equal(hash({ ...fixture.input, view: projected }), fixture.inputSha256, fixture.caseId + ": inputSha256")
  }
})

test("G3 static stage: projected preflight equals the attempt-05 archived preflight", () => {
  for (const fixture of loadLayoutCases()) {
    const archived = JSON.parse(readFileSync(new URL(fixture.caseId + ".json", ARCHIVE), "utf8")).result
    const projected = phase2aProject(fixture.input.view, phase2aInitEpistemicMap(fixture.input.view))
    const preflight = analyzeLayoutPreflight(createLayoutView(projected))
    assert.deepEqual(JSON.parse(JSON.stringify(preflight)), archived.semantic.preflight, fixture.caseId)
  }
})

const rootOf = (view, index = 0) => view.candidates[index].nodes.find(node => node.nodeId === "root")

test("CP4 P2-2: pi rejects invalid status on every map entry, including bare and unmatched paths", () => {
  const view = byId().P4.input.view
  const map = phase2aInitEpistemicMap(view)
  for (const key of ["candidate-a/b/anchor.insets.inline", "candidate-a/@responsive.variants[wide].maxInlineLu", "missing/node/gap"]) {
    assert.throws(() => phase2aProject(view, { ...map, [key]: { status: "maybe" } }), /illegal epistemic status/)
  }
})

test("CP1-R3: an illegal wrapper state or map status fails closed instead of being rewritten", () => {
  const clean = byId().P1.input.view
  const m0 = phase2aInitEpistemicMap(clean)
  const illegal = structuredClone(clean)
  rootOf(illegal).gap.state = "maybe"
  assert.throws(() => phase2aInitEpistemicMap(illegal), /illegal epistemic state/)
  assert.throws(() => phase2aProject(illegal, m0), /illegal epistemic state/)
  const missing = structuredClone(clean)
  delete rootOf(missing).gap.state
  assert.throws(() => phase2aInitEpistemicMap(missing), /illegal epistemic state/)
  assert.throws(() => phase2aProject(missing, m0), /illegal epistemic state/)
  const badEntry = { ...m0, "candidate-a/root/gap": { status: "maybe", provenance: { source: "x" } } }
  assert.throws(() => phase2aProject(clean, badEntry), /illegal epistemic status/)
})

test("CP1-R3: fallback evidence covers only inferred fields written by a sidecar overlay or repair", () => {
  // An input field that is already inferred without evidence stays invalid: pi must not hide it.
  const p9 = structuredClone(byId().P9.input.view)
  for (const candidate of p9.candidates) delete candidate.nodes.find(node => node.nodeId === "root").gap.evidence
  const p9Projected = phase2aProject(p9, phase2aInitEpistemicMap(p9))
  assert.equal(Object.hasOwn(rootOf(p9Projected).gap, "evidence"), false)
  assert.ok(analyzeLayoutPreflight(createLayoutView(p9Projected)).issues.some(issue => issue.code === "inference-evidence-missing"))

  // A map entry that claims an original source but carries no evidence gets no fallback either.
  const p1 = byId().P1.input.view
  const m0 = phase2aInitEpistemicMap(p1)
  const forged = { ...m0, "candidate-a/root/gap": { status: "inferred", provenance: { source: "inherited", wrapper: "gap" } } }
  const forgedGap = rootOf(phase2aProject(p1, forged)).gap
  assert.equal(forgedGap.state, "inferred")
  assert.equal(Object.hasOwn(forgedGap, "evidence"), false)
  assert.ok(analyzeLayoutPreflight(createLayoutView(phase2aProject(p1, forged))).issues
    .some(issue => issue.code === "inference-evidence-missing"))

  // Repair-written inferred fields get the fallback marker; overlay evidence is copied verbatim.
  const repaired = { ...m0, "candidate-a/root/gap": { status: "inferred", provenance: { source: "repair", patchId: "p" } } }
  assert.deepEqual(rootOf(phase2aProject(p1, repaired)).gap.evidence, ["phase2a:sidecar-inferred"])
  const overlay = phase2aApplyOverlay(m0, [{ path: "candidate-a/root/gap", status: "inferred",
    provenance: { source: "sample-overlay", evidence: ["sample:I1"] } }])
  assert.deepEqual(rootOf(phase2aProject(p1, overlay.map)).gap.evidence, ["sample:I1"])
})

test("overlay cannot claim a reserved original or repair source name (CP1 re-review P2)", () => {
  const p1 = byId().P1.input.view
  const m0 = phase2aInitEpistemicMap(p1)
  for (const source of ["phase1-state", "inherited", "default-explicit", "repair"]) {
    const result = phase2aApplyOverlay(m0, [{ path: "candidate-a/root/gap", status: "inferred",
      provenance: { source, evidence: ["sample:reserved"] } }])
    assert.equal(result.ok, false, source)
    assert.equal(result.issues[0].code, "overlay-source-reserved", source)
    assert.equal(result.map, m0, source)
  }
})
