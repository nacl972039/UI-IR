import { extractUiIrFromCode } from "./code-extractor.js"
import { projectUiIrWithEvidence, inspectUiIrArtifact } from "./evidence.js"
import { summarizeUiIrChannelsV1 } from "./semantic.js"
import { verifyUiIrProjectionV1 } from "./validation-v1.js"

const CHANNELS = [
  "intent",
  "structure",
  "tokens",
  "content",
  "assets",
  "behavior",
  "provenance",
  "lossBudget",
]

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function canonical(value) {
  if (Array.isArray(value)) return value.map((entry) => canonical(entry))
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
}

function equal(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right))
}

function walkNodes(node, out = []) {
  if (!isRecord(node)) return out
  out.push(node)
  for (const child of Array.isArray(node.children) ? node.children : []) walkNodes(child, out)
  for (const values of Object.values(node.slots || {})) {
    for (const child of Array.isArray(values) ? values : []) walkNodes(child, out)
  }
  return out
}

function nodeShape(node) {
  if (!isRecord(node)) return null
  return {
    id: node.id == null ? null : String(node.id),
    kind: node.kind || node.type || null,
    legacyType: node.legacyType || null,
    containerKind: node.containerKind || null,
    component: node.component || null,
    contentKind: node.contentKind || null,
    assetKind: node.assetKind || null,
    source: node.source == null ? null : String(node.source),
    text: node.text == null ? null : String(node.text),
    props: clone(node.props || {}),
    layout: clone(node.layout || {}),
    typography: clone(node.typography || {}),
    children: (Array.isArray(node.children) ? node.children : []).map(nodeShape),
    slots: Object.fromEntries(Object.keys(node.slots || {}).sort().map((name) => [
      name,
      (Array.isArray(node.slots[name]) ? node.slots[name] : []).map(nodeShape),
    ])),
  }
}

function structureShape(document) {
  return nodeShape(document?.screen)
}

function contentShape(document) {
  return walkNodes(document?.screen)
    .filter((node) => node.kind === "Content" || node.type === "Text" || node.contentKind)
    .map((node) => ({ id: node.id == null ? null : String(node.id), text: String(node.text ?? node.props?.content ?? "") }))
}

function assetsShape(document) {
  const nodes = walkNodes(document?.screen)
    .filter((node) => node.kind === "Asset" || node.type === "Image" || node.assetKind)
    .map((node) => ({ id: node.id == null ? null : String(node.id), assetKind: node.assetKind || node.type || "asset", source: String(node.source ?? node.props?.src ?? node.props?.source ?? "") }))
  const declared = (Array.isArray(document?.assets) ? document.assets : []).map((asset, index) => ({
    id: asset?.id == null ? "asset[" + index + "]" : String(asset.id),
    assetKind: asset?.assetKind || asset?.kind || "asset",
    source: String(asset?.source ?? asset?.src ?? ""),
  }))
  return nodes.length ? nodes : declared
}

function behaviorShape(document) {
  return {
    states: clone(Array.isArray(document?.states) ? document.states : []),
    events: clone(Array.isArray(document?.events) ? document.events : []),
    transitions: clone(Array.isArray(document?.transitions) ? document.transitions : []),
    bindings: clone(Array.isArray(document?.bindings) ? document.bindings : []),
  }
}

function summarize(document) {
  const channels = summarizeUiIrChannelsV1(document)
  const activeChannels = Object.fromEntries(CHANNELS.map((channel) => [channel, Boolean(channels[channel] || (channel === "behavior" && ["state", "events", "transitions", "bindings"].some((name) => channels[name])))]))
  const behaviorChannels = ["state", "events", "transitions", "bindings"]
  const behaviorActive = Boolean(activeChannels.behavior)
  for (const channel of behaviorChannels) {
    activeChannels[channel] = behaviorActive && channels[channel]
  }
  return {
    intent: clone(document?.intent || document?.extensions?.intent || { goal: null, constraints: [] }),
    structure: structureShape(document),
    tokens: clone(document?.tokens || {}),
    content: contentShape(document),
    assets: assetsShape(document),
    behavior: behaviorShape(document),
    provenance: clone(document?.provenance || {}),
    lossBudget: clone(document?.lossBudget || { allowed: [], records: [] }),
    active: activeChannels,
  }
}

function allowedLoss(document, channel) {
  const allowed = Array.isArray(document?.lossBudget?.allowed) ? document.lossBudget.allowed : []
  return allowed.some((entry) => {
    if (typeof entry === "string") return entry === channel || entry.startsWith(channel + ".")
    if (!isRecord(entry)) return false
    return entry.channel === channel || entry.field === channel || String(entry.path || "").startsWith(channel + ".") || String(entry.path || "").includes("." + channel)
  })
}

function semanticallyEqual(channel, source, extracted) {
  if (channel === "provenance") {
    const sourceValue = source || {}
    const extractedValue = extracted || {}
    return Object.entries(sourceValue).every(([key, value]) => equal(extractedValue[key], value))
  }
  if (channel === "lossBudget") {
    const sourceAllowed = Array.isArray(source?.allowed) ? source.allowed : []
    const extractedAllowed = Array.isArray(extracted?.allowed) ? extracted.allowed : []
    const sourceRecords = Array.isArray(source?.records) ? source.records : []
    const extractedRecords = Array.isArray(extracted?.records) ? extracted.records : []
    return sourceAllowed.every((entry) => extractedAllowed.some((candidate) => equal(candidate, entry))) && sourceRecords.every((entry) => extractedRecords.some((candidate) => equal(candidate, entry)))
  }
  return equal(source, extracted)
}

function buildChannelDelta(sourceChannels, extractedChannels, verification) {
  const delta = {}
  const missingChannels = []
  const changedChannels = []

  for (const channel of [...CHANNELS, "slots", "accessibility", "responsive"]) {
    const source = sourceChannels[channel]
    const extracted = extractedChannels[channel]
    const result = verification?.channels?.[channel]
    const behaviorResults = channel === "behavior"
      ? ["state", "events", "transitions", "bindings"].map((name) => verification?.channels?.[name]).filter(Boolean)
      : []
    const semanticMatch = semanticallyEqual(channel, source, extracted)
    let status = semanticMatch ? "retained" : "unknown"
    let reason = semanticMatch ? null : "extracted channel is not canonically equivalent to the source channel"

    if (behaviorResults.some((entry) => entry.status === "lost") || result?.status === "lost") {
      status = "lost"
      reason = behaviorResults.find((entry) => entry.status === "lost")?.evidence?.find((entry) => entry.status === "lost")?.evidence?.artifact || result?.evidence?.find((entry) => entry.status === "lost")?.evidence?.artifact || "projection evidence reports channel loss"
    } else if (behaviorResults.some((entry) => entry.status === "unknown" || entry.status === "unobserved") || result?.status === "unknown" || result?.status === "unobserved") {
      status = result?.status || (behaviorResults.some((entry) => entry.status === "unobserved") ? "unobserved" : "unknown")
      if (behaviorResults.some((entry) => entry.status === "unknown")) status = "unknown"
      if (behaviorResults.some((entry) => entry.status === "unobserved")) status = "unobserved"
      if (!behaviorResults.length && result) status = result.status
      reason = "projection evidence is " + status
    } else if (!semanticMatch) {
      // Extraction disagreement is an explicit semantic loss for observable
      // channels. Behavior is intentionally conservative because ordinary
      // HTML cannot recover event/state graphs without runtime evidence.
      status = channel === "behavior" || channel === "provenance" ? "unknown" : "lost"
      reason = channel === "behavior"
        ? "behavior cannot be recovered from this artifact by the current extractor"
        : "extracted channel is not canonically equivalent to the source channel"
    }

    const active = Boolean(sourceChannels.active?.[channel] || result)
    if (active && status !== "retained") {
      if (status === "lost") missingChannels.push(channel)
      changedChannels.push(channel)
    }
    delta[channel] = {
      status,
      active,
      source: clone(source),
      extracted: clone(extracted),
      allowed: status === "lost" ? allowedLoss(sourceChannels.document, channel) : false,
      reason,
    }
  }

  delta.missingChannels = [...new Set(missingChannels)]
  delta.changedChannels = [...new Set(changedChannels)]
  return delta
}

function explicitLossChannels(verification) {
  return [...new Set((verification?.losses || [])
    .filter((loss) => loss?.severity === "critical")
    .map((loss) => String(loss.field || ""))
    .filter(Boolean))]
}

function calculateEquivalence(sourceChannels, channelDelta, verification) {
  if (verification?.declarationVerdict === "fail" || verification?.artifactVerdict === "fail" || verification?.runtimeVerdict?.status === "fail" || Number(verification?.criticalLossCount || 0) > 0) return "failed"

  const approvedLosses = (verification?.losses || []).filter((loss) => loss?.severity === "critical" && loss.allowed)
  const explicitChannels = explicitLossChannels(verification)
  const deltaLosses = Object.entries(channelDelta)
    .filter(([channel, value]) => CHANNELS.includes(channel) && value.active && value.status === "lost")
    .map(([channel]) => channel)
  const unapprovedDeltaLoss = deltaLosses.some((channel) => !allowedLoss(sourceChannels.document, channel))
  if (unapprovedDeltaLoss) return "failed"
  const allLossesApproved = [...new Set([...explicitChannels, ...deltaLosses])].every((channel) => allowedLoss(sourceChannels.document, channel) || approvedLosses.some((loss) => loss.field === channel || String(loss.path || "").includes("." + channel)))
  if (approvedLosses.length > 0 || (deltaLosses.length > 0 && allLossesApproved)) return "partial"

  const hasUnknown = Object.entries(channelDelta).some(([channel, value]) => CHANNELS.includes(channel) && value.active && ["unknown", "unobserved"].includes(value.status))
  const behaviorActive = Boolean(sourceChannels.active?.behavior)
  const behaviorRuntimeChannels = ["state", "events", "transitions", "bindings"]
  const behaviorRuntimeComplete = behaviorRuntimeChannels
    .filter((channel) => sourceChannels.active?.[channel])
    .every((channel) => verification?.runtimeVerdict?.channels?.[channel] === "pass" || verification?.runtimeVerdict?.channels?.[channel]?.status === "pass")
  if (behaviorActive && !behaviorRuntimeComplete) return "inconclusive"
  if (hasUnknown || verification?.runtimeVerdict?.status === "unavailable" || verification?.verdict === "inconclusive") return "inconclusive"

  return "lossless"
}

export async function roundTripUiIrV1(document, target, options = {}) {
  const platform = String(target || "")
  const generated = projectUiIrWithEvidence(document, platform, {
    capabilityContract: options.capabilityContract,
    traceable: options.traceable,
  })
  const artifact = options.projectedCode == null ? generated.artifact : String(options.projectedCode)
  let evidenceMap = generated.evidenceMap
  if (options.projectedCode != null) {
    const inspected = inspectUiIrArtifact(document, artifact, platform, generated.capabilityContract)
    evidenceMap = { version: "1", target: platform, entries: inspected.entries }
  }

  const extractedDocument = extractUiIrFromCode(artifact, platform, { name: options.name || document?.name })
  const sourceChannels = summarize(document)
  const extractedChannels = summarize(extractedDocument)
  sourceChannels.document = document
  extractedChannels.document = extractedDocument
  const verification = await verifyUiIrProjectionV1({
    document,
    target: platform,
    projection: {
      artifact,
      capabilityContract: generated.capabilityContract,
      evidenceMap,
    },
    observation: options.observation,
  }, { requiredRuntimeChannels: options.requiredRuntimeChannels || [] })
  const channelDelta = buildChannelDelta(sourceChannels, extractedChannels, verification)
  const equivalence = calculateEquivalence(sourceChannels, channelDelta, verification)

  delete sourceChannels.document
  delete extractedChannels.document
  delete sourceChannels.active
  delete extractedChannels.active
  return {
    target: platform,
    artifact,
    evidenceMap,
    extractedDocument,
    sourceChannels,
    extractedChannels,
    channelDelta,
    verification,
    equivalence,
  }
}
