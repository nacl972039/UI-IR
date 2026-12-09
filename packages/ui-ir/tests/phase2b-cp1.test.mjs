import test from "node:test"
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { createViewportPlan, instantiateViewportFrame, afterViewportGeometry } from "../src/layout-phase2b/viewport-plan.js"
import { planInput, sharedView, runGeometryFeasibility } from "./fixtures/layout-phase2b/cp1-cases.mjs"

test("CP1: viewport plan locks order, environments, tolerance and digest", () => {
  const input = planInput()
  const plan = createViewportPlan(input)
  assert.deepEqual(plan.order, ["narrow", "wide"])
  assert.match(plan.digest, /^sha256:[0-9a-f]{64}$/)
  assert.match(plan.toleranceDigest, /^sha256:[0-9a-f]{64}$/)
  assert.equal(Object.isFrozen(plan.environments[0].viewportLu), true)
  assert.equal(Object.isFrozen(plan.toleranceProfile.maxToleranceLuByRelation), true)
  input.environments[0].viewportLu.inline = 999
  assert.equal(plan.environments[0].viewportLu.inline, 320)
  assert.equal(createViewportPlan(planInput()).digest, plan.digest)
  const reordered = planInput()
  reordered.environments.reverse()
  assert.equal(createViewportPlan(reordered).digest, plan.digest)
  assert.throws(() => { plan.order.reverse() }, TypeError)
})

const invalidPlans = {
  "wrong version": p => { p.version = "ViewportPlanV2" },
  "empty order": p => { p.order = [] },
  "array named property": p => { p.order.extra = "wide" },
  "sparse order": p => { delete p.order[0] },
  "duplicate order": p => { p.order[1] = p.order[0] },
  "sparse environments": p => { delete p.environments[0] },
  "missing environment": p => { p.environments.pop() },
  "extra environment": p => { p.environments.push({ ...p.environments[0], id: "extra" }) },
  "duplicate environment": p => { p.environments[1].id = "narrow" },
  "zero width": p => { p.environments[0].viewportLu.inline = 0 },
  "fractional height": p => { p.environments[0].viewportLu.block = 2.5 },
  "invalid DPR": p => { p.environments[0].dpr = 0 },
  "nonidentity DPR": p => { p.environments[0].dpr = 2 },
  "nonidentity units": p => { p.environments[0].pixelsPerLu = 2 },
  "wrong target": p => { p.environments[0].target = "native" },
  "invalid tolerance": p => { p.toleranceProfile.maxToleranceLuByRelation.gap = -1 },
  "missing tolerances": p => { delete p.toleranceProfile },
  "nonpositive frame": p => { p.frame.insetInlineStartLu = 1000 },
  "wrong frame kind": p => { p.frame.kind = "arbitrary-code" },
  "unexpected key": p => { p.override = true },
  "nonplain record": p => { p.environments[0] = new Date() },
  "accessor": p => { Object.defineProperty(p.frame, "nodeId", { get() { throw Error("must not execute") } }) },
}
for (const [name, mutate] of Object.entries(invalidPlans)) {
  test("CP1 fail-closed: " + name, () => {
    const p = planInput()
    mutate(p)
    assert.throws(() => createViewportPlan(p), /viewport-plan:/)
  })
}

test("CP1: frame instantiation is independent, frozen, and never overrides authored width", async () => {
  const plan = createViewportPlan(planInput()), shared = sharedView()
  const original = structuredClone(shared)
  const narrow = instantiateViewportFrame({ plan, view: shared, environmentId: "narrow" })
  const wide = instantiateViewportFrame({ plan, view: shared, environmentId: "wide" })
  assert.equal(narrow.layoutView.candidates[0].nodes[0].size.inline.value.valueLu, 288)
  assert.equal(wide.layoutView.candidates[0].nodes[0].size.inline.value.valueLu, 768)
  assert.notEqual(narrow.layoutView.candidates[0], wide.layoutView.candidates[0])
  assert.deepEqual(shared, original)
  assert.equal(narrow.binding.patchable, false)
  assert.equal(narrow.binding.planDigest, plan.digest)
  assert.equal(narrow.visual, null)
  assert.equal(await afterViewportGeometry({ environmentId: "narrow", geometry: null }), null)
  assert.throws(() => { narrow.layoutView.candidates[0].nodes[0].size.inline.value.valueLu = 100 }, TypeError)
  assert.throws(() => instantiateViewportFrame({ plan, view: shared, environmentId: "missing" }), /viewport-plan:/)
  const explicit = structuredClone(shared)
  explicit.candidates[0].nodes[0].size.inline = { state: "explicit", value: { kind: "fixed", valueLu: 100 } }
  assert.throws(() => instantiateViewportFrame({ plan, view: explicit, environmentId: "narrow" }), /authored-inline/)
  assert.equal(explicit.candidates[0].nodes[0].size.inline.value.valueLu, 100)
  assert.throws(() => instantiateViewportFrame({ plan: structuredClone(plan), view: shared, environmentId: "narrow" }), /uncertified/)
  const inferred = structuredClone(shared)
  inferred.candidates[0].nodes[0].size.inline = { state: "inferred", value: { kind: "fixed", valueLu: 100 }, evidence: ["test:authored"] }
  assert.throws(() => instantiateViewportFrame({ plan, view: inferred, environmentId: "narrow" }), /authored-inline/)
})

test("CP1 hard gate: real Chromium C-L2a swap and P-dual-fit, shared IR L0 admitted", { timeout: 120000 }, async () => {
  const browser = await chromium.launch({ headless: true })
  try {
    const evidence = await runGeometryFeasibility(browser)
    console.log("CP1_CHROMIUM_EVIDENCE " + JSON.stringify(evidence))
    assert.deepEqual(evidence.rows.map(r => [r.weight, r.environmentId, r.status]), [
      [3, "narrow", "pass"], [3, "wide", "violated"],
      [0.1, "narrow", "violated"], [0.1, "wide", "pass"],
      [0.4, "narrow", "pass"], [0.4, "wide", "pass"],
    ])
    for (const row of evidence.rows) {
      assert.equal(row.stage, "runtime", JSON.stringify(row))
      assert.equal(row.preflight, "static-pass")
      assert.equal(row.grounded, "resolved")
      assert.equal(row.declaration, "pass")
      assert.equal(row.artifact, "pass")
      assert.equal(row.rootInlineLu, row.environmentId === "narrow" ? 288 : 768)
      assert.equal(row.visual, null)
    }
    assert.equal(evidence.l0.length, 4)
    assert.ok(evidence.l0.every(r => r.ok === true), JSON.stringify(evidence.l0))
    assert.ok(evidence.frameGuards.every(r => !r.ok && r.rule === "R1"), JSON.stringify(evidence.frameGuards))
    assert.equal(evidence.apiRequests, 0)
  } finally {
    await browser.close()
  }
})
