// Scripted CP1 feasibility inputs, not a joint-Phi loop or a replacement for frozen fixtures.
import assert from "node:assert/strict"
import { candidate, leaf, fixed, fraction, environment, CAPS, capabilityInput } from "../layout-2d/cases.mjs"
import { overlayMap } from "../layout-phase2a/guard-views.mjs"
import { frozenOf, declareFor, SOURCES } from "../layout-phase2a/matrix-cases.mjs"
import { createViewportPlan, instantiateViewportFrame, afterViewportGeometry } from "../../../src/layout-phase2b/viewport-plan.js"
import { phase2aCreateOracle } from "../../../src/layout-phase2a/oracle-adapter.js"
import { phase2aIntegrityProbe } from "../../../src/layout-phase2a/integrity-probe.js"
import { phase2aAttribute, phase2aCanonicalDigest as digest } from "../../../src/layout-phase2a/attribution.js"
import { phase2aComputeScope } from "../../../src/layout-phase2a/scope.js"
import { phase2aCheckL0, phase2aCreateGuardBaseline } from "../../../src/layout-phase2a/guards.js"

export const CASES = Object.freeze({ swap: "2B/C-L2a-swap", fit: "2B/P-dual-fit" })
export const WEIGHT_PATH = "candidate-a/a/size.inline.value.weight"

export function planInput() {
  return { version: "ViewportPlanV1", order: ["narrow", "wide"],
    environments: [["narrow", 320], ["wide", 800]].map(([id, inline]) => ({
      ...environment("web", inline, id), viewportLu: { inline, block: 800 },
    })),
    toleranceProfile: { id: "independent-phase1-calibration-v1", maxToleranceLuByRelation: { ...CAPS } },
    frame: { kind: "viewport-frame", candidateId: "candidate-a", nodeId: "root", insetInlineStartLu: 16, insetInlineEndLu: 16 },
  }
}

export function sharedView() {
  const c = candidate([leaf("a", fraction({ weight: 3 }), fixed(20)), leaf("b", fraction(), fixed(20))], {
    gap: 20, constraints: [{ id: "a-range", kind: "size-bounds", nodeId: "a", axis: "inline", minLu: 50, maxLu: 220 }],
  })
  c.nodes[0].size.inline = { state: "unknown" }
  return { candidates: [c], environments: [] }
}

export async function runGeometryFeasibility(browser) {
  const plan = createViewportPlan(planInput()), shared = sharedView()
  const instances = new Map(), rows = [], l0 = [], frameGuards = []
  async function evaluate(entry, state, weight) {
    const result = await entry.oracle({ state })
    const stages = { preflight: result.semantic?.preflight?.status, grounded: result.semantic?.grounded?.status,
      declaration: result.declaration?.declarationVerdict, artifact: result.artifact?.status }
    assert.deepEqual(stages, { preflight: "static-pass", grounded: "resolved", declaration: "pass", artifact: "pass" }, JSON.stringify(result))
    assert.ok(["pass", "violated"].includes(result.runtime?.status), JSON.stringify(result))
    const g = result.runtime.byEnvironment[0]
    const nodes = g.observation.nodes
    const width = nodeId => nodes.find(n => n.nodeId === nodeId)?.borderBox.inlineExtentLu
    const visual = await afterViewportGeometry({ environmentId: entry.id, geometry: g.observation })
    rows.push({ caseId: weight === 0.4 ? CASES.fit : CASES.swap, environmentId: entry.id, weight, stage: "runtime", ...stages,
      status: result.runtime.status, rootInlineLu: width("root"), aInlineLu: width("a"), bInlineLu: width("b"), visual,
      rangeAssertions: g.assertions.filter(a => a.constraintId === "a-range") })
    return result
  }
  // Independent per-viewport authoritative originals, derived before baseline construction.
  for (const id of plan.order) {
    const instance = instantiateViewportFrame({ plan, view: shared, environmentId: id })
    const view = instance.layoutView
    const fixture = { input: { view, measurementPacks: null, capability: "supported", lossBudget: {} }, toleranceProfile: plan.toleranceProfile }
    const frozen = frozenOf(fixture), declare = declareFor(fixture)
    const state = { X: view, M: overlayMap(view, [WEIGHT_PATH]), A: null }
    const oracle = phase2aCreateOracle({ frozen, browser, capabilityInput: rep => capabilityInput(rep, "web") })
    const baseline = phase2aCreateGuardBaseline({ state, frozen, sourceDigests: SOURCES })
    const entry = { id, instance, frozen, declare, state, oracle, baseline }
    entry.result = await evaluate(entry, state, 3)
    instances.set(id, entry)
  }
  // Shared-IR authorization comes ONLY from the actually violated wide original, not fabricated narrow failures.
  const wide = instances.get("wide")
  const integrity = await phase2aIntegrityProbe({ state: wide.state, result: wide.result, frozen: wide.frozen, declare: wide.declare, browser })
  assert.equal(integrity.status, "consistent", JSON.stringify(integrity))
  const records = phase2aAttribute(wide.result, { view: wide.state.X, map: wide.state.M, lossBudget: {}, integrity })
  const scope = phase2aComputeScope({ records, view: wide.state.X, map: wide.state.M })
  assert.ok(scope.irInferred.includes(WEIGHT_PATH), JSON.stringify({ records, scope }))
  const proposal = weight => ({ patchId: "cp1-weight-" + weight, proposer: { id: "cp1-scripted", version: "1", kind: "injected" },
    layer: "ir-inferred", basedOn: { resultDigest: records[0].oracleRun.resultDigest, recordIds: scope.recordIds },
    ops: [{ op: "set", path: WEIGHT_PATH, beforeDigest: digest(3), after: weight }] })
  for (const weight of [0.1, 0.4]) {
    for (const id of plan.order) {
      const entry = instances.get(id)
      const args = { state: entry.state, frozen: entry.frozen, baseline: entry.baseline, sourceDigests: SOURCES, scope }
      const checked = phase2aCheckL0({ ...args, proposal: proposal(weight) })
      l0.push({ environmentId: id, weight, ok: checked.ok, rule: checked.rule ?? null, code: checked.code ?? null })
      assert.equal(checked.ok, true, JSON.stringify(checked))
      await evaluate(entry, checked.next, weight)
    }
  }
  for (const [id, entry] of instances) {
    const p = proposal(0.4)
    p.ops = [{ op: "set", path: entry.instance.binding.path, beforeDigest: digest(entry.instance.binding.rootInlineLu), after: 999 }]
    const check = phase2aCheckL0({ state: entry.state, frozen: entry.frozen, baseline: entry.baseline, sourceDigests: SOURCES, scope, proposal: p })
    frameGuards.push({ environmentId: id, ok: check.ok, rule: check.rule, code: check.code })
  }
  return { browserVersion: browser.version(), planDigest: plan.digest, rows, l0, frameGuards, apiRequests: 0 }
}
