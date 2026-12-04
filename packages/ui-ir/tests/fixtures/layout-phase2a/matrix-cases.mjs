// Phase 2A Task 9 derived samples. Built in memory from frozen Phase 1 fixtures.
// No file under tests/fixtures/layout-2d is modified. restoredOriginal is diagnostic only.
import { loadLayoutCases } from "../layout-2d/index.mjs"
import { candidate, leaf, fixed, environment, capabilityInput, CAPS } from "../layout-2d/cases.mjs"
import { phase2aInitEpistemicMap, phase2aApplyOverlay, phase2aProject } from "../../../src/layout-phase2a/epistemic-map.js"
import { phase2aCreateOracle } from "../../../src/layout-phase2a/oracle-adapter.js"
import { phase2aRunLoop } from "../../../src/layout-phase2a/loop.js"
import { phase2aScriptedProposer } from "../../../src/layout-phase2a/proposer-contract.js"
import { phase2aIntegrityProbe } from "../../../src/layout-phase2a/integrity-probe.js"
import { phase2aCanonicalDigest } from "../../../src/layout-phase2a/attribution.js"
import { phase2aDigestSourceFiles } from "../../../src/layout-phase2a/guards.js"
import { lowerLayoutArtifact } from "../../../src/layout-internal/layout-lowering.js"
import { createLayoutView } from "../../../src/layout-internal/layout-semantics.js"
import { resolveLayoutCapabilities } from "../../../src/layout-internal/layout-capabilities.js"
import { sourceFiles } from "./guard-views.mjs"

export const PHASE1 = Object.fromEntries(loadLayoutCases().map((fixture) => [fixture.caseId, fixture]))
const digest = phase2aCanonicalDigest
export const SOURCES = phase2aDigestSourceFiles(sourceFiles())
const PROVENANCE = { source: "phase2a-derived", evidence: ["task9:diagnostic"] }
const PROPOSER = { id: "scripted", version: "1", kind: "injected" }

export function frozenOf(fixture) {
  const plain = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))
  return {
    measurementPacks: plain(fixture.input?.measurementPacks ?? null),
    environments: plain(fixture.input.view.environments),
    toleranceProfile: plain(fixture.toleranceProfile ?? { maxToleranceLuByRelation: CAPS }),
    capability: plain(fixture.input?.capability ?? "supported"),
    lossBudget: plain(fixture.input?.lossBudget ?? {}),
    expected: plain(fixture.expected ?? null),
    adapters: [],
  }
}

export function declareFor(fixture) {
  return (representative) => resolveLayoutCapabilities({
    ...capabilityInput(representative, "web", fixture.input?.capability ?? "supported", fixture.input?.lossBudget ?? {}),
    target: "web",
  })
}

function derived(id, baseId, view, extra = {}) {
  const base = PHASE1[baseId]
  return {
    schema: "uiir.layout.phase2a.derived.v1", caseId: id, baseId, derived: true,
    restoredOriginal: extra.restoredOriginal ?? null, artifactEdit: extra.artifactEdit ?? null,
    input: { view, target: "web", capability: "supported", lossBudget: extra.lossBudget ?? base?.input?.lossBudget ?? {},
      measurementPacks: extra.measurementPacks ?? base?.input?.measurementPacks ?? null, queries: extra.queries ?? base?.input?.queries ?? [] },
    toleranceProfile: base?.toleranceProfile ?? { id: "independent-phase1-calibration-v1", maxToleranceLuByRelation: CAPS },
    expected: extra.expected,
  }
}

function overlay(view, paths) {
  const result = phase2aApplyOverlay(phase2aInitEpistemicMap(view), paths.map((path) => ({ path, status: "inferred", provenance: PROVENANCE })))
  if (!result.ok) throw new Error("overlay rejected: " + JSON.stringify(result.issues))
  return result.map
}

function i1View() {
  const view = { environments: [environment()], candidates: [candidate([leaf("a", fixed(40)), leaf("b", fixed(40))],
    { gap: 30, constraints: [{ id: "no", kind: "no-overflow", nodeId: "root" }] })] }
  return view
}

function s1View() {
  const view = i1View()
  // Two distinct authoritative runtime assertions become observable after preflight.
  for (const id of ["end-one", "end-two"]) view.candidates[0].constraints.push({
    id, kind: "alignment", nodeId: "b", targetId: "root", axis: "inline", value: "end",
  })
  return view
}

function anchorView(inline, environments, responsive) {
  const kid = leaf("a", fixed(20), fixed(20))
  kid.anchor = { targetId: "root", edge: "inline-start", insets: { inline, block: 0 } }
  const constraints = [{ id: "an", kind: "anchor", nodeId: "a", targetId: "root", edge: "inline-start", insets: { inline: 0, block: 0 } }]
  if (responsive) constraints.push({ id: "sel", kind: "responsive-selection", variants: ["narrow", "mid", "wide"] })
  return { environments, candidates: [candidate([kid], { kind: "Overlay", ...(responsive ? { responsive } : {}), constraints })] }
}

const VARIANTS = { variants: [{ id: "narrow", minInlineLu: 0, maxInlineLu: 360 }, { id: "mid", minInlineLu: 360, maxInlineLu: 600 },
  { id: "wide", minInlineLu: 600, maxInlineLu: 900, inclusiveMax: true }] }
const THREE = [environment("web", 320), environment("web", 400), environment("web", 800)]

function artifact(id, baseId, edit) {
  return derived(id, baseId, structuredClone(PHASE1[baseId].input.view), { artifactEdit: edit,
    expected: { g2: "artifact", outcome: "repaired-pass", stop: "converged", rounds: 1 } })
}

const ARTIFACTS = [
  artifact("A1", "P1", { from: "gap:0px", to: "gap:8px", property: "gap", restore: "gap:0px" }),
  artifact("A2", "P2", { from: "flex:1 1 0px", to: "flex:2 1 0px", property: "flex", restore: "flex:1 1 0px" }),
  artifact("A3", "P3a", { from: "overflow-x:clip;", to: "", property: "overflow-x", restore: null, insert: "overflow-x:clip" }),
  artifact("A4", "P5", { from: "repeat(2,minmax(0,1fr))", to: "repeat(3,minmax(0,1fr))", property: "grid-template-columns", restore: "grid-template-columns:repeat(2,minmax(0,1fr))" }),
  artifact("A5", "P4", { from: "left:10px", to: "left:40px", property: "left", restore: "left:10px" }),
]
const IR_CASES = [
  derived("I1", "P1", i1View(), { queries: [], restoredOriginal: { path: "candidate-a/root/gap", value: 0 },
    expected: { g2: "preflight", outcome: "repaired-pass", stop: "converged", rounds: 1 } }),
  derived("I2", "P4", anchorView(30, [environment()], null), { restoredOriginal: { path: "candidate-a/a/anchor.insets.inline", value: 0 },
    expected: { g2: "runtime", outcome: "repaired-pass", stop: "converged", rounds: 1, note: "F3 anchor; F4 amendment A1 remains covered by existing unit tests" } }),
  derived("I3", "P7", anchorView(30, THREE, VARIANTS), { restoredOriginal: { path: "candidate-a/a/anchor.insets.inline", value: 0 },
    expected: { g2: "runtime", outcome: "repaired-pass", stop: "converged", rounds: 1, environments: 3 } }),
  derived("S1", "P1", s1View(), { queries: [],
    expected: { g2: "preflight", outcome: "repaired-pass", stop: "converged", rounds: 2 } }),
]
export const phase2aMatrixCases = [...ARTIFACTS, ...IR_CASES]

export function certifiedArtifact(sample, state = null, representativeId = null) {
  const view = state?.X ?? sample.input.view
  const candidates = createLayoutView(phase2aProject(view, state?.M ?? phase2aInitEpistemicMap(view))).candidates
  const representative = representativeId ? candidates.find((item) => item.candidateId === representativeId) : candidates[0]
  const declaration = declareFor(sample)(representative)
  return lowerLayoutArtifact({ representative, declaration, target: "web", environment: view.environments[0], lossBudget: sample.input.lossBudget })
}

export function matrixState(sample) {
  if (sample.artifactEdit) {
    const lowered = certifiedArtifact(sample)
    if (lowered.status !== "pass") throw new Error("certified lowering failed for " + sample.caseId)
    const source = lowered.source.replace(sample.artifactEdit.from, sample.artifactEdit.to)
    if (source === lowered.source) throw new Error("artifact edit missed for " + sample.caseId)
    return { X: structuredClone(sample.input.view), M: phase2aInitEpistemicMap(sample.input.view),
      A: { source, trace: structuredClone(lowered.traceMap) } }
  }
  const paths = ["I1", "S1"].includes(sample.caseId) ? ["candidate-a/root/gap"] : ["candidate-a/a/anchor.insets.inline"]
  if (sample.caseId === "I3") paths.push("candidate-a/@responsive.variants[mid].minInlineLu")
  return { X: structuredClone(sample.input.view), M: overlay(sample.input.view, paths), A: null }
}

function repair(sample) {
  return (ctx) => {
    if (sample.artifactEdit) {
      const slice = ctx.artifactSlice.find((item) => item.property === sample.artifactEdit.property) ?? ctx.artifactSlice[0]
      return [{ patchId: "repair-" + sample.caseId, proposer: PROPOSER, layer: "artifact", rationale: "restore certified declaration",
        basedOn: { resultDigest: ctx.records[0].resultDigest, recordIds: [ctx.records[0].recordId] },
        ops: [{ op: "replace-range", traceRange: slice.traceRange, beforeDigest: digest(slice.text), after: sample.artifactEdit.restore ?? (slice.text.endsWith(";") ? slice.text : slice.text + ";") + sample.artifactEdit.insert }] }]
    }
    // Injectable scripted policy: reads scoped values, never fixture.expected or restoredOriginal.
    const path = ["I1", "S1"].includes(sample.caseId) ? "candidate-a/root/gap" : "candidate-a/a/anchor.insets.inline"
    const after = sample.caseId === "S1" ? (ctx.round === 1 ? 10 : 20) : 0
    return [{ patchId: "repair-" + sample.caseId + "-" + ctx.round, proposer: PROPOSER, layer: "ir-inferred", rationale: "apply scoped scripted layout value",
      basedOn: { resultDigest: ctx.records[0].resultDigest, recordIds: [ctx.records[0].recordId] },
      ops: [{ op: "set", path, beforeDigest: digest(ctx.stateSlice.inferred[path]), after }] }]
  }
}

export async function runPhase2aMatrixCase(sample, { browser }) {
  const state = matrixState(sample)
  const frozen = frozenOf(sample)
  const declare = declareFor(sample)
  const baseOracle = phase2aCreateOracle({ frozen, browser, queries: sample.input.queries ?? [],
    capabilityInput: (representative) => capabilityInput(representative, "web", sample.input.capability, sample.input.lossBudget) })
  const diagnostics = [], evaluations = [], proposals = []
  const oracle = async (args) => {
    try {
      const result = await baseOracle(args)
      evaluations.push({ state: structuredClone(args.state), result: structuredClone(result), round: args.round })
      return result
    }
    catch (error) {
      diagnostics.push({ round: args.round, stack: error.stack ?? String(error) })
      throw error
    }
  }
  const wrapped = phase2aScriptedProposer({ ...PROPOSER, rounds: Array.from({ length: sample.caseId === "S1" ? 2 : 1 }, () => repair(sample)) })
  let calls = 0
  const proposer = { ...wrapped, propose: async (ctx) => {
    calls += 1
    const offered = await wrapped.propose(ctx)
    proposals.push(...JSON.parse(JSON.stringify(offered)))
    return offered
  } }
  const out = await phase2aRunLoop({ state, frozen, sourceDigests: SOURCES, oracle, proposer, declare,
    integrityProbe: (input) => phase2aIntegrityProbe({ ...input, browser }) })
  return { out, proposerCalls: calls, diagnostics, evaluations, proposals }
}
