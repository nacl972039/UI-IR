// Phase 2A Oracle adapter layer (spec 9, CP3 fix 3 / P1-C). It submits exactly the Harness artifact state.A (or, when A
// is unset, the certified lowering of the projected state) to the frozen Phase 1 pipeline: verifyLayoutProjection with
// the frozen artifact audit and the frozen Web runtime adapters. It never reads fixture answers; fixture-derived inputs
// (capabilityInput, measurement queries) are injected by the caller. The frozen verdict is returned unchanged, plus the
// lowering that was submitted, so the loop can bind the result to A by digest. This file is separate from the integrity
// probe on purpose: the probe must stay independent of the runtime adapters and the Oracle.
import { verifyLayoutProjection } from "../layout-internal/layout-verification.js"
import { lowerLayoutArtifact } from "../layout-internal/layout-lowering.js"
import { auditLayoutArtifact } from "../layout-internal/layout-artifact-audit.js"
import { createLayoutView } from "../layout-internal/layout-semantics.js"
import { probeLayoutMeasurements } from "../layout-internal/web-measurement-adapter.js"
import { calibrateWebGeometry, collectWebGeometry } from "../layout-internal/web-geometry-adapter.js"
import { compareWebLayoutGeometry } from "../layout-internal/web-layout-oracle.js"
import { phase2aProject } from "./epistemic-map.js"

export const PHASE2A_ORACLE_ADAPTER_VERSION = "phase2a-oracle-adapter-v1"
const MAX_ABS_ERROR_LU = 1 / 64
const MULTI_ENV_HALT = "edited-artifact-multi-environment"
const calibrations = new WeakMap()

function calibrationFor(browser, environment, caps) {
  let cache = calibrations.get(browser)
  if (!cache) { cache = new Map(); calibrations.set(browser, cache) }
  const key = JSON.stringify({ environment, caps: caps ?? null })
  if (!cache.has(key)) {
    cache.set(key, calibrateWebGeometry(environment, { browser, maxAbsErrorLu: MAX_ABS_ERROR_LU, maxToleranceLuByRelation: caps }))
  }
  return cache.get(key)
}

// Returns oracle({ state }) for phase2aRunLoop. Without a browser the runtime stage is unavailable (inconclusive).
export function phase2aCreateOracle({ frozen, capabilityInput, target = "web", browser = null, queries = [] } = {}) {
  if (typeof capabilityInput !== "function") throw new TypeError("phase2aCreateOracle needs an injected capabilityInput")
  const environments = frozen?.environments
  if (!Array.isArray(environments) || !environments[0]) throw new TypeError("phase2aCreateOracle needs frozen environments")
  const first = environments[0]
  const lossBudget = frozen.lossBudget ?? undefined
  const caps = frozen.toleranceProfile?.maxToleranceLuByRelation
  return async ({ state }) => {
    const view = createLayoutView(phase2aProject(state.X, state.M ?? {}))
    const artifact = typeof state.A?.source === "string" ? state.A : null
    let submitted = null
    let edited = false
    let multiEnvHalt = false
    const adapters = {
      capabilityInput: (representative) => capabilityInput(representative, target),
      // The certified lowering supplies the trace and obligations; only its source is replaced by A when A is set.
      lower: (args) => {
        const certified = lowerLayoutArtifact({ ...args, environment: first, lossBudget })
        if (certified.status !== "pass" || !artifact) { submitted = certified; return certified }
        edited = artifact.source !== certified.source
        submitted = { ...certified, source: artifact.source }
        return submitted
      },
      // An edited A is one artifact for one environment. With several frozen environments the other environments would
      // observe unedited code, so the gate is decided here, before the frozen audit runs.
      audit: (args) => {
        if (edited && environments.length > 1) {
          multiEnvHalt = true
          return { status: "unavailable", reason: MULTI_ENV_HALT }
        }
        return auditLayoutArtifact({ ...args, environment: first, lossBudget })
      },
    }
    if (browser && Array.isArray(queries) && queries.length > 0) {
      adapters.probeMeasurements = (layoutView) => probeLayoutMeasurements(layoutView,
        { browser, requests: queries, maxAbsErrorLu: MAX_ABS_ERROR_LU })
    }
    if (target === "web" && browser) {
      adapters.runtime = async (args) => {
        const byEnvironment = []
        for (const environment of environments) {
          const local = { ...args, target: "web", environment, lossBudget }
          if (environment.id !== first.id) {
            local.lowering = lowerLayoutArtifact(local)
            const audited = auditLayoutArtifact(local)
            if (audited.status !== "pass") return { status: "inconclusive", reason: "environment-artifact-audit-failed", audit: audited }
          }
          const calibrationProfile = await calibrationFor(browser, environment, caps)
          const observation = await collectWebGeometry(local, { browser, maxAbsErrorLu: MAX_ABS_ERROR_LU })
          const compared = compareWebLayoutGeometry({ ...local, observation, calibrationProfile })
          byEnvironment.push({ ...compared, observation, calibrationProfile })
        }
        const worst = byEnvironment.find((item) => item.status === "violated")
          ?? byEnvironment.find((item) => !["pass", "degraded-verified"].includes(item.status)) ?? byEnvironment[0]
        return { ...worst, byEnvironment }
      }
    }
    const result = await verifyLayoutProjection(view, adapters,
      { target, ...(frozen.measurementPacks ? { measurementPacks: frozen.measurementPacks } : {}) })
    // verifyLayoutProjection reports every audit failure as artifact-audit-failed; this gate is the reason it stopped.
    if (multiEnvHalt) return { ...result, runtime: { status: "unavailable", reason: MULTI_ENV_HALT },
      ...(submitted ? { lowering: submitted } : {}),
      adapter: { version: PHASE2A_ORACLE_ADAPTER_VERSION, submitted: "state-artifact" } }
    return { ...result, ...(submitted ? { lowering: submitted } : {}),
      adapter: { version: PHASE2A_ORACLE_ADAPTER_VERSION, submitted: artifact ? "state-artifact" : "certified-lowering" } }
  }
}
