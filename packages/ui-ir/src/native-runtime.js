import { createEvidenceRun, createMetricVector } from "./protocol.js"
import { comparePngBuffers } from "./visual-web.js"

export const UI_IR_NATIVE_EVIDENCE_VERSION = "1.0"
export const NATIVE_UI_IR_TARGETS = Object.freeze(["compose", "flutter", "swiftui"])

const EXECUTION_CHANNELS = Object.freeze(["compile", "runtime", "semanticTree", "screenshot"])
const STATUSES = new Set(["pass", "fail", "unavailable"])
const CHANNEL_STATUS_MAP = Object.freeze({ pass: "retained", fail: "lost", unavailable: "unavailable" })

function parseBoolean(value) {
  if (value === true || value === false) return value
  if (typeof value === "string") return value.toLowerCase() === "true" ? true : value.toLowerCase() === "false" ? false : undefined
  return undefined
}

function parseSemanticNodes(input) {
  if (Array.isArray(input)) return input
  if (input && typeof input === "object") {
    if (Array.isArray(input.nodes)) return input.nodes
    if (Array.isArray(input.elements)) return input.elements
    if (input.tree) return parseSemanticNodes(input.tree)
    if (Array.isArray(input.ids)) {
      return input.ids.map((id) => {
        const node = { id: String(id) }
        const maps = { role: input.roles, text: input.texts, enabled: input.enabled, actions: input.actions, label: input.labels, value: input.values, selected: input.selected }
        for (const [field, values] of Object.entries(maps)) {
          if (values && Object.prototype.hasOwnProperty.call(values, id)) node[field] = values[id]
        }
        return node
      })
    }
    if (Array.isArray(input.ids)) {
      return input.ids.map((id) => ({
        id,
        role: input.roles?.[id],
        text: input.texts?.[id],
        enabled: input.enabled?.[id],
        actions: input.actions?.[id],
        label: input.labels?.[id],
        value: input.values?.[id],
        selected: input.selected?.[id],
      })).map((node) => Object.fromEntries(Object.entries(node).filter(([, value]) => value !== undefined)))
    }
    return input.id || input.nodeId ? [input] : []
  }
  if (typeof input !== "string" || !input.trim()) return []
  const text = input.trim()
  try {
    return parseSemanticNodes(JSON.parse(text))
  }
  catch {
    const nodes = []
    const tagPattern = /<([\w.:-]+)\b([^>]*?)(?:\/>|>)/g
    let match
    while ((match = tagPattern.exec(text))) {
      const attributes = {}
      const attributePattern = /([\w:-]+)\s*=\s*["']([^"']*)["']/g
      let attribute
      while ((attribute = attributePattern.exec(match[2]))) attributes[attribute[1]] = attribute[2]
      const id = attributes.id || attributes["resource-id"] || attributes.resourceId || attributes["data-ui-ir-id"] || attributes["content-desc"]
      if (!id) continue
      const rawRole = attributes.role || attributes.class || match[1]
      const role = /(?:^|\.)Button$/i.test(rawRole) ? "button" : /(?:EditText|TextField|Input)/i.test(rawRole) ? "textbox" : rawRole
      nodes.push({
        id,
        role,
        text: attributes.text || attributes["visible-text"] || "",
        enabled: parseBoolean(attributes.enabled),
        actions: attributes.actions
          ? attributes.actions.split(/[\s,|]+/).filter(Boolean)
          : [
            ["clickable", "click"],
            ["focusable", "focus"],
            ["scrollable", "scroll"],
            ["long-clickable", "longClick"],
          ].filter(([attribute]) => parseBoolean(attributes[attribute]) === true).map(([, action]) => action),
        label: attributes.label || attributes["content-desc"] || "",
        value: attributes.value ?? attributes.selected ?? undefined,
        selected: parseBoolean(attributes.selected),
      })
    }
    return nodes
  }
}

function semanticFieldValue(node, field) {
  if (field === "id") return node?.id ?? node?.nodeId ?? node?.resourceId
  if (field === "role") return node?.role ?? node?.type ?? node?.class
  if (field === "text") return node?.text ?? node?.visibleText
  if (field === "enabled") return parseBoolean(node?.enabled)
  if (field === "actions") {
    if (Array.isArray(node?.actions)) return node.actions.map(String)
    return [
      ["clickable", "click"],
      ["focusable", "focus"],
      ["scrollable", "scroll"],
      ["longClickable", "longClick"],
    ].filter(([attribute]) => parseBoolean(node?.[attribute]) === true).map(([, action]) => action)
  }
  if (field === "label") return node?.label ?? node?.accessibilityLabel ?? node?.contentDescription
  if (field === "value") return node?.value
  if (field === "selected") return parseBoolean(node?.selected)
  return undefined
}

export function compareNativeSemanticTree(actualInput, expectedInput) {
  const expectedNodes = parseSemanticNodes(expectedInput)
  const actualNodes = parseSemanticNodes(actualInput)
  if (!expectedNodes.length) return { version: UI_IR_NATIVE_EVIDENCE_VERSION, status: "unavailable", reason: "semantic expectations were not supplied", failures: [] }
  if (!actualNodes.length) return { version: UI_IR_NATIVE_EVIDENCE_VERSION, status: "unavailable", reason: "semantic tree observation was not supplied", failures: [] }
  const actualById = new Map(actualNodes.map((node) => [String(semanticFieldValue(node, "id") ?? ""), node]))
  const failures = []
  for (const expected of expectedNodes) {
    const id = semanticFieldValue(expected, "id")
    const actual = actualById.get(String(id ?? ""))
    if (!actual) {
      failures.push({ id: id ?? null, field: "id", reason: "required node is missing" })
      continue
    }
    for (const field of ["role", "text", "enabled", "actions", "label", "value", "selected"]) {
      if (!(field in expected)) continue
      const expectedValue = semanticFieldValue(expected, field)
      const actualValue = semanticFieldValue(actual, field)
      if (field === "actions") {
        const missing = (Array.isArray(expectedValue) ? expectedValue : []).filter((action) => !actualValue.includes(action))
        if (missing.length) failures.push({ id, field, expected: expectedValue, actual: actualValue, missing })
      }
      else if (expectedValue !== actualValue) failures.push({ id, field, expected: expectedValue, actual: actualValue })
    }
  }
  return { version: UI_IR_NATIVE_EVIDENCE_VERSION, status: failures.length ? "fail" : "pass", failures, checkedNodes: expectedNodes.length }
}

export function compareNativeScreenshot(actualInput, expectedInput, options = {}) {
  if (actualInput == null || expectedInput == null) return { version: UI_IR_NATIVE_EVIDENCE_VERSION, status: "unavailable", reason: "actual or reference screenshot is missing" }
  const comparison = comparePngBuffers(actualInput, expectedInput, options)
  return { ...comparison, version: UI_IR_NATIVE_EVIDENCE_VERSION }
}

function status(value) {
  const candidate = value && typeof value === "object" ? value.status : value
  return STATUSES.has(candidate) ? candidate : "unavailable"
}

function channelStatus(value) {
  return CHANNEL_STATUS_MAP[status(value)] || "unknown"
}

function validDigest(value) {
  return typeof value === "string" && /^fnv1a32-[0-9a-f]{8}$/.test(value)
}

function observationReason(observation) {
  if (observation?.reason) return String(observation.reason)
  if (observation?.status === "fail") return "native runtime evidence failed"
  if (observation?.status === "unavailable") return "native runtime evidence is unavailable"
  return undefined
}

function observationDigest(observation) {
  return observation?.environmentDigest || observation?.evidence?.environmentDigest || null
}

function observationVisual(observation) {
  return observation?.visual || observation?.visualComparison || observation?.screenshotEvidence || observation?.evidence?.visual || observation?.evidence?.visualComparison || {}
}

function observationScenarios(observation) {
  if (Array.isArray(observation?.scenarios)) return observation.scenarios
  if (Array.isArray(observation?.behavior?.scenarios)) return observation.behavior.scenarios
  if (Array.isArray(observation?.behaviorFixture?.steps)) return observation.behaviorFixture.steps
  return []
}

export function createNativeEvidenceObservation(target, channels = {}, options = {}) {
  const platform = String(target || "")
  if (!NATIVE_UI_IR_TARGETS.includes(platform)) throw new Error("unsupported native target: " + platform)
  const normalized = Object.fromEntries(EXECUTION_CHANNELS.map((channel) => [channel, status(channels[channel])]))
  const losses = []
  for (const channel of EXECUTION_CHANNELS) {
    if (normalized[channel] !== "pass") {
      losses.push({
        path: "runtime." + channel,
        field: channel,
        reason: normalized[channel] === "fail" ? "native " + channel + " evidence failed" : "native " + channel + " toolchain evidence is unavailable",
        severity: normalized[channel] === "fail" ? "critical" : "warn",
        allowed: false,
        source: "native-runtime",
      })
    }
  }
  const strictChecks = options.strict === true
    ? [
      ["semanticTreeComparison", options.semanticComparison],
      ["screenshotComparison", options.visualComparison],
      ["behaviorFixture", options.behaviorFixture],
    ]
    : []
  for (const [field, check] of strictChecks) {
    const checkStatus = status(check)
    if (checkStatus !== "pass") {
      losses.push({
        path: "runtime." + field,
        field,
        reason: checkStatus === "fail" ? "native " + field + " failed" : "native " + field + " evidence is unavailable",
        severity: checkStatus === "fail" ? "critical" : "warn",
        allowed: false,
        source: "native-runtime",
      })
    }
  }
  const targetSpecificRuntimeRetained = losses.length === 0
  return {
    version: UI_IR_NATIVE_EVIDENCE_VERSION,
    target: platform,
    mode: "native-runtime",
    status: targetSpecificRuntimeRetained ? "pass" : losses.some((loss) => loss.severity === "critical") ? "fail" : "unavailable",
    targetSpecificRuntimeRetained,
    channels: normalized,
    losses,
    evidence: {
      source: "native-adapter",
      executionChannels: [...EXECUTION_CHANNELS],
      ...(options.strict ? { strict: true, semanticComparison: options.semanticComparison || null, visualComparison: options.visualComparison || null, behaviorFixture: options.behaviorFixture || null } : {}),
    },
  }
}

export function createNativeEvidenceRun(manifest, observation, options = {}) {
  if (!manifest || typeof manifest !== "object") throw new Error("native evidence manifest is required")
  const normalizedObservation = observation && typeof observation === "object"
    ? observation
    : createNativeEvidenceObservation(manifest.target)
  const target = String(normalizedObservation.target || manifest.target || "")
  if (!NATIVE_UI_IR_TARGETS.includes(target)) throw new Error("unsupported native target: " + target)
  const channels = Object.fromEntries(EXECUTION_CHANNELS.map((channel) => [channel, channelStatus(normalizedObservation.channels?.[channel])]))
  const runtimeStatus = status(normalizedObservation.status)
  const losses = Array.isArray(normalizedObservation.losses) ? normalizedObservation.losses : []
  return createEvidenceRun({
    manifest,
    declarationVerdict: options.declarationVerdict ?? "unknown",
    artifactVerdict: options.artifactVerdict ?? "unknown",
    runtimeVerdict: {
      status: runtimeStatus,
      reason: observationReason(normalizedObservation),
      target,
      mode: normalizedObservation.mode || "native-runtime",
      targetSpecificRuntimeRetained: normalizedObservation.targetSpecificRuntimeRetained === true,
      channels: normalizedObservation.channels || {},
    },
    channels,
    losses,
    evidence: {
      runtime: normalizedObservation,
      visual: observationVisual(normalizedObservation),
      verification: normalizedObservation.semanticComparison ? { semanticTree: normalizedObservation.semanticComparison } : null,
    },
  })
}

export function createNativeMetricVector(evidenceRun, observation = {}) {
  const normalizedObservation = observation && typeof observation === "object" ? observation : {}
  const channels = normalizedObservation.channels || {}
  const digest = observationDigest(normalizedObservation)
  const visual = observationVisual(normalizedObservation)
  const screenshot = status(channels.screenshot)
  const visualStatus = visual.status || screenshot
  const accessibilityStatus = normalizedObservation.accessibility?.status || normalizedObservation.accessibilityStatus || "unavailable"
  const provenanceIntegrity = digest == null ? "unavailable" : validDigest(digest) ? "pass" : "fail"
  return createMetricVector({
    evidenceRun,
    compile: status(channels.compile),
    render: status(channels.runtime),
    scenarioResults: observationScenarios(normalizedObservation),
    visual: {
      status: visualStatus,
      pixelDiffRate: visual.pixelDiffRate,
    },
    accessibility: accessibilityStatus,
    provenanceIntegrity,
  })
}
