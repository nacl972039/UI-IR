import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { loadLayoutCases, loadNativeSupplement, PRIMARY_CASE_IDS } from "./fixtures/layout-2d/index.mjs"
import { verifyLayoutProjection } from "../src/layout-internal/layout-verification.js"
import { createLayoutView } from "../src/layout-internal/layout-semantics.js"

function view(candidateIds = ["candidate-a"]) {
  return createLayoutView({
    environments: [{ id: "env-1", viewportLu: { inline: 320, block: 640 } }],
    candidates: candidateIds.map((candidateId) => ({
      candidateId,
      nodes: [{
        nodeId: "root",
        primitive: { state: "explicit", value: { kind: "Linear", axis: "inline" } },
        children: [],
        size: {
          inline: { state: "explicit", value: { kind: "fixed", valueLu: 320 } },
          block: { state: "explicit", value: { kind: "fixed", valueLu: 640 } },
        },
        gap: { state: "explicit", value: 0 },
        padding: { state: "explicit", value: { inline: 0, block: 0 } },
        overflow: {
          inline: { state: "explicit", value: "clip" },
          block: { state: "explicit", value: "clip" },
        },
      }],
      constraints: [],
    })),
  })
}

function measurementPack(environmentId = "env-1", sourceKind = "probe") {
  return {
    version: "uiir.layout.measurements.v1",
    kind: "leaf-measurements",
    environment: {
      id: environmentId,
      target: "web",
      adapterVersion: "web-measurement-v1",
      viewportLu: { inline: 320, block: 640 },
      pixelsPerLu: 1,
      scaleSource: "test-fixture",
      typographyProfile: {
        id: "test-fonts",
        digest: "sha256:fonts",
        locale: "en",
        textScaleDigest: "sha256:text-scale",
      },
    },
    source: {
      kind: sourceKind,
      id: "test-measurements",
      inputDigest: "sha256:input",
    },
    samples: [],
  }
}

function adapters(overrides = {}) {
  return {
    probeMeasurements: async () => [measurementPack()],
    evaluateCandidate: (candidate, environment) => ({
      status: "feasible",
      candidateId: candidate.candidateId,
      environmentId: environment.id,
      signature: { tree: "same" },
    }),
    capabilityInput: () => ({
      target: "compose",
      adapterVersion: "compose-layout-v1",
      primitive: "Linear",
      parameterSet: ["axis:inline"],
      environmentCondition: "bounded-inline",
      contract: {
        version: "uiir.layout-capability.v1",
        entries: [{
          target: "compose",
          adapterVersion: "compose-layout-v1",
          primitive: "Linear",
          parameterSet: ["axis:inline"],
          environmentCondition: "bounded-inline",
          status: "supported",
          loweringRule: "compose-row-v1",
          obligations: ["ordered"],
        }],
      },
      lossBudget: {},
    }),
    lower: async ({ representative }) => ({ artifact: `artifact:${representative.candidateId}` }),
    audit: async () => ({ status: "pass", losses: [] }),
    runtime: async () => ({ status: "pass", obligationsStatus: "pass" }),
    ...overrides,
  }
}

test("runs grounded resolution before declaration and artifact stages", async () => {
  const calls = []
  const result = await verifyLayoutProjection(view(["candidate-a", "candidate-b"]), adapters({
    probeMeasurements: async () => {
      calls.push("measure")
      return [measurementPack()]
    },
    evaluateCandidate: (candidate, environment) => {
      calls.push(`F:${candidate.candidateId}:${environment.id}`)
      return { status: "feasible", signature: { fixed: true } }
    },
    capabilityInput: () => {
      calls.push("declaration")
      const input = adapters().capabilityInput()
      input.target = "web"
      input.contract.entries[0].target = "web"
      return input
    },
    lower: async (input) => {
      calls.push("lower")
      return adapters().lower(input)
    },
    audit: async () => {
      calls.push("audit")
      return { status: "pass", losses: [] }
    },
  }), { target: "web" })

  assert.equal(result.semantic.grounded.status, "resolved", JSON.stringify(result.semantic))
  assert.ok(calls.indexOf("measure") < calls.findIndex((call) => call.startsWith("F:")))
  assert.ok(calls.findIndex((call) => call.startsWith("F:")) < calls.indexOf("declaration"))
  assert.ok(calls.indexOf("declaration") < calls.indexOf("lower"))
  assert.ok(calls.indexOf("lower") < calls.indexOf("audit"))
})

test("aggregates grounded unsatisfiable without calling declaration", async () => {
  let declarationCalled = false
  const result = await verifyLayoutProjection(view(), adapters({
    probeMeasurements: async () => [measurementPack()],
    evaluateCandidate: () => ({ status: "infeasible" }),
    capabilityInput: () => {
      declarationCalled = true
      return adapters().capabilityInput()
    },
  }), { target: "web" })

  assert.equal(result.semantic.grounded.status, "unsatisfiable", JSON.stringify(result.semantic))
  assert.equal(result.declaration, null)
  assert.equal(result.aggregate, "unsatisfiable")
  assert.equal(declarationCalled, false)
})

test("aggregates grounded underdetermined without calling declaration", async () => {
  let declarationCalled = false
  const result = await verifyLayoutProjection(view(["candidate-a", "candidate-b"]), adapters({
    probeMeasurements: async () => [measurementPack()],
    evaluateCandidate: (candidate) => ({
      status: "feasible",
      signature: { gap: candidate.candidateId },
    }),
    capabilityInput: () => {
      declarationCalled = true
      return adapters().capabilityInput()
    },
  }), { target: "web" })

  assert.equal(result.semantic.grounded.status, "underdetermined", JSON.stringify(result.semantic))
  assert.equal(result.declaration, null)
  assert.equal(result.aggregate, "underdetermined")
  assert.equal(declarationCalled, false)
})

test("Native without fixture measurements stops after artifact audit", async () => {
  const calls = []
  const result = await verifyLayoutProjection(view(), adapters({
    capabilityInput: () => ({ ...adapters().capabilityInput(), target: "compose" }),
    lower: async (input) => {
      calls.push("lower")
      return adapters().lower(input)
    },
    audit: async () => {
      calls.push("audit")
      return { status: "pass", losses: [] }
    },
    runtime: async () => {
      calls.push("runtime")
      return { status: "pass" }
    },
  }), { target: "compose" })

  assert.equal(result.aggregate, "static-pass; runtime=unavailable")
  assert.equal(result.runtime.status, "unavailable")
  assert.deepEqual(calls, ["lower", "audit"])
})

test("Native fixture measurements participate in F but never enter runtime geometry", async () => {
  const calls = []
  const result = await verifyLayoutProjection(view(["candidate-a", "candidate-b"]), adapters({
    evaluateCandidate: (candidate, environment) => {
      calls.push(`F:${candidate.candidateId}:${environment.id}`)
      return { status: "feasible", signature: { same: true } }
    },
    lower: async (input) => adapters().lower(input),
    audit: async () => ({ status: "pass", losses: [] }),
    runtime: async () => {
      calls.push("runtime")
      return { status: "pass" }
    },
  }), {
    target: "compose",
    measurementPacks: [measurementPack("env-1", "fixture")],
  })

  assert.equal(result.semantic.grounded.status, "resolved")
  assert.equal(result.runtime.status, "unavailable")
  assert.ok(calls.some((call) => call.startsWith("F:")))
  assert.equal(calls.includes("runtime"), false)
})

test("missing measurements do not prune or lower multiple candidates", async () => {
  let declarationCalled = false
  const result = await verifyLayoutProjection(view(["candidate-a", "candidate-b"]), adapters({
    probeMeasurements: async () => [],
    capabilityInput: () => {
      declarationCalled = true
      return adapters().capabilityInput()
    },
  }), { target: "web" })

  assert.equal(result.semantic.grounded.status, "inconclusive")
  assert.deepEqual(result.semantic.grounded.prunedCandidateIds, [])
  assert.equal(result.declaration, null)
  assert.equal(declarationCalled, false)
})

test("Web runtime starts only after artifact audit and preserves degraded verdict", async () => {
  const calls = []
  const result = await verifyLayoutProjection(view(), adapters({
    capabilityInput: () => ({
      ...adapters().capabilityInput(),
      target: "web",
      contract: {
        version: "uiir.layout-capability.v1",
        entries: [{
          target: "web",
          adapterVersion: "compose-layout-v1",
          primitive: "Linear",
          parameterSet: ["axis:inline"],
          environmentCondition: "bounded-inline",
          status: "degraded",
          loweringRule: "web-linear-degraded",
          obligations: ["ordered", "gap"],
          degradedObligations: ["ordered"],
          losses: [{ id: "gap", field: "gap", amount: 1 }],
        }],
      },
      lossBudget: { gap: 1 },
    }),
    lower: async () => ({ artifact: "web-artifact" }),
    audit: async () => {
      calls.push("audit")
      return { status: "pass", losses: [] }
    },
    runtime: async () => {
      calls.push("runtime")
      return { status: "pass", obligationsStatus: "pass" }
    },
  }), { target: "web" })

  assert.ok(calls.indexOf("audit") < calls.indexOf("runtime"))
  assert.equal(result.runtime.status, "degraded-verified")
  assert.equal(result.aggregate, "degraded-verified")
})

test("missing or invalid target fails closed without invoking pipeline adapters", async () => {
  for (const options of [{}, { target: "react-native" }]) {
    let called = false
    const result = await verifyLayoutProjection(view(), adapters({
      probeMeasurements: async () => {
        called = true
        return [measurementPack()]
      },
    }), options)

    assert.equal(result.aggregate, "fail-closed")
    assert.equal(result.declaration.reason, "target-required-or-unsupported")
    assert.equal(called, false)
  }
})

test("semantic output retains preflight and grounded stages with static pruning", async () => {
  const result = await verifyLayoutProjection(view(["candidate-a", "candidate-b"]), adapters({
    evaluateCandidate: (candidate, environment) => ({
      status: candidate.candidateId === "candidate-a" ? "infeasible" : "feasible",
      candidateId: candidate.candidateId,
      environmentId: environment.id,
      signature: { same: true },
    }),
    capabilityInput: () => {
      const input = adapters().capabilityInput()
      input.target = "compose"
      return input
    },
  }), {
    target: "compose",
    measurementPacks: [measurementPack("env-1", "fixture")],
  })

  assert.equal(result.semantic.preflight.status, "static-pass")
  assert.deepEqual(result.semantic.preflight.survivingCandidateIds, ["candidate-a", "candidate-b"])
  assert.equal(result.semantic.grounded.status, "resolved")
  assert.deepEqual(result.semantic.grounded.prunedCandidateIds, ["candidate-a"])
})

test("Native degradation reports a separate static degradation verdict and fixture F provenance", async () => {
  const capability = adapters().capabilityInput()
  capability.target = "compose"
  capability.contract.entries[0] = {
    ...capability.contract.entries[0],
    status: "degraded",
    degradedObligations: ["ordered"],
    losses: [{ id: "gap-loss", field: "gap", amount: 1 }],
  }
  capability.lossBudget = { "gap-loss": 1 }
  const result = await verifyLayoutProjection(view(["candidate-a", "candidate-b"]), adapters({
    capabilityInput: () => capability,
    audit: async () => ({ status: "pass", losses: [] }),
  }), {
    target: "compose",
    measurementPacks: [measurementPack("env-1", "fixture")],
  })

  assert.equal(result.degradation.status, "degraded")
  assert.equal(result.runtime.status, "unavailable")
  assert.equal(result.aggregate, "degraded-static-pass; runtime=unavailable")
  assert.equal(result.evidence.fixtureMeasurementUsedForGroundedResolution, true)
})

test("Web runtime unavailable aggregates to inconclusive", async () => {
  const result = await verifyLayoutProjection(view(), adapters({
    capabilityInput: () => {
      const input = adapters().capabilityInput()
      input.target = "web"
      input.contract.entries[0].target = "web"
      return input
    },
    runtime: async () => ({ status: "unavailable", reason: "browser-not-launched" }),
  }), { target: "web" })

  assert.equal(result.runtime.status, "unavailable")
  assert.equal(result.aggregate, "inconclusive")
})

test("combines capability declarations and cumulative loss across environments", async () => {
  let declarationInput
  const result = await verifyLayoutProjection(view(["candidate-a", "candidate-b"]), adapters({
    capabilityInput: () => {
      declarationInput = {
        evaluations: [
          { ...adapters().capabilityInput(), target: "web", environmentCondition: "env-a" },
          { ...adapters().capabilityInput(), target: "web", environmentCondition: "env-b" },
        ],
        lossBudget: {},
      }
      const first = declarationInput.evaluations[0]
      first.contract.entries[0].target = "web"
      first.contract.entries[0] = {
        ...first.contract.entries[0],
        environmentCondition: "env-a",
        status: "degraded",
        degradedObligations: ["ordered"],
        losses: [{ id: "gap-loss", field: "gap", amount: 2 }],
      }
      const second = declarationInput.evaluations[1]
      second.contract.entries[0].target = "web"
      second.contract.entries[0] = {
        ...second.contract.entries[0],
        environmentCondition: "env-b",
        status: "degraded",
        degradedObligations: ["ordered"],
        losses: [{ id: "gap-loss", field: "gap", amount: 3 }],
      }
      declarationInput.lossBudget = { "gap-loss": 4 }
      return declarationInput
    },
  }), { target: "web" })

  assert.equal(result.declaration.reason, "loss-budget-exceeded")
  assert.equal(result.declaration.cumulativeLosses[0].amount, 5)
  assert.equal(result.aggregate, "fail-closed")
})

test("artifact inconclusive and unavailable remain inconclusive instead of violated", async () => {
  for (const status of ["inconclusive", "unavailable"]) {
    let runtimeCalled = false
    const result = await verifyLayoutProjection(view(), adapters({
      capabilityInput: () => {
        const input = adapters().capabilityInput()
        input.target = "web"
        input.contract.entries[0].target = "web"
        return input
      },
      audit: async () => ({ status, reason: "artifact-parser-not-ready" }),
      runtime: async () => {
        runtimeCalled = true
        return { status: "pass" }
      },
    }), { target: "web" })

    assert.equal(result.artifact.status, status)
    assert.equal(result.runtime.status, "unavailable")
    assert.equal(result.aggregate, "inconclusive")
    assert.equal(runtimeCalled, false)
  }
})


test("Task7 focused matrix preserves the approved case set and stage verdicts", async () => {
  const { loadLayoutCases, runLayoutCase, supplementalNativeCases } = await import("./fixtures/layout-2d/runner.mjs")
  const { chromium } = await import("playwright")
  const expectedIds = ["P1","P2","P3a","P3b","P4","P5","P6","P7","P8","P9","N1","N2","N3","N4","N5a","N5b","N6","N7a","N7b","N7c","N8","N9a","N9b","N9c","N10a","N10b"]
  const fixtures = loadLayoutCases()
  assert.deepEqual(fixtures.map(fixture => fixture.id), expectedIds)
  assert.equal(new Set(fixtures.map(fixture => fixture.id)).size, expectedIds.length)
  const browser = await chromium.launch({ headless: true })
  try {
    const results = []
    for (const fixture of fixtures) results.push({ fixture, result: await runLayoutCase(fixture, { browser }) })
    for (const { fixture, result } of results) {
      assert.ok(result.execution?.pipelineInvocations > 0, fixture.id + ": must execute the real pipeline")
      assert.equal(result.aggregate, fixture.expected.aggregate, fixture.id + ": " + JSON.stringify(result))
      assert.equal(result.stage, fixture.expected.stage, fixture.id + ": stage")
    }
    assert.ok(supplementalNativeCases.length >= 3)
  } finally {
    await browser.close()
  }
})

test("Phase 1 primary matrix contains exactly 26 single-verdict fixtures", () => {
  const cases = loadLayoutCases()
  assert.equal(cases.length, 26)
  assert.equal(new Set(cases.map(item => item.caseId)).size, 26)
  assert.deepEqual(cases.map(item => item.caseId), PRIMARY_CASE_IDS)
  for (const fixture of cases) {
    assert.equal(fixture.schema, "uiir.layout.phase1.case.v1")
    assert.ok(fixture.expected.status)
    assert.ok(fixture.expected.stage)
    assert.ok(fixture.environment.scope.startsWith("E:"))
    assert.ok(["fixture", "probe"].includes(fixture.measurement.origin))
    assert.ok(fixture.adapter.version)
    assert.ok(fixture.toleranceProfile.maxToleranceLuByRelation)
    assert.ok(fixture.traceMapping.length > 0)
    const inputJson = JSON.stringify(fixture.input)
    const digest = "sha256:" + createHash("sha256").update(inputJson, "utf8").digest("hex")
    assert.match(fixture.inputSha256, /^sha256:[a-f0-9]{64}$/)
    assert.equal(fixture.inputSha256, digest)
    assert.ok(fixture.input.view?.candidates?.length > 0, fixture.caseId + ": authoritative view required")
    assert.ok(fixture.input.view.environments?.length > 0, fixture.caseId + ": declared E required")
  }
})

test("Native supplement preserves runtime unavailable for all three targets", () => {
  const supplement = loadNativeSupplement()
  assert.equal(supplement.cases.length, 15)
  for (const item of supplement.cases) {
    assert.ok(["compose", "swiftui", "flutter"].includes(item.target))
    assert.equal(item.expected.runtime, "unavailable")
    assert.ok(item.input?.view?.candidates?.length > 0, item.caseId + ": native authoritative input required")
  }
})


test("Task7 result is independent of a poisoned expected verdict", async () => {
  const { loadLayoutCases, runLayoutCase } = await import("./fixtures/layout-2d/runner.mjs")
  const fixture = structuredClone(loadLayoutCases().find(item => (item.id ?? item.caseId) === "P2"))
  fixture.expected = { aggregate: "poisoned", status: "poisoned", stage: "poisoned" }
  const result = await runLayoutCase(fixture)
  assert.equal(result.aggregate, "pass")
  assert.equal(result.runtime.status, "pass")
  assert.ok(result.execution.pipelineInvocations > 0)
})

test("Native supplemental cases execute lowering and audit and never call a runtime adapter", async () => {
  const { supplementalNativeCases, runSupplementalNativeCase } = await import("./fixtures/layout-2d/runner.mjs")
  assert.equal(supplementalNativeCases.length, 15)
  const targets = new Set()
  for (const fixture of supplementalNativeCases) {
    const result = await runSupplementalNativeCase(fixture)
    targets.add(fixture.target)
    assert.ok(result.execution.pipelineInvocations > 0, fixture.caseId)
    assert.equal(result.artifact.status, "pass", fixture.caseId + JSON.stringify(result))
    assert.equal(result.runtime.status, "unavailable", fixture.caseId)
    assert.match(result.aggregate, /static-pass; runtime=unavailable$/)
    assert.equal(result.execution.runtimeInvocations, 0)
  }
  assert.deepEqual([...targets].sort(), ["compose", "flutter", "swiftui"])
})
