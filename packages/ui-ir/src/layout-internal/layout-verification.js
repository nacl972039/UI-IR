import {
  resolveLayoutCapabilities,
  resolveLayoutCapability,
} from "./layout-capabilities.js"
import { validateLayoutMeasurementPacks } from "./layout-measurements.js"
import {
  analyzeLayoutPreflight,
  resolveLayoutCandidates,
} from "./layout-semantics.js"

const TARGETS = new Set(["web", "compose", "swiftui", "flutter"])

function invalidTargetResult() {
  return {
    semantic: { preflight: null, grounded: null },
    declaration: { status: "unsupported", declarationVerdict: "fail", reason: "target-required-or-unsupported" },
    artifact: null,
    runtime: { status: "unavailable", reason: "target-required-or-unsupported" },
    degradation: { status: "not-applicable", losses: [] },
    evidence: { fixtureMeasurementUsedForGroundedResolution: false },
    aggregate: "fail-closed",
  }
}

function stoppedResult(preflight, grounded = null) {
  const semantic = { preflight, grounded }
  const stage = grounded ?? preflight
  return {
    semantic,
    declaration: null,
    artifact: null,
    runtime: { status: "unavailable", reason: "pipeline-stopped-before-runtime" },
    degradation: { status: "not-applicable", losses: [] },
    evidence: { fixtureMeasurementUsedForGroundedResolution: false },
    aggregate: stage.status,
  }
}

function candidateView(view, candidateIds) {
  return {
    ...view,
    candidates: view.candidates.filter((candidate) => candidateIds.includes(candidate.candidateId)),
  }
}

function capabilityDecision(input) {
  if (Array.isArray(input.evaluations)) return resolveLayoutCapabilities(input)
  return resolveLayoutCapability(input)
}

export async function verifyLayoutProjection(view, adapters = {}, options = {}) {
  const target = options.target
  if (!TARGETS.has(target)) return invalidTargetResult()

  const preflight = analyzeLayoutPreflight(view)
  if (preflight.status !== "static-pass") return stoppedResult(preflight)

  let measurementPacks = options.measurementPacks
  if (!measurementPacks && target === "web" && typeof adapters.probeMeasurements === "function") {
    measurementPacks = await adapters.probeMeasurements(view)
  }
  measurementPacks ??= []
  const validatedMeasurements = validateLayoutMeasurementPacks(measurementPacks)
  if (!validatedMeasurements.valid) {
    return stoppedResult(preflight, {
      status: "inconclusive",
      reason: "invalid-measurement-packs",
      issues: validatedMeasurements.issues,
      prunedCandidateIds: [],
    })
  }
  measurementPacks = validatedMeasurements.packs
  const fixtureMeasurementProvided = measurementPacks.some((pack) => pack.source.kind === "fixture")
  const survivors = preflight.survivingCandidateIds
  let grounded

  if (survivors.length === 1 && measurementPacks.length === 0) {
    grounded = {
      status: "resolved",
      representativeCandidateId: survivors[0],
      representative: view.candidates.find((candidate) => candidate.candidateId === survivors[0]),
      feasibleCandidateIds: survivors,
      prunedCandidateIds: [],
      residualAmbiguity: null,
      reason: "single-static-survivor",
    }
  } else {
    const survivorsView = candidateView(view, survivors)
    grounded = resolveLayoutCandidates(survivorsView, measurementPacks, {
      evaluateCandidate: adapters.evaluateCandidate,
    })
  }
  const semantic = { preflight, grounded }
  const evidence = {
    fixtureMeasurementProvided,
    fixtureMeasurementUsedForGroundedResolution: grounded.status === "resolved" && fixtureMeasurementProvided,
  }
  if (grounded.status !== "resolved") {
    return {
      semantic,
      declaration: null,
      artifact: null,
      runtime: { status: "unavailable", reason: "grounded-resolution-did-not-select-representative" },
      degradation: { status: "not-applicable", losses: [] },
      evidence,
      aggregate: grounded.status,
    }
  }

  const representative = grounded.representative
  const capabilityInput = typeof adapters.capabilityInput === "function"
    ? await adapters.capabilityInput(representative, target)
    : null
  if (!capabilityInput) {
    return {
      semantic,
      declaration: { status: "unsupported", declarationVerdict: "fail", reason: "capability-input-missing" },
      artifact: null,
      runtime: { status: "unavailable", reason: "declaration-failed" },
      degradation: { status: "not-applicable", losses: [] },
      evidence,
      aggregate: "fail-closed",
    }
  }
  const declaration = capabilityDecision({ ...capabilityInput, target })
  const degradation = declaration.status === "degraded"
    ? {
      status: "degraded",
      authorization: declaration.declarationVerdict === "pass" ? "approved" : "rejected",
      losses: declaration.losses ?? [],
      reason: declaration.reason,
    }
    : { status: "not-applicable", losses: [] }
  if (declaration.declarationVerdict !== "pass") {
    return {
      semantic,
      declaration,
      artifact: null,
      runtime: { status: "unavailable", reason: "declaration-failed" },
      degradation,
      evidence,
      aggregate: "fail-closed",
    }
  }

  if (typeof adapters.lower !== "function" || typeof adapters.audit !== "function") {
    return {
      semantic,
      declaration,
      artifact: { status: "unavailable", reason: "lowering-or-audit-adapter-missing" },
      runtime: { status: "unavailable", reason: "artifact-stage-incomplete" },
      degradation,
      evidence,
      aggregate: "inconclusive",
    }
  }
  const lowering = await adapters.lower({ representative, declaration, target })
  const artifact = await adapters.audit({ representative, declaration, target, lowering })
  if (artifact.status !== "pass") {
    return {
      semantic,
      declaration,
      artifact,
      runtime: { status: "unavailable", reason: "artifact-audit-failed" },
      degradation,
      evidence,
      aggregate: artifact.status === "violated" || artifact.status === "fail"
        ? "violated"
        : "inconclusive",
    }
  }

  if (target !== "web") {
    return {
      semantic,
      declaration,
      artifact,
      runtime: { status: "unavailable", reason: "native-runtime-adapter-unavailable" },
      degradation,
      evidence,
      aggregate: declaration.status === "degraded"
        ? "degraded-static-pass; runtime=unavailable"
        : "static-pass; runtime=unavailable",
    }
  }
  if (typeof adapters.runtime !== "function") {
    return {
      semantic,
      declaration,
      artifact,
      runtime: { status: "unavailable", reason: "web-runtime-adapter-unavailable" },
      degradation,
      evidence,
      aggregate: "inconclusive",
    }
  }

  const runtimeObservation = await adapters.runtime({
    representative,
    declaration,
    artifact,
    lowering,
    measurementPacks,
  })
  const runtimeStatus = runtimeObservation.status === "pass" && declaration.status === "degraded"
    ? "degraded-verified"
    : runtimeObservation.status
  return {
    semantic,
    declaration,
    artifact,
    runtime: { ...runtimeObservation, status: runtimeStatus },
    degradation,
    evidence,
    aggregate: runtimeStatus === "unavailable" ? "inconclusive" : runtimeStatus,
  }
}
