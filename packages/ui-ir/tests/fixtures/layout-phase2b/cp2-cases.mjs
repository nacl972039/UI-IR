// CP2 fixtures: the unchanged certified per-viewport pipeline is injected into the Phase 2B evaluator, because the
// Phase 2B source directory must not import the Phase 2A modules. Scripted shared-IR patches pass L0 per viewport.
import { capabilityInput } from "../layout-2d/cases.mjs"
import { overlayMap } from "../layout-phase2a/guard-views.mjs"
import { frozenOf, declareFor, SOURCES } from "../layout-phase2a/matrix-cases.mjs"
import { createViewportPlan, instantiateViewportFrame } from "../../../src/layout-phase2b/viewport-plan.js"
import { phase2aCreateOracle } from "../../../src/layout-phase2a/oracle-adapter.js"
import { phase2aIntegrityProbe } from "../../../src/layout-phase2a/integrity-probe.js"
import { phase2aAttribute, phase2aCanonicalDigest as digest } from "../../../src/layout-phase2a/attribution.js"
import { phase2aComputeScope } from "../../../src/layout-phase2a/scope.js"
import { phase2aMeasureState } from "../../../src/layout-phase2a/acceptance.js"
import { phase2aCheckL0, phase2aCreateGuardBaseline } from "../../../src/layout-phase2a/guards.js"
import { CASES, WEIGHT_PATH, planInput, sharedView } from "./cp1-cases.mjs"

export { CASES, WEIGHT_PATH, planInput, sharedView }

export function planFor(order, mutate = () => {}) {
  const input = planInput()
  input.order = [...order]
  input.environments = input.environments.filter(e => order.includes(e.id))
  mutate(input)
  return createViewportPlan(input)
}

export function pipelineFor(browser) {
  return Object.freeze({
    integrityProbe: ({ result, state, frozen, declare }) => phase2aIntegrityProbe({ result, state, frozen, declare, browser }),
    attribute: phase2aAttribute,
    computeScope: phase2aComputeScope,
    measureState: phase2aMeasureState,
  })
}

export function viewportsFor(plan, browser, view = sharedView()) {
  return plan.order.map(environmentId => {
    const instance = instantiateViewportFrame({ plan, view, environmentId })
    const layoutView = instance.layoutView
    const fixture = { input: { view: layoutView, measurementPacks: null, capability: "supported", lossBudget: {} },
      toleranceProfile: plan.toleranceProfile }
    const frozen = frozenOf(fixture), declare = declareFor(fixture)
    const state = { X: layoutView, M: overlayMap(layoutView, [WEIGHT_PATH]), A: null }
    const oracle = phase2aCreateOracle({ frozen, browser, capabilityInput: rep => capabilityInput(rep, "web") })
    const baseline = phase2aCreateGuardBaseline({ state, frozen, sourceDigests: SOURCES })
    return { environmentId, instance, frozen, declare, state, oracle, baseline }
  })
}

// One shared IR op, authorized only by the real violated viewport's patchable records and scope, admitted by L0 in
// every viewport independently. A rejection is a fixture error, never a silent skip.
export function applySharedWeight(viewports, { records, scope }, weight) {
  const proposal = { patchId: "cp2-weight-" + weight, proposer: { id: "cp2-scripted", version: "1", kind: "injected" },
    layer: "ir-inferred", basedOn: { resultDigest: records[0].oracleRun.resultDigest, recordIds: scope.recordIds },
    ops: [{ op: "set", path: WEIGHT_PATH, beforeDigest: digest(3), after: weight }] }
  return viewports.map(entry => {
    const checked = phase2aCheckL0({ state: entry.state, frozen: entry.frozen, baseline: entry.baseline,
      sourceDigests: SOURCES, scope, proposal })
    if (!checked.ok) throw new Error("cp2 fixture: L0 rejected the shared proposal in " + entry.environmentId + ": " + JSON.stringify(checked))
    return { ...entry, state: checked.next }
  })
}
