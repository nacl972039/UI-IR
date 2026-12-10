import test from "node:test"
import assert from "node:assert/strict"
import { phase2aComputeScope } from "../src/layout-phase2a/scope.js"
import { phase2aAttribute } from "../src/layout-phase2a/attribution.js"
import { phase2aInitEpistemicMap } from "../src/layout-phase2a/epistemic-map.js"
import { CASES, archived, conflictRecord, nestedOverlayView, overlayMap } from "./fixtures/layout-phase2a/guard-views.mjs"

// Task 4 (spec section 4): the Harness computes allowedPatchScope from patchable records; a Proposer never declares it.

test("artifact layer: the located N7b defect yields exactly its one trace range and no ir-inferred path", () => {
  const fixture = CASES.N7b
  const { result } = archived("N7b")
  const records = phase2aAttribute(result, { view: fixture.input.view, lossBudget: fixture.input.lossBudget })
  const scope = phase2aComputeScope({ records, view: fixture.input.view, map: phase2aInitEpistemicMap(fixture.input.view) })
  assert.equal(scope.artifact.length, 1)
  const [entry] = scope.artifact
  assert.equal(entry.nodeId, "root")
  assert.equal(entry.field, "gap")
  assert.equal(result.lowering.source.slice(entry.traceRange.start, entry.traceRange.end), "gap:1px")
  assert.deepEqual(scope.irInferred, [])
  assert.deepEqual(scope.recordIds, [records[0].recordId])
  assert.ok(Object.isFrozen(scope))
})

test("ir-inferred layer: only inferred paths in N1 that the family whitelist allows", () => {
  const view = CASES.P1.input.view
  const map = overlayMap(view, ["candidate-a/root/gap", "candidate-a/b/size.block.value.valueLu"])
  const record = conflictRecord("rec-gap", [{ candidateId: "candidate-a", nodeId: "root", field: "gap", families: ["F2"] }])
  const scope = phase2aComputeScope({ records: [record], view, map })
  // b is in N1 (a child of root) but F2 does not whitelist size.block; explicit paths never enter the scope.
  assert.deepEqual(scope.irInferred, ["candidate-a/root/gap"])
  assert.deepEqual(scope.artifact, [])
  const f1 = phase2aComputeScope({ records: [conflictRecord("rec-b", [{ candidateId: "candidate-a", nodeId: "b", field: "size.block", families: ["F1"] }])], view, map })
  assert.deepEqual(f1.irInferred, ["candidate-a/b/size.block.value.valueLu"])
})

test("non-patchable records contribute nothing to the scope", () => {
  const view = CASES.P1.input.view
  const map = overlayMap(view, ["candidate-a/root/gap"])
  const record = { ...conflictRecord("rec-x", [{ candidateId: "candidate-a", nodeId: "root", field: "gap", families: ["F2"] }]), patchable: false }
  assert.deepEqual(phase2aComputeScope({ records: [record], view, map }), { artifact: [], irInferred: [], nodes: [], recordIds: [] })
})

test("F4 role filter (A1): the pair may write its own anchor.insets, the Overlay parent may not", () => {
  const view = nestedOverlayView()
  const map = overlayMap(view, ["candidate-a/ov/anchor.insets.inline", "candidate-a/a/anchor.insets.inline", "candidate-a/b/anchor.insets.inline"])
  const record = conflictRecord("rec-ov", [{ candidateId: "candidate-a", nodeId: "ov", childIds: ["a", "b"], field: null, families: ["F4"] }])
  const scope = phase2aComputeScope({ records: [record], view, map })
  assert.deepEqual(scope.irInferred, ["candidate-a/a/anchor.insets.inline", "candidate-a/b/anchor.insets.inline"])
})

test("candidate-level F7 scope covers only inferred variant endpoints", () => {
  const view = CASES.P7.input.view
  const variant = view.candidates[0].responsive.variants.find((item) => Object.hasOwn(item, "maxInlineLu"))
  const path = "candidate-a/@responsive.variants[" + variant.id + "].maxInlineLu"
  const map = overlayMap(view, [path])
  const record = conflictRecord("rec-r", [{ candidateId: "candidate-a", nodeId: null, field: "@responsive.variants", families: ["F7"] }])
  assert.deepEqual(phase2aComputeScope({ records: [record], view, map }).irInferred, [path])
})
