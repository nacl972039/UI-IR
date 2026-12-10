import test from "node:test"
import assert from "node:assert/strict"
import {
  resolveLayoutCapabilities,
  resolveLayoutCapability,
} from "../src/layout-internal/layout-capabilities.js"

function declaration(overrides = {}) {
  return {
    target: "web",
    adapterVersion: "web-layout-v1",
    primitive: "Linear",
    parameterSet: ["axis:inline", "fraction", "gap"],
    environmentCondition: "bounded-inline",
    contract: {
      version: "uiir.layout-capability.v1",
      entries: [{
        target: "web",
        adapterVersion: "web-layout-v1",
        primitive: "Linear",
        parameterSet: ["axis:inline", "fraction", "gap"],
        environmentCondition: "bounded-inline",
        status: "supported",
        loweringRule: "linear-inline-flex-v1",
        obligations: ["size-policy", "gap", "ordered"],
      }],
    },
    lossBudget: {},
    ...overrides,
  }
}

test("resolves an exact supported contract entry", () => {
  const result = resolveLayoutCapability(declaration())

  assert.equal(result.status, "supported")
  assert.equal(result.declarationVerdict, "pass")
  assert.equal(result.loweringRule, "linear-inline-flex-v1")
  assert.deepEqual(result.obligations, ["size-policy", "gap", "ordered"])
})

test("allows a deterministic degraded mapping only within its explicit loss budget", () => {
  const result = resolveLayoutCapability(declaration({
    contract: {
      version: "uiir.layout-capability.v1",
      entries: [{
        target: "web",
        adapterVersion: "web-layout-v1",
        primitive: "Linear",
        parameterSet: ["axis:inline", "fraction", "gap"],
        environmentCondition: "bounded-inline",
        status: "degraded",
        loweringRule: "linear-inline-no-gap-v1",
        obligations: ["size-policy", "ordered"],
        degradedObligations: ["size-policy", "ordered"],
        losses: [{ id: "gap-omitted", field: "gap", amount: 1 }],
      }],
    },
    lossBudget: { "gap-omitted": 1 },
  }))

  assert.equal(result.status, "degraded")
  assert.equal(result.declarationVerdict, "pass")
  assert.deepEqual(result.degradedObligations, ["size-policy", "ordered"])
  assert.equal(result.losses[0].allowed, true)
})

test("fails closed when an otherwise complete degradation exceeds lossBudget", () => {
  const result = resolveLayoutCapability(declaration({
    contract: {
      version: "uiir.layout-capability.v1",
      entries: [{
        target: "web",
        adapterVersion: "web-layout-v1",
        primitive: "Linear",
        parameterSet: ["axis:inline", "fraction", "gap"],
        environmentCondition: "bounded-inline",
        status: "degraded",
        loweringRule: "linear-inline-no-gap-v1",
        obligations: ["size-policy", "gap", "ordered"],
        degradedObligations: ["size-policy", "ordered"],
        losses: [{ id: "gap-omitted", field: "gap", amount: 2 }],
      }],
    },
    lossBudget: { "gap-omitted": 1 },
  }))

  assert.equal(result.status, "degraded")
  assert.equal(result.declarationVerdict, "fail")
  assert.equal(result.reason, "loss-budget-exceeded")
  assert.equal(result.losses[0].allowed, false)
})

test("unsupported always fails closed regardless of lossBudget", () => {
  const result = resolveLayoutCapability(declaration({
    contract: {
      version: "uiir.layout-capability.v1",
      entries: [{
        target: "web",
        adapterVersion: "web-layout-v1",
        primitive: "Linear",
        parameterSet: ["axis:inline", "fraction", "gap"],
        environmentCondition: "bounded-inline",
        status: "unsupported",
      }],
    },
    lossBudget: { "*": 100, "unsupported": 100 },
  }))

  assert.equal(result.status, "unsupported")
  assert.equal(result.declarationVerdict, "fail")
  assert.equal(result.reason, "unsupported")
})

test("fails closed for absent or ambiguous capability entries", () => {
  const absent = resolveLayoutCapability(declaration({ contract: { version: "uiir.layout-capability.v1", entries: [] } }))
  const ambiguous = resolveLayoutCapability(declaration({
    contract: {
      version: "uiir.layout-capability.v1",
      entries: [
        declaration().contract.entries[0],
        declaration().contract.entries[0],
      ],
    },
  }))

  assert.equal(absent.status, "unsupported")
  assert.equal(absent.reason, "capability-not-declared")
  assert.equal(ambiguous.status, "unsupported")
  assert.equal(ambiguous.reason, "ambiguous-capability-declaration")
})

test("requires an explicit loss record and degraded obligations for degraded status", () => {
  const result = resolveLayoutCapability(declaration({
    contract: {
      version: "uiir.layout-capability.v1",
      entries: [{
        ...declaration().contract.entries[0],
        status: "degraded",
        loweringRule: "linear-inline-no-gap-v1",
      }],
    },
  }))

  assert.equal(result.status, "degraded")
  assert.equal(result.declarationVerdict, "fail")
  assert.equal(result.reason, "incomplete-degradation-contract")
})

test("resolves a representative's primitive and environment combinations with cumulative budget accounting", () => {
  const shared = declaration({
    contract: {
      version: "uiir.layout-capability.v1",
      entries: [{
        target: "web",
        adapterVersion: "web-layout-v1",
        primitive: "Linear",
        parameterSet: ["axis:inline", "fraction", "gap"],
        environmentCondition: "bounded-inline",
        status: "degraded",
        loweringRule: "linear-no-gap",
        obligations: ["size-policy", "gap"],
        degradedObligations: ["size-policy"],
        losses: [{ id: "gap-loss", field: "gap", amount: 2 }],
      }, {
        target: "web",
        adapterVersion: "web-layout-v1",
        primitive: "UniformGrid",
        parameterSet: ["columns:equal"],
        environmentCondition: "bounded-inline",
        status: "degraded",
        loweringRule: "grid-no-track-equality",
        obligations: ["track-equality"],
        degradedObligations: ["cell-assignment"],
        losses: [{ id: "gap-loss", field: "track-equality", amount: 3 }],
      }],
    },
    lossBudget: { "gap-loss": 4 },
  })
  const result = resolveLayoutCapabilities({
    evaluations: [
      { ...shared, primitive: "Linear", parameterSet: ["axis:inline", "fraction", "gap"] },
      { ...shared, primitive: "UniformGrid", parameterSet: ["columns:equal"] },
    ],
    lossBudget: { "gap-loss": 4 },
  })

  assert.equal(result.declarationVerdict, "fail")
  assert.equal(result.reason, "loss-budget-exceeded")
  assert.equal(result.evaluations.length, 2)
  assert.equal(result.cumulativeLosses[0].amount, 5)
  assert.equal(result.cumulativeLosses[0].allowed, false)
})

test("composite evaluations inherit the top-level target and shared contract", () => {
  const result = resolveLayoutCapabilities({
    target: "web",
    adapterVersion: "web-layout-v1",
    environmentCondition: "controlled",
    contract: {
      version: "uiir.layout-capability.v1",
      entries: [
        {
          target: "web", adapterVersion: "web-layout-v1", primitive: "Linear",
          parameterSet: ["axis:inline"], environmentCondition: "controlled",
          status: "supported", loweringRule: "web-linear", obligations: ["ordered"],
        },
        {
          target: "web", adapterVersion: "web-layout-v1", primitive: "UniformGrid",
          parameterSet: ["columns:equal"], environmentCondition: "controlled",
          status: "supported", loweringRule: "web-grid", obligations: ["track-equality"],
        },
      ],
    },
    evaluations: [
      { primitive: "Linear", parameterSet: ["axis:inline"] },
      { primitive: "UniformGrid", parameterSet: ["columns:equal"] },
    ],
    lossBudget: {},
  })

  assert.equal(result.declarationVerdict, "pass")
  assert.deepEqual(result.evaluations.map((entry) => entry.status), ["supported", "supported"])
})

test("composite capability evaluation fails closed on a child target conflict", () => {
  const result = resolveLayoutCapabilities({
    target: "web",
    adapterVersion: "web-layout-v1",
    environmentCondition: "controlled",
    contract: declaration().contract,
    evaluations: [{
      target: "compose",
      primitive: "Linear",
      parameterSet: ["axis:inline", "fraction", "gap"],
      environmentCondition: "bounded-inline",
    }],
    lossBudget: {},
  })

  assert.equal(result.declarationVerdict, "fail")
  assert.equal(result.reason, "evaluation-target-conflict")
  assert.equal(result.status, "unsupported")
})

