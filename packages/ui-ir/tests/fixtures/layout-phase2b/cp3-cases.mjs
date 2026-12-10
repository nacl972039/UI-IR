// CP3 fixtures: the unchanged certified per-viewport guards (L0, R2b, state fingerprint) are injected into the Phase 2B
// transaction loop and replay, which import nothing from the Phase 2A directory. Proposers are scripted plain data only.
import { candidate, leaf, fixed, fraction } from "../layout-2d/cases.mjs"
import { overlayMap } from "../layout-phase2a/guard-views.mjs"
import { SOURCES } from "../layout-phase2a/matrix-cases.mjs"
import { phase2aCanonicalDigest as digest } from "../../../src/layout-phase2a/attribution.js"
import { phase2aCheckL0, phase2aCheckR2b, phase2aCreateGuardBaseline, phase2aStateFingerprint } from "../../../src/layout-phase2a/guards.js"
import { CASES, WEIGHT_PATH, planFor, pipelineFor, viewportsFor, applySharedWeight, sharedView } from "./cp2-cases.mjs"

export { CASES, WEIGHT_PATH, planFor, pipelineFor, viewportsFor, applySharedWeight, sharedView }

export const GUARDS = Object.freeze({
  checkL0: phase2aCheckL0, checkR2b: phase2aCheckR2b, fingerprint: phase2aStateFingerprint, sourceDigests: SOURCES,
})

// One shared-IR weight op built only from the loop's frozen proposer context (harness-computed scope and values).
export function weightProposal(context, weight, patchId = "cp3-weight-" + weight) {
  return { patchId, proposer: { id: "cp3-scripted", version: "1", kind: "injected" }, layer: "ir-inferred",
    basedOn: { resultDigest: context.basedOn.resultDigest, recordIds: [...context.basedOn.recordIds] },
    ops: [{ op: "set", path: WEIGHT_PATH, beforeDigest: digest(context.inferred[WEIGHT_PATH]), after: weight }] }
}

// rounds[k] answers round k + 1 with (context) => proposals; past the script it returns []. calls records every call.
export function scriptedProposer(rounds = []) {
  const calls = []
  return { id: "cp3-scripted", version: "1", kind: "injected", calls,
    propose: async context => {
      calls.push(context.round)
      const entry = rounds[context.round - 1]
      return entry === undefined ? [] : entry(context)
    } }
}

// Re-certifies every viewport baseline under an all-explicit epistemic map, so no inferred IR path is reachable.
function explicitOnly(list) {
  return list.map(entry => {
    const state = { ...entry.state, M: overlayMap(entry.state.X, []) }
    return { ...entry, state, baseline: phase2aCreateGuardBaseline({ state, frozen: entry.frozen, sourceDigests: SOURCES }) }
  })
}

// Explicit-write negative: the only repairable field (a's weight) is authored, so the epistemic map marks nothing inferred.
export function explicitViewportsFor(plan, browser) {
  return explicitOnly(viewportsFor(plan, browser))
}

// Frame-constraint negative: an explicit root bound conflicts with the non-patchable wide viewport frame (768 > 500).
export function frameConflictView() {
  const c = candidate([leaf("a", fraction({ weight: 3 }), fixed(20)), leaf("b", fraction(), fixed(20))], {
    gap: 20, constraints: [{ id: "root-range", kind: "size-bounds", nodeId: "root", axis: "inline", minLu: 0, maxLu: 500 }],
  })
  c.nodes[0].size.inline = { state: "unknown" }
  return { candidates: [c], environments: [] }
}

// The real attribution scopes the root locus over its children: with a's weight marked inferred, the frame violation is
// inferred-runtime-defect with irInferred [WEIGHT_PATH], i.e. patchable. The negative is therefore explicit-only: the
// frame bound conflict is the sole violation and no inferred path is reachable, so the loop must block before proposing.
export function frameConflictViewportsFor(plan, browser) {
  return explicitOnly(viewportsFor(plan, browser, frameConflictView()))
}

export function countingViewports(list) {
  const counter = { calls: 0 }
  return { counter, viewports: list.map(v => ({ ...v, oracle: async args => { counter.calls += 1; return v.oracle(args) } })) }
}

// The named viewport's Oracle succeeds okCalls times, then throws the given error on every later call.
export function failingAfter(list, environmentId, okCalls, makeError) {
  return list.map(v => {
    if (v.environmentId !== environmentId) return v
    let calls = 0
    return { ...v, oracle: async args => {
      calls += 1
      if (calls > okCalls) throw makeError()
      return v.oracle(args)
    } }
  })
}
