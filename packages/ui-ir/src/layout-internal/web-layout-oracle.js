import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { auditLayoutArtifact } from "./layout-artifact-audit.js"
import { evaluateLayoutCandidate, deriveLayoutObligations } from "./layout-semantics.js"
import { findLayoutMeasurement, validateLayoutMeasurementPacks } from "./layout-measurements.js"
import { describeLayoutTextContent } from "./layout-lowering.js"
import { collectWebGeometry } from "./web-geometry-adapter.js"
import { buildLayoutRelations } from "./web-layout-relations.js"

const hash = text => "sha256:" + createHash("sha256").update(text, "utf8").digest("hex")
const digest = value => hash(JSON.stringify(value))
const finite = n => typeof n === "number" && Number.isFinite(n) && n >= 0
const halfStep = 0.0000005
const freeze = value => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}
const stopped = (status, reason) => freeze({ status, reason, assertions: [] })

export function judgeLayoutRelation(residual, epsilon, mode) {
  if (!Number.isFinite(residual) || !finite(epsilon)) return "inconclusive"
  if (mode === "equal") return Math.abs(residual) <= epsilon ? "pass" : "violated"
  if (mode === "strict") return residual - epsilon > 0 ? "pass"
    : residual + epsilon <= 0 ? "violated" : "inconclusive"
  if (mode === "non-strict") return residual - epsilon >= 0 ? "pass"
    : residual + epsilon < 0 ? "violated" : "inconclusive"
  return "inconclusive"
}

function checkBindings(input, observation, profile) {
  const { environment, representative, lowering, declaration } = input
  if (observation.version !== "uiir.layout.geometry.v1" || observation.kind !== "runtime-geometry"
    || !Array.isArray(observation.nodes)) return "invalid-geometry-observation"
  const traceIds = (lowering.traceMap ?? []).map(item => item.nodeId)
  const observedIds = observation.nodes.map(item => item?.nodeId)
  if (observedIds.length !== traceIds.length || new Set(observedIds).size !== observedIds.length
    || traceIds.some(id => !observedIds.includes(id))) return "geometry-node-set-mismatch"
  for (const item of observation.nodes) {
    const box = item?.borderBox
    if (!box || !["inlineStartLu", "blockStartLu", "inlineExtentLu", "blockExtentLu", "maxAbsErrorLu"].every(key => Number.isFinite(box[key]))) return "geometry-node-box-missing"
  }
  if (!profile || profile.status !== "available") return "calibration-missing-or-unavailable"
  if (profile.version !== "uiir.layout.geometry.calibration.v1"
    || profile.source?.kind !== "independent-calibration" || !profile.source.caseIds?.length) return "invalid-calibration-origin"
  const sourceHash = hash(lowering.source), traceHash = digest(lowering.traceMap), envHash = digest(environment)
  if (observation.artifactDigest !== sourceHash || observation.traceManifestDigest !== traceHash
    || observation.environmentDigest !== envHash || digest(observation.environment) !== envHash
    || observation.binding?.representativeDigest !== digest(representative)
    || observation.binding?.declarationDigest !== digest(declaration)) return "geometry-input-binding-mismatch"
  const build = hash(readFileSync(new URL("./web-geometry-adapter.js", import.meta.url), "utf8"))
  if (!observation.browserEnvironment || !profile.browserEnvironment
    || observation.browserEnvironment.declaredDpr !== environment.dpr
    || profile.browserEnvironment.declaredDpr !== environment.dpr
    || observation.browserEnvironment.observedDpr !== profile.browserEnvironment.observedDpr
    || observation.browserEnvironment.maxAbsDprRepresentationError !== profile.browserEnvironment.maxAbsDprRepresentationError
    || observation.browserEnvironment.declaredPixelsPerLu !== environment.pixelsPerLu
    || profile.browserEnvironment.declaredPixelsPerLu !== environment.pixelsPerLu) return "browser-environment-observation-mismatch"
  if (observation.binding?.adapterBuild !== build || profile.binding?.adapterBuild !== build
    || observation.adapterVersion !== profile.adapterVersion
    || observation.browserVersion !== profile.browserVersion
    || profile.binding?.browserVersion !== observation.browserVersion
    || profile.environmentDigest !== envHash || profile.binding?.environmentDigest !== envHash) {
    return "calibration-environment-or-build-mismatch"
  }
  if (profile.id !== digest({
    adapterBuild: profile.binding.adapterBuild,
    environmentDigest: envHash,
    browserVersion: profile.browserVersion,
    browserEnvironment: profile.browserEnvironment,
    source: profile.source,
    relations: profile.relations,
  })) return "calibration-profile-mutated"
  return null
}

function effectiveCandidate(input) {
  const candidate = structuredClone(input.representative)
  if (input.declaration.status !== "degraded") return candidate
  // This is the only certified Phase 1 degradation. Re-ground all dependent allocations.
  const decisions = input.declaration.evaluations ?? [input.declaration]
  const approved = decisions.filter(d => d.status === "degraded")
  if (!approved.length || approved.some(d => d.loweringRule !== "restricted-layout-no-gap-v1")) return null
  const linear = candidate.nodes.filter(n => n.primitive?.value?.kind === "Linear")
  if (linear.length !== 1) return null
  linear[0].gap = { ...linear[0].gap, value: 0 }
  return candidate
}

function validateMeasurements(input, candidate) {
  const validated = validateLayoutMeasurementPacks(input.measurementPacks ?? [])
  if (!validated.valid) return { issue: "invalid-measurement-packs" }
  const pack = validated.packs.find(p => p.environment.id === input.environment.id)
  if (pack) {
    const packEnv = { ...pack.environment, adapterVersion: input.environment.adapterVersion }
    if (digest(packEnv) !== digest(input.environment)) return { issue: "measurement-environment-mismatch" }
    if (pack.source.kind === "probe" && pack.samples.length > 0) {
      if (typeof pack.source.browserVersion !== "string" || !pack.source.browserVersion
        || !pack.source.browserEnvironment) return { issue: "measurement-browser-provenance-missing" }
      if (pack.source.browserVersion !== input.observation.browserVersion) {
        return { issue: "measurement-browser-build-mismatch" }
      }
      if (JSON.stringify(pack.source.browserEnvironment) !== JSON.stringify(input.observation.browserEnvironment)) {
        return { issue: "measurement-browser-environment-mismatch" }
      }
    }
    for (const sample of pack.samples) {
      const node = candidate.nodes.find(n => n.nodeId === sample.nodeId)
      if (!node) return { issue: "measurement-node-mismatch" }
      if (node.content !== undefined) {
        const text = describeLayoutTextContent(node)
        if (text.status !== "available" || text.contentDigest !== sample.contentDigest
          || text.styleDigest !== sample.styleDigest) return { issue: "measurement-content-or-style-mismatch" }
      }
    }
  }
  return { pack: pack ?? { environment: input.environment, samples: [] } }
}

export function compareWebLayoutGeometry(input) {
  const observation = input.observation
  if (!observation || observation.status === "unavailable") return stopped("unavailable", "runtime-geometry-unavailable")
  if (observation.status !== "available") return stopped("inconclusive", "runtime-geometry-incomplete")
  let bindingIssue
  try { bindingIssue = checkBindings(input, observation, input.calibrationProfile) }
  catch { return stopped("inconclusive", "invalid-runtime-binding") }
  if (bindingIssue) return stopped("inconclusive", bindingIssue)
  const audit = auditLayoutArtifact({ ...input, target: "web" })
  if (audit.status !== "pass") return stopped("inconclusive", "artifact-no-longer-audited")
  const candidate = effectiveCandidate(input)
  if (!candidate) return stopped("inconclusive", "degradation-not-instantiated")
  const measured = validateMeasurements(input, candidate)
  if (measured.issue) return stopped("inconclusive", measured.issue)
  const effective = evaluateLayoutCandidate(candidate, input.environment, measured.pack)
  if (effective.status !== "feasible") return stopped("inconclusive", "grounded-obligations-incomplete:" + effective.reason)
  const originalObligations = deriveLayoutObligations(
    { candidates: [input.representative] }, input.representative.candidateId, input.environment,
  )
  const obligations = [...effective.obligations, ...(input.additionalObligations ?? [])]
  const relations = buildLayoutRelations({
    candidate, semantic: effective, measurementPack: measured.pack,
    environment: input.environment, observation, obligations,
  })
  const assertions = [], coverage = new Set()
  // Tight equalities are evaluated first; successful exact boundary relations can discharge
  // only their matching non-strict boundary inequality.
  const ordered = [...relations].sort((a, b) => Number(b.mode === "equal") - Number(a.mode === "equal"))
  for (const relation of ordered) {
    if (relation.status) { assertions.push(relation); continue }
    const calibration = input.calibrationProfile.relations[relation.kind]
    if (!calibration || !finite(calibration.residualEnvelopeLu) || !finite(calibration.maxToleranceLu)) {
      assertions.push({ ...relation, status: "inconclusive", reason: "relation-calibration-missing" })
      continue
    }
    if (!relation.errors.every(finite) || !Number.isFinite(relation.residual)) {
      assertions.push({ ...relation, status: "inconclusive", reason: "relation-observation-incomplete" })
      continue
    }
    const epsilon = calibration.residualEnvelopeLu
      + relation.errors.reduce((sum, uncertainty) => sum + uncertainty + halfStep, 0)
    if (epsilon > calibration.maxToleranceLu) {
      assertions.push({ ...relation, epsilonLu: epsilon, status: "inconclusive", reason: "maximum-tolerance-exceeded" })
      continue
    }
    let status = judgeLayoutRelation(relation.residual, epsilon, relation.mode)
    const deduplicated = status === "inconclusive" && relation.mode === "non-strict"
      && relation.coveredBy && coverage.has(relation.coveredBy)
    if (deduplicated) status = "pass"
    if (status === "pass" && relation.mode === "equal") for (const key of relation.covers ?? []) coverage.add(key)
    assertions.push({ ...relation, status, epsilonLu: epsilon,
      ...(deduplicated ? { boundaryCoveredBy: relation.coveredBy } : {}) })
  }
  const status = assertions.some(a => a.status === "violated") ? "violated"
    : assertions.some(a => a.status !== "pass") || !assertions.length ? "inconclusive"
      : input.declaration.status === "degraded" ? "degraded-verified" : "pass"
  return freeze({ status, assertions, effective, originalObligations, effectiveObligations: obligations,
    losses: structuredClone(input.lowering.losses ?? []),
    cumulativeLosses: structuredClone(input.lowering.cumulativeLosses ?? []),
    evidence: { target: "web", environmentId: input.environment.id,
      artifactDigest: observation.artifactDigest, calibrationId: input.calibrationProfile.id },
  })
}

export function createWebGeometryAdapter(options) {
  return {
    runtime: async input => {
      const full = { ...input, target: "web", environment: options.environment, lossBudget: options.lossBudget }
      const observation = await collectWebGeometry(full, options)
      return compareWebLayoutGeometry({ ...full, observation, calibrationProfile: options.calibrationProfile })
    },
  }
}
