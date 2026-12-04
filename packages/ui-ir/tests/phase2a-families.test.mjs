import test from "node:test"
import assert from "node:assert/strict"
import {
  PHASE2A_FAMILIES,
  PHASE2A_FAMILY_BY_KIND,
  PHASE2A_STRUCTURE_LOCKED,
  phase2aFamilyOf,
  phase2aIsStructureLocked,
  phase2aObligationDeps,
  phase2aResolveField,
  phase2aWhitelistAllows,
} from "../src/layout-phase2a/families.js"
import { createLayoutView, deriveLayoutObligations } from "../src/layout-internal/layout-semantics.js"
import { FAMILIES as PHASE1_KINDS } from "./fixtures/layout-2d/cases.mjs"
import { loadLayoutCases } from "./fixtures/layout-2d/index.mjs"

test("all 17 Phase 1 obligation kinds map to exactly one family", () => {
  assert.equal(PHASE1_KINDS.length, 17)
  assert.deepEqual(Object.keys(PHASE2A_FAMILY_BY_KIND).sort(), [...PHASE1_KINDS].sort())
  const seen = new Map()
  for (const family of PHASE2A_FAMILIES) {
    for (const kind of family.kinds) {
      assert.equal(seen.has(kind), false, kind + " is in more than one family")
      seen.set(kind, family.id)
      assert.equal(PHASE2A_FAMILY_BY_KIND[kind], family.id)
      assert.equal(phase2aFamilyOf(kind), family.id)
    }
  }
  assert.equal(seen.size, 17)
  assert.deepEqual(PHASE2A_FAMILIES.map(family => family.id), ["F1", "F2", "F3", "F4", "F5", "F6", "F7"])
  assert.equal(phase2aFamilyOf("not-a-kind"), null)
})

test("structure-locked fields never appear in any family whitelist", () => {
  for (const locked of ["primitive.value.kind", "children", "layerOrder", "primitive.value.layerOrder", "nodeId",
    "parentId", "candidateId", "constraints", "content", "content.value.text"]) {
    assert.equal(phase2aIsStructureLocked(locked), true, locked)
  }
  // CP1 B1: keyed selectors must not bypass the lock.
  for (const keyed of ["children[a]", "constraints[ov].value.allowed", "@constraints[ov].value", "content[x]"]) {
    assert.equal(phase2aIsStructureLocked(keyed), true, keyed)
  }
  assert.equal(phase2aIsStructureLocked("childrenX"), false)
  for (const family of PHASE2A_FAMILIES) {
    assert.ok(family.inferredWhitelist.length > 0, family.id)
    for (const entry of family.inferredWhitelist) {
      assert.equal(phase2aIsStructureLocked(entry), false, family.id + ":" + entry)
    }
    for (const locked of PHASE2A_STRUCTURE_LOCKED) {
      assert.equal(phase2aWhitelistAllows(family.id, locked), false, family.id + ":" + locked)
    }
  }
})

test("whitelists follow the locked family table", () => {
  assert.equal(phase2aWhitelistAllows("F1", "size.inline"), true)
  assert.equal(phase2aWhitelistAllows("F1", "padding.value.block"), true)
  assert.equal(phase2aWhitelistAllows("F1", "gap"), false)
  assert.equal(phase2aWhitelistAllows("F2", "gap"), true)
  assert.equal(phase2aWhitelistAllows("F2", "primitive.value.alignment"), true)
  assert.equal(phase2aWhitelistAllows("F2", "primitive.value.axis"), false)
  assert.equal(phase2aWhitelistAllows("F3", "anchor.insets.inline"), true)
  assert.equal(phase2aWhitelistAllows("F3", "anchor.targetId"), false)
  // CP1 B2 amendment: F4 admits anchor.insets.* (Overlay position) but not edge or targetId.
  assert.equal(phase2aWhitelistAllows("F4", "anchor.insets.inline"), true)
  assert.equal(phase2aWhitelistAllows("F4", "anchor.insets"), true)
  assert.equal(phase2aWhitelistAllows("F4", "anchor.edge"), false)
  assert.equal(phase2aWhitelistAllows("F4", "anchor.targetId"), false)
  assert.equal(phase2aWhitelistAllows("F4", "gap"), true)
  assert.equal(phase2aWhitelistAllows("F5", "primitive.value.columns"), true)
  assert.equal(phase2aWhitelistAllows("F6", "overflow.block"), true)
  assert.equal(phase2aWhitelistAllows("F7", "@responsive.variants[narrow].maxInlineLu"), true)
  assert.equal(phase2aWhitelistAllows("F7", "@responsive.variants[narrow].inclusiveMax"), false)
  assert.equal(phase2aWhitelistAllows("F9", "gap"), false)
})

test("CP1-R1: whitelists reject wrapper metadata and malformed selector keys", () => {
  for (const [family, path] of [
    ["F1", "size.inline.state"], ["F1", "size.inline.evidence"], ["F1", "size.inline.evidence.0"],
    ["F1", "size.block.provenance"], ["F1", "size.inline.ambiguityGroupId"], ["F2", "gap.state"],
    ["F2", "padding.evidence"], ["F4", "anchor.insets.state"], ["F6", "overflow.block.provenance.source"],
    ["F7", "@responsive.variants[narrow].state"],
  ]) {
    assert.equal(phase2aWhitelistAllows(family, path), false, family + ":" + path)
  }
  assert.equal(phase2aWhitelistAllows("F1", "size.inline.value.kind"), true, "value sub-paths stay writable")
  for (const path of ["@responsive.variants[a.b].minInlineLu", "@responsive.variants[a/b].minInlineLu",
    "@responsive.variants[a b].minInlineLu", "@responsive.variants[].minInlineLu", "@responsive.variants[a][b].minInlineLu"]) {
    assert.equal(phase2aWhitelistAllows("F7", path), false, path)
  }
  assert.equal(phase2aWhitelistAllows("F7", "@responsive.variants[narrow-1_x].minInlineLu"), true)
  assert.equal(phase2aWhitelistAllows("F7", "@responsive.variants[state].maxInlineLu"), true, "a selector key is not a metadata segment")
})

test("deps are declared per kind and resolve against a candidate", () => {
  const cases = Object.fromEntries(loadLayoutCases().map(fixture => [fixture.caseId, fixture]))
  const p4 = cases.P4.input.view.candidates[0]
  assert.deepEqual(phase2aObligationDeps({ kind: "anchor", nodeId: "a", targetId: "root" }, p4),
    ["a/anchor.edge", "a/anchor.insets.block", "a/anchor.insets.inline", "a/anchor.targetId"])
  assert.deepEqual(phase2aObligationDeps({ kind: "overlap", nodeId: "root", childIds: ["a", "b"] }, p4),
    ["a/anchor.edge", "a/anchor.insets.block", "a/anchor.insets.inline", "a/size.block", "a/size.inline",
      "b/anchor.edge", "b/anchor.insets.block", "b/anchor.insets.inline", "b/size.block", "b/size.inline"])
  const p1 = cases.P1.input.view.candidates[0]
  assert.deepEqual(phase2aObligationDeps({ kind: "gap", nodeId: "root" }, p1), ["root/gap"])
  // CP1-R2: ordering reads only the child order; alignment also reads the main axis.
  assert.deepEqual(phase2aObligationDeps({ kind: "ordered", nodeId: "root" }, p1), ["root/children"])
  assert.deepEqual(phase2aObligationDeps({ kind: "alignment", nodeId: "root", axis: "inline" }, p1),
    ["root/primitive.value.alignment", "root/primitive.value.axis"])
  assert.deepEqual(phase2aObligationDeps({ kind: "overlap", nodeId: "root", childIds: ["text", "b"] }, p1),
    ["b/size.block", "b/size.inline", "root/gap", "text/size.block", "text/size.inline"])
  const p7 = cases.P7.input.view.candidates[0]
  assert.deepEqual(phase2aObligationDeps({ kind: "responsive-selection" }, p7), [
    "@responsive.variants[narrow].maxInlineLu", "@responsive.variants[narrow].minInlineLu",
    "@responsive.variants[wide].maxInlineLu", "@responsive.variants[wide].minInlineLu",
  ])
  assert.equal(phase2aResolveField(p7, null, "@responsive.variants[wide].maxInlineLu").value, 800)
  assert.equal(phase2aResolveField(p4, "b", "anchor.insets.inline").value, 10)
  assert.equal(phase2aResolveField(p4, "b", "gap").exists, false)
  assert.throws(() => phase2aObligationDeps({ kind: "unmapped-kind", nodeId: "root" }, p1), /unmapped/)
})

test("every dep of every obligation derived from the 26 fixtures resolves or is structure-locked", () => {
  let obligationCount = 0
  const kindsSeen = new Set()
  for (const fixture of loadLayoutCases()) {
    const view = createLayoutView(fixture.input.view)
    for (const candidate of view.candidates) {
      for (const environment of [null, ...view.environments]) {
        for (const obligation of deriveLayoutObligations(view, candidate.candidateId, environment)) {
          obligationCount += 1
          kindsSeen.add(obligation.kind)
          assert.ok(phase2aFamilyOf(obligation.kind), obligation.kind)
          for (const dep of phase2aObligationDeps(obligation, candidate)) {
            const slash = dep.indexOf("/")
            const nodeId = dep.startsWith("@") ? null : dep.slice(0, slash)
            const fieldPath = dep.startsWith("@") ? dep : dep.slice(slash + 1)
            assert.ok(phase2aResolveField(candidate, nodeId, fieldPath).exists || phase2aIsStructureLocked(fieldPath),
              fixture.caseId + ":" + obligation.kind + ":" + dep)
          }
        }
      }
    }
  }
  assert.ok(obligationCount > 0)
  for (const kind of kindsSeen) assert.ok(PHASE1_KINDS.includes(kind), kind)
})
