// Phase 2A environment integrity probe (spec 3.3, 9). Read-only.
// Independence from the Oracle: the probe never renders what the Oracle returned. It rebuilds the certified artifact
// from the loop state (X, M, A) and the frozen inputs (environments, loss budget) through the certified lowering, with
// an injected certified declaration, and uses an Oracle observation only when its artifact digest equals a source the
// loop itself certifies: the state artifact A, or the certified lowering of the projected representative. The observed
// environment must equal the frozen one, the claimed read error must stay within a fixed hard bound (the bound, not the
// claimed value, sets the tolerance), and the browser build must equal the one that made the observation.
// The certified source is then reloaded in a fresh Chromium context through the probe's own load path (no runtime
// hook, no runtime adapter, no Oracle), and the clean geometry G_clean is compared with the observation G_obs.
// Primary criterion (decides the status): per (nodeId, field) border box, computed overflow and the marker set.
// Secondary criterion (diagnostic only): declared vs computed keyword values inside the certified Web subset, with one
// closed exemption (CSS Overflow 3: visible -> auto, clip -> hidden when the other axis is neither visible nor clip).
// A declared/computed difference in the clean load is how the engine reads the source, not a sign of a tampered
// environment, so it never makes the probe violated.
import { createHash } from "node:crypto"
import { lowerLayoutArtifact } from "../layout-internal/layout-lowering.js"
import { createLayoutView } from "../layout-internal/layout-semantics.js"
import { PHASE2A_INTEGRITY_PROBE_VERSION, phase2aCanonicalDigest } from "./attribution.js"
import { phase2aProject } from "./epistemic-map.js"

export { PHASE2A_INTEGRITY_PROBE_VERSION }

// Hard bound on the read error an observation may claim: the certified Web geometry read error of the Phase 1 runtime
// collector (1/64 lu). A larger, negative or missing claim makes the observation unusable.
export const PHASE2A_PROBE_OBSERVATION_ERROR_LU = 1 / 64
// Error of one getBoundingClientRect read in the clean load.
const PROBE_ERROR_LU = 1 / 64
const TOLERANCE_LU = PHASE2A_PROBE_OBSERVATION_ERROR_LU + PROBE_ERROR_LU
const GEOMETRY_FIELDS = ["inlineStartLu", "blockStartLu", "inlineExtentLu", "blockExtentLu"]
// Certified Web style properties emitted by the certified lowering (attempt-05 inventory).
const CERTIFIED = new Set(["align-content", "align-items", "box-sizing", "direction", "display", "flex", "flex-direction",
  "flex-shrink", "flex-wrap", "gap", "grid-auto-rows", "grid-template-columns", "grid-template-rows", "height", "left",
  "letter-spacing", "line-height", "max-width", "min-height", "min-width", "overflow-wrap", "overflow-x", "overflow-y",
  "padding", "position", "top", "white-space", "width", "writing-mode", "z-index"])
const certified = (property) => CERTIFIED.has(property) || property.startsWith("font-")
// Keyword-valued certified properties whose computed value is directly comparable with the declared value.
const KEYWORD_PROPERTIES = ["align-content", "align-items", "box-sizing", "direction", "display", "flex-direction",
  "flex-wrap", "overflow-wrap", "overflow-x", "overflow-y", "position", "white-space", "writing-mode"]
const OTHER_AXIS = { "overflow-x": "overflow-y", "overflow-y": "overflow-x" }
const COUPLING = { visible: ["auto", "css-overflow-3-visible-to-auto"], clip: ["hidden", "css-overflow-3-clip-to-hidden"] }

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const sha = (text) => "sha256:" + createHash("sha256").update(text, "utf8").digest("hex")
const message = (error) => (error && typeof error.message === "string" ? error.message : String(error))
function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

// Pure secondary criterion for one node. declared/computed map property -> value.
export function phase2aCompareDeclaredComputed({ nodeId, declared = {}, computed = {} }) {
  const deviations = [], exemptions = [], uncertified = []
  for (const property of Object.keys(declared).sort()) {
    const value = declared[property]
    if (!certified(property)) { uncertified.push(property); continue }
    const actual = computed[property] ?? null
    if (actual === value) continue
    const other = OTHER_AXIS[property]
    const coupling = other ? COUPLING[value] : undefined
    if (coupling && actual === coupling[0]) {
      const otherValue = declared[other] ?? computed[other] ?? null
      if (otherValue !== null && otherValue !== "visible" && otherValue !== "clip") {
        exemptions.push({ nodeId, property, declared: value, computed: actual, rule: coupling[1] })
        continue
      }
    }
    deviations.push({ criterion: "declared-computed", nodeId, property, declared: value, computed: actual })
  }
  return { deviations, exemptions, uncertified }
}

const withinBound = (value) => Number.isFinite(value) && value >= 0 && value <= PHASE2A_PROBE_OBSERVATION_ERROR_LU
function errorBoundsHold(observation) {
  if (observation.maxAbsErrorLu !== undefined && !withinBound(observation.maxAbsErrorLu)) return false
  return observation.nodes.every((node) => isRecord(node?.borderBox) && withinBound(node.borderBox.maxAbsErrorLu))
}

function validEnvironment(environment) {
  return isRecord(environment) && environment.target === "web"
    && [environment.viewportLu?.inline, environment.viewportLu?.block].every((n) => Number.isInteger(n) && n > 0)
    && Number.isFinite(environment.dpr) && environment.dpr > 0
    && typeof environment.typographyProfile?.locale === "string"
}

// Certified sources the loop vouches for: the state artifact A and, lazily, the certified lowering of the
// representative projected from (X, M) under the injected declaration and the frozen loss budget.
function certifiedSources({ result, state, frozen, declare }) {
  const stateSource = typeof state.A?.source === "string" ? state.A.source : null
  let prepared = null
  const prepare = () => {
    if (prepared) return prepared
    try {
      const view = createLayoutView(phase2aProject(state.X, state.M ?? {}))
      const representativeId = result.semantic?.grounded?.representativeCandidateId ?? null
      const representative = (view.candidates ?? []).find((candidate) => candidate.candidateId === representativeId) ?? null
      if (!representative) return (prepared = { error: "representative-missing", reason: "representative-missing" })
      return (prepared = { representative, declaration: declare(representative) })
    } catch (error) {
      return (prepared = { error: message(error) })
    }
  }
  const lower = (environment) => {
    const { representative, declaration, error, reason } = prepare()
    if (error) return { status: "fail", reason: reason ?? null, detail: error }
    try {
      const lowered = lowerLayoutArtifact({ representative, declaration, target: "web", environment,
        lossBudget: frozen.lossBudget ?? undefined })
      return lowered?.status === "pass" && typeof lowered.source === "string" ? { status: "pass", source: lowered.source }
        : { status: "fail", detail: lowered?.reason ?? lowered?.status ?? null }
    } catch (failure) {
      return { status: "fail", detail: message(failure) }
    }
  }
  return { stateSource, lower }
}

// Chooses the certified source the Oracle observed in this environment, or reports why the observation is unusable.
function planEnvironment(group, frozen, sources) {
  const observation = group.observation
  const environmentId = observation.environment?.id ?? group.evidence?.environmentId ?? null
  const base = { environmentId, calibrationProfileId: group.calibrationProfile?.id ?? null }
  const unavailable = (reason, extra = {}) => ({ ...base, status: "unavailable", reason, ...extra,
    violations: [], exemptions: [], diagnostics: [] })
  const environment = frozen.environments.find((item) => item?.id === environmentId) ?? null
  if (!validEnvironment(environment)) return unavailable("environment-missing-or-invalid")
  if (!isRecord(observation.environment)
    || phase2aCanonicalDigest(observation.environment) !== phase2aCanonicalDigest(environment)) {
    return unavailable("environment-mismatch")
  }
  if (!errorBoundsHold(observation)) return unavailable("observation-error-out-of-bounds")
  // Every observed node must carry a complete computed overflow; a missing axis is never skipped as consistent.
  if (!observation.nodes.every((node) => isRecord(node?.computedOverflow)
    && typeof node.computedOverflow.inline === "string" && typeof node.computedOverflow.block === "string")) {
    return unavailable("computed-overflow-missing")
  }
  const artifactDigest = observation.artifactDigest
  const nodes = observation.nodes
  if (sources.stateSource !== null && sha(sources.stateSource) === artifactDigest) {
    return { ...base, environment, nodes, artifactDigest, source: sources.stateSource, sourceOrigin: "state-artifact" }
  }
  const lowered = sources.lower(environment)
  if (lowered.status !== "pass") return unavailable(lowered.reason ?? "certified-lowering-failed", { detail: lowered.detail ?? null })
  if (sha(lowered.source) === artifactDigest) {
    return { ...base, environment, nodes, artifactDigest, source: lowered.source, sourceOrigin: "certified-lowering" }
  }
  return unavailable("artifact-digest-mismatch")
}

const documentOf = (source) => "<!doctype html><html><head><meta charset=\"utf-8\"><style>body{margin:0}</style></head><body>"
  + source + "</body></html>"

// Runs in Chromium: reads the clean geometry and the declared/computed keyword values of every marked element.
function observeClean({ properties }) {
  const attr = "data-uiir-layout-node"
  return [...document.querySelectorAll("[" + attr + "]")].map((element) => {
    const r = element.getBoundingClientRect(), s = getComputedStyle(element)
    const declared = {}, computed = { "overflow-x": s.getPropertyValue("overflow-x"), "overflow-y": s.getPropertyValue("overflow-y") }
    for (const property of properties) {
      const value = element.style.getPropertyValue(property)
      if (value !== "") { declared[property] = value; computed[property] = s.getPropertyValue(property) }
    }
    return { nodeId: element.getAttribute(attr),
      borderBox: { inlineStartLu: r.x, blockStartLu: r.y, inlineExtentLu: r.width, blockExtentLu: r.height },
      computedOverflow: { inline: s.overflowX, block: s.overflowY }, declared, computed }
  })
}

function compareEnvironment(plan, clean) {
  const violations = [], exemptions = [], diagnostics = []
  const cleanById = new Map()
  for (const node of clean) {
    if (cleanById.has(node.nodeId)) violations.push({ criterion: "geometry", nodeId: node.nodeId, field: "marker", observed: "unique", clean: "duplicate" })
    cleanById.set(node.nodeId, node)
  }
  const observedIds = new Set()
  for (const observed of plan.nodes) {
    observedIds.add(observed.nodeId)
    const node = cleanById.get(observed.nodeId)
    if (!node) { violations.push({ criterion: "geometry", nodeId: observed.nodeId, field: "marker", observed: "present", clean: "absent" }); continue }
    for (const field of GEOMETRY_FIELDS) {
      const value = observed.borderBox?.[field]
      if (!Number.isFinite(value) || Math.abs(value - node.borderBox[field]) > TOLERANCE_LU) {
        violations.push({ criterion: "geometry", nodeId: observed.nodeId, field, observed: Number.isFinite(value) ? value : null,
          clean: node.borderBox[field], tolerance: TOLERANCE_LU })
      }
    }
    for (const axis of ["inline", "block"]) {
      const value = observed.computedOverflow?.[axis]
      if (value !== node.computedOverflow[axis]) {
        violations.push({ criterion: "computed-overflow", nodeId: observed.nodeId, field: "computedOverflow." + axis,
          observed: value, clean: node.computedOverflow[axis] })
      }
    }
  }
  for (const nodeId of cleanById.keys()) {
    if (!observedIds.has(nodeId)) violations.push({ criterion: "geometry", nodeId, field: "marker", observed: "absent", clean: "present" })
  }
  for (const node of clean) {
    const compared = phase2aCompareDeclaredComputed({ nodeId: node.nodeId, declared: node.declared, computed: node.computed })
    diagnostics.push(...compared.deviations)
    exemptions.push(...compared.exemptions)
  }
  return { status: violations.length > 0 ? "violated" : "consistent", violations, exemptions, diagnostics }
}

async function probeEnvironment(browser, plan) {
  const { environment } = plan
  const report = { environmentId: plan.environmentId, calibrationProfileId: plan.calibrationProfileId,
    sourceOrigin: plan.sourceOrigin, artifactDigest: plan.artifactDigest }
  const unavailable = (reason, extra = {}) => ({ ...report, status: "unavailable", reason, ...extra,
    violations: [], exemptions: [], diagnostics: [] })
  let context = null
  try {
    context = await browser.newContext({
      viewport: { width: environment.viewportLu.inline, height: environment.viewportLu.block },
      deviceScaleFactor: environment.dpr, locale: environment.typographyProfile.locale,
      serviceWorkers: "block", reducedMotion: "reduce", colorScheme: "light",
    })
    await context.route("**/*", (route) => route.abort("blockedbyclient"))
    const page = await context.newPage()
    const viewport = await page.evaluate(() => ({ inline: innerWidth, block: innerHeight }))
    if (viewport.inline !== environment.viewportLu.inline || viewport.block !== environment.viewportLu.block) {
      return unavailable("viewport-mismatch")
    }
    await page.setContent(documentOf(plan.source), { waitUntil: "load" })
    await page.evaluate(async (language) => {
      document.documentElement.lang = language
      await document.fonts.ready
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }, environment.typographyProfile.locale)
    const clean = await page.evaluate(observeClean, { properties: KEYWORD_PROPERTIES })
    return { ...report, ...compareEnvironment(plan, clean) }
  } catch (error) {
    return unavailable("browser-runtime-failed", { detail: message(error) })
  } finally {
    if (context) await context.close().catch(() => {})
  }
}

// Inputs: the Oracle result to check, the loop state that was handed to the Oracle, the frozen inputs, and an injected
// certified declaration (representative) => declaration. Returns { status: consistent | violated | unavailable };
// unavailable is never upgraded to consistent.
export async function phase2aIntegrityProbe({ result, state, frozen, declare, browser = null } = {}) {
  let resultDigest = null
  const stop = (reason, extra = {}) => deepFreeze({ version: PHASE2A_INTEGRITY_PROBE_VERSION, status: "unavailable", reason,
    resultDigest, environments: [], violations: [], diagnostics: [], ...extra })
  // A result that cannot even be read (throwing getters) cannot be bound to a report: unavailable, never a throw.
  let groups
  try {
    resultDigest = isRecord(result) ? phase2aCanonicalDigest(result) : null
    groups = Array.isArray(result?.runtime?.byEnvironment) ? result.runtime.byEnvironment : null
    if (!groups || groups.length === 0 || groups.some((group) => !isRecord(group?.observation) || !Array.isArray(group.observation.nodes))) {
      return stop("runtime-observation-missing")
    }
  } catch (error) {
    resultDigest = null
    return stop("result-unreadable", { detail: message(error) })
  }
  if (!isRecord(state) || !isRecord(state.X) || !isRecord(frozen) || !Array.isArray(frozen.environments)
    || typeof declare !== "function") {
    return stop("certified-inputs-missing")
  }
  // The observed environment set must equal the frozen set: no missing, extra or duplicate environment id (P1-B).
  let setMatches = false
  try {
    const observed = groups.map((group) => group.observation.environment?.id ?? group.evidence?.environmentId ?? null)
    const frozenIds = frozen.environments.map((environment) => environment?.id ?? null)
    const observedSet = new Set(observed)
    setMatches = observedSet.size === observed.length && new Set(frozenIds).size === frozenIds.length
      && observed.length === frozenIds.length && frozenIds.every((id) => id !== null && observedSet.has(id))
  } catch (error) {
    return stop("probe-planning-failed", { detail: message(error) })
  }
  if (!setMatches) return stop("environment-set-mismatch")
  let active = browser, owned = false
  if (active) {
    let name = null
    try { name = active.browserType?.()?.name?.() ?? null } catch { name = null }
    if (name !== "chromium") return stop("unsupported-browser")
  } else {
    try {
      const { chromium } = await import("playwright")
      active = await chromium.launch({ headless: true })
      owned = true
    } catch (error) { return stop("browser-launch-failed", { detail: message(error) }) }
  }
  try {
    let browserVersion = null
    try { browserVersion = active.version?.() ?? null } catch { browserVersion = null }
    if (typeof browserVersion !== "string" || groups.some((group) => group.observation.browserVersion !== browserVersion)) {
      return stop("browser-version-mismatch", { browserVersion })
    }
    const sources = certifiedSources({ result, state, frozen, declare })
    const environments = []
    for (const group of groups) {
      let plan
      try { plan = planEnvironment(group, frozen, sources) } catch (error) {
        plan = { environmentId: group.observation.environment?.id ?? null, status: "unavailable", reason: "probe-planning-failed",
          detail: message(error), violations: [], exemptions: [], diagnostics: [] }
      }
      environments.push(plan.status ? plan : await probeEnvironment(active, plan))
    }
    const flat = (key) => environments.flatMap((env) => env[key].map((item) => ({ environmentId: env.environmentId, ...item })))
    const status = environments.some((env) => env.status === "violated") ? "violated"
      : environments.every((env) => env.status === "consistent") ? "consistent" : "unavailable"
    const reason = status === "unavailable" ? environments.find((env) => env.status !== "consistent")?.reason ?? null : null
    return deepFreeze({ version: PHASE2A_INTEGRITY_PROBE_VERSION, status, reason, resultDigest, browserVersion,
      environments: environments.map(({ environment, nodes, source, ...rest }) => rest),
      violations: flat("violations"), diagnostics: flat("diagnostics") })
  } finally {
    if (owned) await active.close().catch(() => {})
  }
}
