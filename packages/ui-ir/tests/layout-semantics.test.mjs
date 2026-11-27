import test from "node:test"
import assert from "node:assert/strict"
import {
  analyzeLayoutPreflight,
  createLayoutView,
  deriveLayoutObligations,
  evaluateLayoutCandidate,
  resolveLayoutCandidates,
} from "../src/layout-internal/layout-semantics.js"

function candidate(candidateId, overrides = {}) {
  return {
    candidateId,
    nodes: [
      {
        nodeId: "root",
        primitive: { state: "explicit", value: { kind: "Linear", axis: "inline" } },
        children: ["child"],
        size: {
          inline: { state: "explicit", value: { kind: "fixed", valueLu: 320 } },
          block: { state: "explicit", value: { kind: "hug" } },
        },
        gap: { state: "explicit", value: 8 },
        padding: { state: "explicit", value: { inline: 0, block: 0 } },
        overflow: {
          inline: { state: "explicit", value: "clip" },
          block: { state: "explicit", value: "visible" },
        },
      },
      {
        nodeId: "child",
        parentId: "root",
        primitive: { state: "explicit", value: { kind: "Leaf" } },
        size: {
          inline: { state: "explicit", value: { kind: "fixed", valueLu: 40 } },
          block: { state: "explicit", value: { kind: "hug" } },
        },
      },
    ],
    constraints: [],
    ...overrides,
  }
}

function layoutView(candidates, environments = [{ id: "web-320", viewportLu: { inline: 320, block: 640 } }]) {
  return createLayoutView({
    environments,
    candidates,
  })
}

test("creates a private view with flat complete candidates", () => {
  const view = layoutView([candidate("candidate-a"), candidate("candidate-b")])

  assert.equal(view.kind, "ui-ir-layout-view.internal.v1")
  assert.deepEqual(view.candidates.map((item) => item.candidateId), ["candidate-a", "candidate-b"])
  assert.equal(Object.isFrozen(view), true)
  assert.equal(Object.isFrozen(view.candidates[0]), true)
})

test("rejects nested inferred candidates in the private view", () => {
  const input = candidate("candidate-a")
  input.nodes[0].gap = {
    state: "inferred",
    valueLu: 8,
    evidence: ["screenshot:gap"],
    candidates: [{ valueLu: 8 }, { valueLu: 12 }],
  }

  assert.throws(() => layoutView([input]), /nested candidates/)
})

test("static preflight preserves multiple survivors without choosing a representative", () => {
  const view = layoutView([candidate("candidate-a"), candidate("candidate-b")])
  const result = analyzeLayoutPreflight(view)

  assert.equal(result.status, "static-pass")
  assert.deepEqual(result.survivingCandidateIds, ["candidate-a", "candidate-b"])
  assert.equal(result.representativeCandidateId, null)
})

test("static preflight rejects a critical unknown without inventing a value", () => {
  const input = candidate("candidate-a")
  input.nodes[0].gap = {
    state: "unknown",
    reason: "gap-not-specified",
  }
  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "underdetermined")
  assert.ok(result.issues.some((issue) => issue.code === "critical-unknown"))
})

test("static preflight detects a non-scroll hug parent and fill child cycle", () => {
  const input = candidate("candidate-a")
  input.nodes[0].size.inline = { state: "explicit", value: { kind: "hug" } }
  input.nodes[1].size.inline = { state: "explicit", value: { kind: "fill" } }

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "unsatisfiable", JSON.stringify(result))
  assert.ok(result.issues.some((issue) => issue.code === "hug-fill-cycle"))
})

test("static preflight detects scroll-axis unbounded fill before measurement", () => {
  const input = candidate("candidate-a")
  input.nodes[0].overflow.block = { state: "explicit", value: "scroll" }
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 320 } }
  input.nodes[1].size.block = { state: "explicit", value: { kind: "fill" } }

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "unsatisfiable", JSON.stringify(result))
  assert.ok(result.issues.some((issue) => issue.code === "scroll-axis-unbounded-fill"))
})

test("static Responsive interval overlap is unsatisfiable", () => {
  const input = candidate("candidate-a", {
    responsive: {
      variants: [
        { id: "compact", minInlineLu: 0, maxInlineLu: 500 },
        { id: "wide", minInlineLu: 400, maxInlineLu: 900 },
      ],
    },
  })
  const envs = [
    { id: "web-450", viewportLu: { inline: 450, block: 800 } },
  ]

  const result = analyzeLayoutPreflight(layoutView([input], envs))

  assert.equal(result.status, "unsatisfiable")
  assert.ok(result.issues.some((issue) => issue.code === "responsive-overlap"))
})

test("static Responsive coverage gap is underdetermined", () => {
  const input = candidate("candidate-a", {
    responsive: {
      variants: [
        { id: "compact", minInlineLu: 0, maxInlineLu: 400 },
        { id: "wide", minInlineLu: 600, maxInlineLu: 900 },
      ],
    },
  })
  const envs = [
    { id: "web-500", viewportLu: { inline: 500, block: 800 } },
  ]

  const result = analyzeLayoutPreflight(layoutView([input], envs))

  assert.equal(result.status, "underdetermined")
  assert.ok(result.issues.some((issue) => issue.code === "responsive-gap"))
})

test("grounded resolution returns inconclusive instead of pruning on missing measurement", () => {
  const view = layoutView([candidate("candidate-a"), candidate("candidate-b")])
  const result = resolveLayoutCandidates(view, [])

  assert.equal(result.status, "inconclusive")
  assert.deepEqual(result.prunedCandidateIds, [])
})

test("allocates Linear fraction by remaining-space weight", () => {
  const input = candidate("candidate-a")
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 40 } }
  input.nodes[0].children = ["fixed", "weighted"]
  input.nodes.push(
    {
      nodeId: "fixed",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fixed", valueLu: 100 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
      },
    },
    {
      nodeId: "weighted",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fraction", weight: 2 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
      },
    },
  )
  const result = evaluateLayoutCandidate(
    input,
    { id: "web-320", viewportLu: { inline: 320, block: 640 } },
    { environment: { id: "web-320" }, samples: [] },
  )

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.equal(result.signature.allocations.fixed.inline, 100)
  assert.equal(result.signature.allocations.weighted.inline, 212)
})

test("sets unallocated fraction contribution to zero when remaining space is nonpositive", () => {
  const input = candidate("candidate-a")
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 40 } }
  input.nodes[0].children = ["fixed", "weighted"]
  input.nodes[0].gap.value = 0
  input.nodes.push(
    {
      nodeId: "fixed",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fixed", valueLu: 320 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
      },
    },
    {
      nodeId: "weighted",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fraction", weight: 1 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
      },
    },
  )
  const result = evaluateLayoutCandidate(
    input,
    { id: "web-320", viewportLu: { inline: 320, block: 640 } },
    { environment: { id: "web-320" }, samples: [] },
  )

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.equal(result.signature.allocations.weighted.inline, 0)
})

test("reallocates remaining fraction space after a min clamp", () => {
  const input = candidate("candidate-a")
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 40 } }
  input.nodes[0].children = ["fixed", "clamped", "remainder"]
  input.nodes[0].gap.value = 0
  input.nodes.push(
    {
      nodeId: "fixed",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fixed", valueLu: 170 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
      },
    },
    {
      nodeId: "clamped",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fraction", weight: 1, minLu: 120 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
      },
    },
    {
      nodeId: "remainder",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fraction", weight: 1 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
      },
    },
  )
  const result = evaluateLayoutCandidate(
    input,
    { id: "web-320", viewportLu: { inline: 320, block: 640 } },
    { environment: { id: "web-320" }, samples: [] },
  )

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.equal(result.signature.allocations.clamped.inline, 120)
  assert.equal(result.signature.allocations.remainder.inline, 30)
})

test("water-fill clamp results do not depend on sibling order", () => {
  const create = (candidateId, order) => {
    const input = candidate(candidateId)
    input.nodes[0].children = order
    input.nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 320 } }
    input.nodes[0].gap.value = 0
    input.nodes[1].nodeId = "fixed"
    input.nodes[1].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 170 } }
    input.nodes[1].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 20 } }
    input.nodes.push(
      {
        nodeId: "min-clamped",
        parentId: "root",
        primitive: { state: "explicit", value: { kind: "Leaf" } },
        size: {
          inline: { state: "explicit", value: { kind: "fraction", weight: 1, minLu: 100 } },
          block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
        },
      },
      {
        nodeId: "max-clamped",
        parentId: "root",
        primitive: { state: "explicit", value: { kind: "Leaf" } },
        size: {
          inline: { state: "explicit", value: { kind: "fraction", weight: 1, maxLu: 60 } },
          block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
        },
      },
    )
    return input
  }
  const evaluate = (input) => evaluateLayoutCandidate(
    input,
    { id: "web-320", viewportLu: { inline: 320, block: 640 } },
    { environment: { id: "web-320" }, samples: [] },
  )
  const first = evaluate(create("forward", ["fixed", "min-clamped", "max-clamped"]))
  const reversed = evaluate(create("reversed", ["fixed", "max-clamped", "min-clamped"]))

  assert.equal(first.status, "feasible", JSON.stringify(first))
  assert.equal(reversed.status, "feasible", JSON.stringify(reversed))
  assert.equal(first.signature.allocations["min-clamped"].inline, 100)
  assert.equal(first.signature.allocations["max-clamped"].inline, 50)
  assert.deepEqual(first.signature.allocations["min-clamped"], reversed.signature.allocations["min-clamped"])
  assert.deepEqual(first.signature.allocations["max-clamped"], reversed.signature.allocations["max-clamped"])
})

test("grounded resolution rejects all candidates only when every required environment is infeasible", () => {
  const view = layoutView([
    candidate("candidate-a"),
    candidate("candidate-b"),
  ])
  const packs = [{
    environment: { id: "web-320" },
    source: { kind: "fixture" },
    samples: [],
  }]
  const result = resolveLayoutCandidates(view, packs, {
    evaluateCandidate(candidateInput, environment) {
      return { status: "infeasible", candidateId: candidateInput.candidateId, environmentId: environment.id }
    },
  })

  assert.equal(result.status, "unsatisfiable", JSON.stringify(result))
  assert.deepEqual(result.prunedCandidateIds, ["candidate-a", "candidate-b"])
})

test("grounded resolution blocks non-equivalent feasible inferred candidates", () => {
  const view = layoutView([
    candidate("candidate-a"),
    candidate("candidate-b"),
  ])
  const packs = [{
    environment: { id: "web-320" },
    source: { kind: "fixture" },
    samples: [],
  }]
  const result = resolveLayoutCandidates(view, packs, {
    evaluateCandidate(candidateInput, environment) {
      return {
        status: "feasible",
        candidateId: candidateInput.candidateId,
        environmentId: environment.id,
        signature: { gapLu: candidateInput.candidateId === "candidate-a" ? 8 : 12 },
      }
    },
  })

  assert.equal(result.status, "underdetermined")
  assert.deepEqual(result.feasibleCandidateIds, ["candidate-a", "candidate-b"])
  assert.equal(result.representativeCandidateId, null)
})

test("grounded resolution deterministically selects an E-equivalent representative and retains ambiguity", () => {
  const view = layoutView([
    candidate("candidate-b"),
    candidate("candidate-a"),
  ])
  const packs = [{
    environment: { id: "web-320" },
    source: { kind: "fixture" },
    samples: [],
  }]
  const result = resolveLayoutCandidates(view, packs, {
    evaluateCandidate(candidateInput, environment) {
      return {
        status: "feasible",
        candidateId: candidateInput.candidateId,
        environmentId: environment.id,
        signature: { measuredChildBlockLu: 48 },
      }
    },
  })

  assert.equal(result.status, "resolved")
  assert.equal(result.representativeCandidateId, "candidate-a")
  assert.deepEqual(result.residualAmbiguity.candidateIds, ["candidate-a", "candidate-b"])
  assert.deepEqual(result.residualAmbiguity.environmentIds, ["web-320"])
})

test("derives default overlap obligations by primitive", () => {
  const input = candidate("candidate-a")
  input.nodes[0].children.push("child-2")
  input.nodes.push({
    nodeId: "child-2",
    parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
    size: {
      inline: { state: "explicit", value: { kind: "fixed", valueLu: 24 } },
      block: { state: "explicit", value: { kind: "hug" } },
    },
  })
  const view = layoutView([input])
  const obligations = deriveLayoutObligations(view, "candidate-a")
  const overlap = obligations.filter((item) => item.kind === "overlap")

  assert.equal(overlap.length, 1)
  assert.equal(overlap[0].policy, "forbidden")
  assert.equal(overlap[0].sourcePrimitive, "Linear")
})

test("derives allowed overlap for ordered Overlay layers", () => {
  const input = candidate("candidate-a")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "Overlay", layerOrder: ["child", "badge"] } }
  input.nodes[0].children = ["child", "badge"]
  input.nodes.push({
    nodeId: "badge",
    parentId: "root",
    primitive: { state: "explicit", value: { kind: "Leaf" } },
    layerOrder: 1,
    size: {
      inline: { state: "explicit", value: { kind: "fixed", valueLu: 12 } },
      block: { state: "explicit", value: { kind: "fixed", valueLu: 12 } },
    },
  })
  const obligations = deriveLayoutObligations(layoutView([input]), "candidate-a")
  const overlap = obligations.find((item) => item.kind === "overlap")

  assert.equal(overlap.policy, "allowed")
  assert.deepEqual(overlap.layerOrder, ["child", "badge"])
})

test("returns underdetermined when some candidates are impossible and others remain epistemically unknown", () => {
  const impossible = candidate("candidate-impossible")
  impossible.nodes[0].size.inline = { state: "explicit", value: { kind: "hug" } }
  impossible.nodes[1].size.inline = { state: "explicit", value: { kind: "fill" } }
  const unknown = candidate("candidate-unknown")
  unknown.nodes[0].gap = { state: "unknown", reason: "gap-not-known" }

  const result = analyzeLayoutPreflight(layoutView([impossible, unknown]))

  assert.equal(result.status, "underdetermined")
  assert.deepEqual(result.survivingCandidateIds, [])
  assert.deepEqual(result.prunedCandidates.map((entry) => entry.candidateId), ["candidate-impossible"])
  assert.equal(result.candidateResults.find((entry) => entry.candidateId === "candidate-unknown").status, "underdetermined")
})

test("keeps explicit minLu when fraction remainder is nonpositive", () => {
  const input = candidate("candidate-a")
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 40 } }
  input.nodes[0].children = ["fixed", "weighted"]
  input.nodes[0].gap.value = 0
  input.nodes.push(
    {
      nodeId: "fixed",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fixed", valueLu: 320 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
      },
    },
    {
      nodeId: "weighted",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fraction", weight: 1, minLu: 24 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } },
      },
    },
  )

  const result = evaluateLayoutCandidate(input, { id: "web-320", viewportLu: { inline: 320, block: 640 } }, { environment: { id: "web-320" }, samples: [] })

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.equal(result.signature.allocations.weighted.inline, 24)
})

test("no-overflow constraint is not disabled by visible overflow policy", () => {
  const input = candidate("candidate-a")
  input.nodes[0].constraints = [{ kind: "no-overflow" }]
  input.nodes[0].overflow.inline = { state: "explicit", value: "visible" }
  input.nodes[1].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 400 } }

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "unsatisfiable")
  assert.ok(result.issues.some((issue) => issue.code === "static-overflow-conflict"))
})

test("static overflow check sums every fixed/min item, gap, and padding", () => {
  const input = candidate("candidate-a")
  input.nodes[0].constraints = [{ kind: "no-overflow" }]
  input.nodes[0].gap = { state: "explicit", value: 8 }
  input.nodes[0].padding = { state: "explicit", value: { inline: 32, block: 0 } }
  input.nodes[0].children = ["fixed-a", "minimum", "fixed-b"]
  input.nodes[1].nodeId = "fixed-a"
  input.nodes[1].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 100 } }
  input.nodes.push(
    {
      nodeId: "minimum",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fill", minLu: 80 } },
        block: { state: "explicit", value: { kind: "hug" } },
      },
    },
    {
      nodeId: "fixed-b",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fixed", valueLu: 100 } },
        block: { state: "explicit", value: { kind: "hug" } },
      },
    },
  )

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "unsatisfiable")
  assert.ok(result.issues.some((issue) => issue.code === "static-overflow-conflict"))
})

test("Linear cross-axis overflow compares the largest child minimum, not their sum", () => {
  const input = candidate("candidate-cross-overflow")
  input.nodes[0].constraints = [{ kind: "no-overflow" }]
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 50 } }
  input.nodes[0].children = ["child-a", "child-b"]
  input.nodes[1].nodeId = "child-a"
  input.nodes[1].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 40 } }
  input.nodes[1].size.block = { state: "explicit", value: { kind: "fill", minLu: 30 } }
  input.nodes.push({
    nodeId: "child-b",
    parentId: "root",
    primitive: { state: "explicit", value: { kind: "Leaf" } },
    size: {
      inline: { state: "explicit", value: { kind: "fixed", valueLu: 40 } },
      block: { state: "explicit", value: { kind: "fill", minLu: 30 } },
    },
  })

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "static-pass", JSON.stringify(result))
  assert.equal(result.issues.some((issue) => issue.code === "static-overflow-conflict"), false)
})

test("UniformGrid does not apply Linear aggregate child overflow to tracks", () => {
  const input = candidate("candidate-grid-static")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "hug-rows" } }
  input.nodes[0].constraints = [{ kind: "no-overflow" }]
  input.nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 100 } }
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 100 } }
  input.nodes[0].gap = { state: "explicit", value: 0 }
  input.nodes[0].children = ["cell-a", "cell-b", "cell-c", "cell-d"]
  input.nodes[1].nodeId = "cell-a"
  input.nodes[1].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 30 } }
  input.nodes[1].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 10 } }
  for (const nodeId of ["cell-b", "cell-c", "cell-d"]) {
    input.nodes.push({
      nodeId,
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fixed", valueLu: 30 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 10 } },
      },
    })
  }

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "static-pass", JSON.stringify(result))
})

test("all structurally invalid candidates aggregate as invalid", () => {
  const input = candidate("candidate-invalid")
  input.nodes[0].children = ["missing-child"]

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "invalid")
  assert.ok(result.issues.some((issue) => issue.code === "dangling-child"))
})

test("Linear cross-axis overflow compares the largest child minimum, not their sum", () => {
  const input = candidate("candidate-cross-overflow")
  input.nodes[0].constraints = [{ kind: "no-overflow" }]
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 50 } }
  input.nodes[0].children = ["child-a", "child-b"]
  input.nodes[1].nodeId = "child-a"
  input.nodes[1].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 40 } }
  input.nodes[1].size.block = { state: "explicit", value: { kind: "fill", minLu: 30 } }
  input.nodes.push({
    nodeId: "child-b",
    parentId: "root",
    primitive: { state: "explicit", value: { kind: "Leaf" } },
    size: {
      inline: { state: "explicit", value: { kind: "fixed", valueLu: 40 } },
      block: { state: "explicit", value: { kind: "fill", minLu: 30 } },
    },
  })

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "static-pass", JSON.stringify(result))
  assert.equal(result.issues.some((issue) => issue.code === "static-overflow-conflict"), false)
})

test("UniformGrid does not apply Linear aggregate child overflow to tracks", () => {
  const input = candidate("candidate-grid-static")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "hug-rows" } }
  input.nodes[0].constraints = [{ kind: "no-overflow" }]
  input.nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 100 } }
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 100 } }
  input.nodes[0].gap = { state: "explicit", value: 0 }
  input.nodes[0].children = ["cell-a", "cell-b", "cell-c", "cell-d"]
  input.nodes[1].nodeId = "cell-a"
  input.nodes[1].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 30 } }
  input.nodes[1].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 10 } }
  for (const nodeId of ["cell-b", "cell-c", "cell-d"]) {
    input.nodes.push({
      nodeId,
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fixed", valueLu: 30 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 10 } },
      },
    })
  }

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "static-pass", JSON.stringify(result))
})

test("all structurally invalid candidates aggregate as invalid", () => {
  const input = candidate("candidate-invalid")
  input.nodes[0].children = ["missing-child"]
  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "invalid")
  assert.ok(result.issues.some((issue) => issue.code === "dangling-child"))
})

test("rejects fraction children on a scroll axis statically", () => {
  const input = candidate("candidate-a")
  input.nodes[0].overflow.block = { state: "explicit", value: "scroll" }
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 320 } }
  input.nodes[1].size.block = { state: "explicit", value: { kind: "fraction", weight: 1 } }

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "unsatisfiable")
  assert.ok(result.issues.some((issue) => issue.code === "scroll-axis-unbounded-fraction"))
})

test("Responsive inclusiveMax covers a declared closed endpoint", () => {
  const input = candidate("candidate-a", {
    responsive: {
      variants: [
        { id: "compact", minInlineLu: 0, maxInlineLu: 320, inclusiveMax: true },
      ],
    },
  })
  const result = analyzeLayoutPreflight(layoutView([input], [
    { id: "web-320", viewportLu: { inline: 320, block: 640 } },
  ]))

  assert.equal(result.status, "static-pass")
})

test("Responsive records the selected variant without implying layout overrides", () => {
  const input = candidate("candidate-responsive-selection", {
    responsive: {
      variants: [
        { id: "compact", minInlineLu: 0, maxInlineLu: 400 },
        { id: "wide", minInlineLu: 400, maxInlineLu: 1200, inclusiveMax: true },
      ],
    },
  })
  const obligations = deriveLayoutObligations(
    { environments: [], candidates: [input] },
    input.candidateId,
    { id: "web-768", viewportLu: { inline: 768, block: 800 } },
  )

  assert.equal(obligations.find((item) => item.kind === "responsive-selection").variantId, "wide")
  assert.equal(input.responsive.variants[1].layout, undefined)
})

test("missing gap and padding remain unknown instead of defaulting to zero", () => {
  const input = candidate("candidate-a")
  delete input.nodes[0].gap
  delete input.nodes[0].padding

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "underdetermined")
  assert.ok(result.issues.some((issue) => issue.code === "critical-unknown" && issue.detail.endsWith(".gap")))
  assert.ok(result.issues.some((issue) => issue.code === "critical-unknown" && issue.detail.endsWith(".padding")))
})

test("nested Linear allocation uses the parent-assigned extent, not the viewport", () => {
  const input = candidate("candidate-a")
  input.nodes[0].children = ["panel"]
  input.nodes[0].gap.value = 0
  input.nodes.push(
    {
      nodeId: "panel",
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Linear", axis: "inline" } },
      children: ["fill-child"],
      size: {
        inline: { state: "explicit", value: { kind: "fixed", valueLu: 100 } },
        block: { state: "explicit", value: { kind: "fixed", valueLu: 100 } },
      },
      gap: { state: "explicit", value: 0 },
      padding: { state: "explicit", value: { inline: 0, block: 0 } },
      overflow: {
        inline: { state: "explicit", value: "clip" },
        block: { state: "explicit", value: "clip" },
      },
    },
    {
      nodeId: "fill-child",
      parentId: "panel",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fill" } },
        block: { state: "explicit", value: { kind: "fill" } },
      },
    },
  )

  const result = evaluateLayoutCandidate(input, { id: "web-320", viewportLu: { inline: 320, block: 640 } }, { environment: { id: "web-320" }, samples: [] })

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.equal(result.signature.allocations["fill-child"].inline, 100)
})

test("does not infer an unbounded root fill from the environment viewport", () => {
  const input = candidate("candidate-root-fill")
  input.nodes = [{
    nodeId: "root",
    primitive: { state: "explicit", value: { kind: "Leaf" } },
    children: [],
    size: {
      inline: { state: "explicit", value: { kind: "fill" } },
      block: { state: "explicit", value: { kind: "fixed", valueLu: 32 } },
    },
  }]
  const result = evaluateLayoutCandidate(
    input,
    { id: "web-320", viewportLu: { inline: 320, block: 640 } },
    { environment: { id: "web-320" }, samples: [] },
  )

  assert.equal(result.status, "inconclusive")
  assert.equal(result.reason, "nested-inline-allocation-missing")
})

test("measures both hug axes for a standalone leaf from one sample", () => {
  const input = candidate("candidate-dual-hug")
  input.nodes = [{
    nodeId: "root",
    primitive: { state: "explicit", value: { kind: "Leaf" } },
    children: [],
    size: {
      inline: { state: "explicit", value: { kind: "hug" } },
      block: { state: "explicit", value: { kind: "hug" } },
    },
  }]
  const pack = {
    environment: { id: "web-320" },
    samples: [{
      nodeId: "root",
      availableInline: { kind: "unbounded" },
      availableInlineKey: "unbounded",
      status: "measured",
      metrics: {
        minContentInline: { valueLu: 20, maxAbsErrorLu: 0 },
        maxContentInline: { valueLu: 80, maxAbsErrorLu: 0 },
        measuredInline: { valueLu: 80, maxAbsErrorLu: 0 },
        blockExtent: { valueLu: 32, maxAbsErrorLu: 0 },
      },
    }],
  }

  const result = evaluateLayoutCandidate(input, { id: "web-320", viewportLu: { inline: 320, block: 640 } }, pack)

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.equal(result.signature.allocations.root.inline, 80)
  assert.equal(result.signature.allocations.root.block, 32)
})

test("block-axis hug measurement uses the parent's finite inline extent", () => {
  const input = candidate("candidate-a")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "Linear", axis: "block" } }
  input.nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 240 } }
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 200 } }
  input.nodes[0].gap.value = 0
  input.nodes[1].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 40 } }
  input.nodes[1].size.block = { state: "explicit", value: { kind: "hug" } }
  const pack = {
    environment: { id: "web-320" },
    samples: [{
      nodeId: "child",
      availableInline: { kind: "finite", valueLu: 240 },
      availableInlineKey: "lu6:240000000",
      status: "measured",
      metrics: {
        minContentInline: { valueLu: 40, maxAbsErrorLu: 0 },
        maxContentInline: { valueLu: 100, maxAbsErrorLu: 0 },
        measuredInline: { valueLu: 240, maxAbsErrorLu: 0 },
        blockExtent: { valueLu: 60, maxAbsErrorLu: 0 },
      },
    }],
  }
  const result = evaluateLayoutCandidate(input, { id: "web-320", viewportLu: { inline: 320, block: 640 } }, pack)

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.equal(result.signature.allocations.child.block, 60)
})

test("grounded equivalence includes typed overflow and overlap obligations and lu6 numeric normalization", () => {
  const left = candidate("candidate-a")
  const right = candidate("candidate-b")
  right.nodes[0].overflow.inline = { state: "explicit", value: "visible" }
  const view = layoutView([left, right])
  const packs = [{ environment: { id: "web-320" }, source: { kind: "fixture" }, samples: [] }]
  const result = resolveLayoutCandidates(view, packs, {
    evaluateCandidate(candidateInput, environment) {
      return {
        status: "feasible",
        candidateId: candidateInput.candidateId,
        environmentId: environment.id,
        signature: { geometry: 40.0000002 },
      }
    },
  })

  assert.equal(result.status, "underdetermined")
})

test("derives all seven typed obligation families including UniformGrid and explicit overlap overrides", () => {
  const input = candidate("candidate-grid")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "hug-rows" } }
  input.nodes[0].constraints = [
    { id: "allow-overlap", kind: "overlap", value: { nodeIds: ["child", "child-2"], allowed: true } },
    { id: "width-bound", kind: "size-bounds", nodeId: "child", minLu: 10, maxLu: 80 },
    { id: "aspect", kind: "aspect-ratio", nodeId: "child", ratio: 2 },
    { id: "anchor", kind: "anchor", nodeId: "child", edge: "inline-start", targetId: "root" },
    { id: "layers", kind: "layer-order", nodeId: "root", childIds: ["child", "child-2"] },
    { id: "alignment", kind: "alignment", nodeId: "child", axis: "block", targetId: "root" },
    { id: "scroll", kind: "scroll-extent", nodeId: "root", axis: "block" },
    { id: "responsive", kind: "responsive-selection", variants: ["compact"] },
  ]
  input.nodes[0].children = ["child", "child-2"]
  input.nodes.push({
    nodeId: "child-2",
    parentId: "root",
    primitive: { state: "explicit", value: { kind: "Leaf" } },
    size: {
      inline: { state: "explicit", value: { kind: "fill" } },
      block: { state: "explicit", value: { kind: "hug" } },
    },
  })
  input.responsive = { variants: [{ id: "compact", minInlineLu: 0, maxInlineLu: 400 }] }

  const obligations = deriveLayoutObligations(layoutView([input]), "candidate-grid", { id: "web-320" })
  const kinds = new Set(obligations.map((item) => item.kind))
  for (const kind of ["size-policy", "size-bounds", "ordered", "gap", "alignment", "anchor", "layer-order", "track-equality", "cell-assignment", "containment", "overflow", "scroll-viewport", "content-extent", "responsive-selection", "aspect-ratio", "overlap"]) {
    assert.ok(kinds.has(kind), `missing obligation ${kind}`)
  }
  assert.ok(obligations.some((item) => item.kind === "overlap" && item.policy === "allowed"))
})

test("UniformGrid equal columns and hug rows use row content measurements", () => {
  const input = candidate("candidate-grid")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "hug-rows" } }
  input.nodes[0].children = ["cell-a", "cell-b"]
  input.nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 200 } }
  input.nodes[0].size.block = { state: "explicit", value: { kind: "hug" } }
  input.nodes[0].gap.value = 0
  input.nodes.push(
    { nodeId: "cell-a", parentId: "root", primitive: { state: "explicit", value: { kind: "Leaf" } }, size: { inline: { state: "explicit", value: { kind: "fill" } }, block: { state: "explicit", value: { kind: "hug" } } } },
    { nodeId: "cell-b", parentId: "root", primitive: { state: "explicit", value: { kind: "Leaf" } }, size: { inline: { state: "explicit", value: { kind: "fill" } }, block: { state: "explicit", value: { kind: "hug" } } } },
  )
  const pack = {
    environment: { id: "web-320" },
    samples: [
      { nodeId: "cell-a", availableInline: { kind: "finite", valueLu: 100 }, availableInlineKey: "lu6:100000000", status: "measured", metrics: { minContentInline: { valueLu: 20, maxAbsErrorLu: 0 }, maxContentInline: { valueLu: 40, maxAbsErrorLu: 0 }, measuredInline: { valueLu: 100, maxAbsErrorLu: 0 }, blockExtent: { valueLu: 30, maxAbsErrorLu: 0 } } },
      { nodeId: "cell-b", availableInline: { kind: "finite", valueLu: 100 }, availableInlineKey: "lu6:100000000", status: "measured", metrics: { minContentInline: { valueLu: 20, maxAbsErrorLu: 0 }, maxContentInline: { valueLu: 40, maxAbsErrorLu: 0 }, measuredInline: { valueLu: 100, maxAbsErrorLu: 0 }, blockExtent: { valueLu: 50, maxAbsErrorLu: 0 } } },
    ],
  }

  const result = evaluateLayoutCandidate(input, { id: "web-320", viewportLu: { inline: 320, block: 640 } }, pack)

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.deepEqual(result.signature.grids.root.columnsLu, [100, 100])
  assert.deepEqual(result.signature.grids.root.rowHeightsLu, [50])
  assert.equal(result.signature.allocations["cell-a"].block, 50)
  assert.equal(result.signature.allocations["cell-b"].block, 50)
})

test("UniformGrid equal rows requires bounded vertical space", () => {
  const input = candidate("candidate-grid")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "equal-rows" } }
  input.nodes[0].size.block = { state: "explicit", value: { kind: "hug" } }
  input.nodes[0].children = []

  const result = analyzeLayoutPreflight(layoutView([input]))

  assert.equal(result.status, "unsatisfiable", JSON.stringify(result))
  assert.ok(result.issues.some((issue) => issue.code === "uniform-grid-unbounded-equal-rows"))
})

test("UniformGrid equal columns and equal rows divide finite block space evenly", () => {
  const input = candidate("candidate-grid")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "equal-rows" } }
  input.nodes[0].children = ["cell-a", "cell-b", "cell-c", "cell-d"]
  input.nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 200 } }
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 120 } }
  input.nodes[0].gap = { state: "explicit", value: 0 }
  input.nodes[0].padding = { state: "explicit", value: { inline: 0, block: 0 } }
  input.nodes[0].children.forEach((nodeId) => {
    input.nodes.push({
      nodeId,
      parentId: "root",
      primitive: { state: "explicit", value: { kind: "Leaf" } },
      size: {
        inline: { state: "explicit", value: { kind: "fill" } },
        block: { state: "explicit", value: { kind: "hug" } },
      },
    })
  })
  const pack = {
    environment: { id: "web-320" },
    samples: input.nodes.slice(1).map((node, index) => ({
      nodeId: node.nodeId,
      availableInline: { kind: "finite", valueLu: 100 },
      availableInlineKey: "lu6:100000000",
      status: "measured",
      metrics: {
        minContentInline: { valueLu: 20, maxAbsErrorLu: 0 },
        maxContentInline: { valueLu: 40, maxAbsErrorLu: 0 },
        measuredInline: { valueLu: 100, maxAbsErrorLu: 0 },
        blockExtent: { valueLu: 30 + index * 5, maxAbsErrorLu: 0 },
      },
    })),
  }

  const result = evaluateLayoutCandidate(
    input,
    { id: "web-320", viewportLu: { inline: 320, block: 640 } },
    pack,
  )

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.deepEqual(result.signature.grids.root.rowHeightsLu, [60, 60])
  assert.equal(result.signature.allocations["cell-a"].block, 60)
  assert.equal(result.signature.allocations["cell-d"].block, 60)
})

test("UniformGrid rejects negative column tracks before requesting measurements", () => {
  const input = candidate("candidate-grid-negative")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "hug-rows" } }
  input.nodes[0].children = ["cell-a", "cell-b"]
  input.nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 100 } }
  input.nodes[0].padding = { state: "explicit", value: { inline: 120, block: 0 } }
  input.nodes.push(
    { nodeId: "cell-a", parentId: "root", primitive: { state: "explicit", value: { kind: "Leaf" } }, size: { inline: { state: "explicit", value: { kind: "hug" } }, block: { state: "explicit", value: { kind: "hug" } } } },
    { nodeId: "cell-b", parentId: "root", primitive: { state: "explicit", value: { kind: "Leaf" } }, size: { inline: { state: "explicit", value: { kind: "hug" } }, block: { state: "explicit", value: { kind: "hug" } } } },
  )

  const result = evaluateLayoutCandidate(input, { id: "web-320", viewportLu: { inline: 320, block: 640 } }, { environment: { id: "web-320" }, samples: [] })

  assert.equal(result.status, "infeasible", JSON.stringify(result))
  assert.equal(result.reason, "uniform-grid-negative-column-track")
})

test("UniformGrid supports fixed-size leaf cells without leaf measurements", () => {
  const input = candidate("candidate-grid-fixed-cells")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "hug-rows" } }
  input.nodes[0].children = ["cell-a", "cell-b"]
  input.nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 100 } }
  input.nodes[0].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 50 } }
  input.nodes[0].gap = { state: "explicit", value: 0 }
  input.nodes[0].padding = { state: "explicit", value: { inline: 0, block: 0 } }
  input.nodes.push(
    { nodeId: "cell-a", parentId: "root", primitive: { state: "explicit", value: { kind: "Leaf" } }, size: { inline: { state: "explicit", value: { kind: "fixed", valueLu: 30 } }, block: { state: "explicit", value: { kind: "fixed", valueLu: 20 } } } },
    { nodeId: "cell-b", parentId: "root", primitive: { state: "explicit", value: { kind: "Leaf" } }, size: { inline: { state: "explicit", value: { kind: "fixed", valueLu: 40 } }, block: { state: "explicit", value: { kind: "fixed", valueLu: 30 } } } },
  )

  const result = evaluateLayoutCandidate(input, { id: "web-320", viewportLu: { inline: 320, block: 640 } }, { environment: { id: "web-320" }, samples: [] })

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.deepEqual(result.signature.grids.root.columnsLu, [50, 50])
  assert.deepEqual(result.signature.grids.root.rowHeightsLu, [30])
})

test("UniformGrid evaluates nested fixed-size cells without leaf measurements for the cells", () => {
  const input = candidate("candidate-grid-nested")
  input.nodes[0].primitive = { state: "explicit", value: { kind: "UniformGrid", columns: 2, rowSizing: "hug-rows" } }
  input.nodes[0].children = ["cell-container", "cell-b"]
  input.nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 100 } }
  input.nodes[0].gap = { state: "explicit", value: 0 }
  input.nodes[0].padding = { state: "explicit", value: { inline: 0, block: 0 } }
  input.nodes[1].nodeId = "cell-container"
  input.nodes[1].parentId = "root"
  input.nodes[1].primitive = { state: "explicit", value: { kind: "Linear", axis: "inline" } }
  input.nodes[1].children = ["inner"]
  input.nodes[1].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 50 } }
  input.nodes[1].size.block = { state: "explicit", value: { kind: "fixed", valueLu: 20 } }
  input.nodes[1].gap = { state: "explicit", value: 0 }
  input.nodes[1].padding = { state: "explicit", value: { inline: 0, block: 0 } }
  input.nodes.push(
    { nodeId: "inner", parentId: "cell-container", primitive: { state: "explicit", value: { kind: "Leaf" } }, size: { inline: { state: "explicit", value: { kind: "fixed", valueLu: 20 } }, block: { state: "explicit", value: { kind: "fixed", valueLu: 10 } } } },
    { nodeId: "cell-b", parentId: "root", primitive: { state: "explicit", value: { kind: "Leaf" } }, size: { inline: { state: "explicit", value: { kind: "fixed", valueLu: 40 } }, block: { state: "explicit", value: { kind: "fixed", valueLu: 30 } } } },
  )

  const result = evaluateLayoutCandidate(input, { id: "web-320", viewportLu: { inline: 320, block: 640 } }, { environment: { id: "web-320" }, samples: [] })

  assert.equal(result.status, "feasible", JSON.stringify(result))
  assert.equal(result.signature.allocations.inner.inline, 20)
})


test("net clamp violation signs conserve bounded space and are permutation invariant", () => {
  const cases = [
    { width: 100, bounds: [{ minLu: 60 }, { maxLu: 20 }], expected: [80, 20] },
    { width: 100, bounds: [{ minLu: 60 }, { maxLu: 40 }], expected: [60, 40] },
    { width: 100, bounds: [{ minLu: 70 }, { maxLu: 40 }], expected: [70, 30] },
    { width: 100, bounds: [{ minLu: 80 }, { minLu: 80 }], expected: [80, 80] },
    { width: 0, bounds: [{ minLu: 6 }, { maxLu: 20 }], expected: [6, 0] },
  ]
  for (const sample of cases) for (const reverse of [false, true]) {
    const f = value => ({ state: "explicit", value })
    const nodes = sample.bounds.map((bounds, i) => ({
      nodeId: "item-" + i, parentId: "root", primitive: f({ kind: "Leaf" }), children: [],
      size: { inline: f({ kind: "fraction", weight: 1, ...bounds }), block: f({ kind: "fixed", valueLu: 20 }) },
    }))
    const c = { candidateId: "net-clamp", constraints: [], nodes: [
      { nodeId: "root", primitive: f({ kind: "Linear", axis: "inline", alignment: "start" }),
        children: (reverse ? [...nodes].reverse() : nodes).map(n => n.nodeId),
        size: { inline: f({ kind: "fixed", valueLu: sample.width }), block: f({ kind: "fixed", valueLu: 40 }) },
        gap: f(0), padding: f({ inline: 0, block: 0 }), overflow: { inline: f("visible"), block: f("visible") } },
      ...nodes,
    ] }
    const e = { id: "net-sign-e", viewportLu: { inline: 200, block: 100 } }
    const result = evaluateLayoutCandidate(c, e, { environment: e, samples: [] })
    assert.equal(result.status, "feasible")
    assert.deepEqual(nodes.map(n => result.signature.allocations[n.nodeId].inline), sample.expected)
  }
})
