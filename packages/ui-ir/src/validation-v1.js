import { inspectUiIrArtifact } from "./evidence.js"
import { normalizeCapabilityContract, summarizeUiIrChannelsV1 } from "./semantic.js"

const VERSION = "1"
const CHANNELS = [
  "intent",
  "structure",
  "tokens",
  "content",
  "assets",
  "state",
  "events",
  "transitions",
  "bindings",
  "provenance",
  "lossBudget",
  "slots",
  "accessibility",
  "responsive",
]

const VERDICTS = ["pass", "fail", "inconclusive"]

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function activeChannels(document) {
  const summary = summarizeUiIrChannelsV1(document)
  const channels = CHANNELS.filter((channel) => summary[channel])
  const nodes = []
  const visit = (node) => {
    if (!isRecord(node)) return
    nodes.push(node)
    for (const child of node.children || []) visit(child)
    for (const values of Object.values(node.slots || {})) for (const child of values || []) visit(child)
  }
  visit(document?.screen)
  if (nodes.some((node) => node.slots && Object.values(node.slots).some((values) => Array.isArray(values) && values.length))) channels.push("slots")
  if (nodes.some((node) => isRecord(node.accessibility))) channels.push("accessibility")
  if (nodes.some((node) => isRecord(node.responsive || node.layout?.responsive))) channels.push("responsive")
  return [...new Set(channels)]
}

function allowedLoss(document, path, field) {
  const allowed = Array.isArray(document?.lossBudget?.allowed) ? document.lossBudget.allowed : []
  return allowed.some((item) => {
    if (typeof item === "string") return item === path || item === field
    if (!isRecord(item)) return false
    return item.path === path || item.field === field || item.channel === field
  })
}

function lossFromEntry(entry, document, fallbackReason) {
  const path = entry?.source?.path || "document." + String(entry?.channel || "unknown")
  const field = String(entry?.channel || "unknown")
  const allowed = allowedLoss(document, path, field)
  return {
    path,
    field,
    reason: fallbackReason || (field + " evidence is marked lost"),
    fallback: "preserve the channel or declare an explicit loss budget",
    severity: "critical",
    allowed,
    target: undefined,
  }
}

function declarationCheck(spec, contract) {
  const losses = []
  if (!isRecord(spec?.projection)) losses.push({ path: "projection", field: "projection", reason: "projection object is missing", severity: "critical", allowed: false })
  if (!Object.prototype.hasOwnProperty.call(spec?.projection || {}, "capabilityContract") || !isRecord(spec?.projection?.capabilityContract)) losses.push({ path: "projection.capabilityContract", field: "capabilities", reason: "capability contract is missing or invalid", severity: "critical", allowed: false })
  if (!isRecord(contract)) losses.push({ path: "projection.capabilityContract", field: "capabilities", reason: "capability contract is missing or invalid", severity: "critical", allowed: false })
  if (contract?.version !== VERSION) losses.push({ path: "projection.capabilityContract.version", field: "capabilities", reason: "capability contract version is unsupported", severity: "critical", allowed: false })
  if (contract?.target !== String(spec?.target || "")) losses.push({ path: "projection.capabilityContract.target", field: "capabilities", reason: "capability contract target does not match the requested target", severity: "critical", allowed: false })
  if (!isRecord(contract?.channels)) losses.push({ path: "projection.capabilityContract.channels", field: "capabilities", reason: "capability contract channels are missing or invalid", severity: "critical", allowed: false })
  if (!isRecord(spec?.projection?.evidenceMap) || spec.projection.evidenceMap.version !== VERSION || spec.projection.evidenceMap.target !== String(spec.target || "") || !Array.isArray(spec.projection.evidenceMap.entries)) losses.push({ path: "projection.evidenceMap", field: "provenance", reason: "evidence map is missing, invalid, or target-mismatched", severity: "critical", allowed: false })
  return losses
}

function runtimeCheck(observation, requiredChannels) {
  if (!observation) return { status: "unavailable", reason: "no runtime observation was supplied", channels: {}, losses: [] }
  const status = observation.status === "fail" ? "fail" : observation.status === "pass" ? "pass" : "unavailable"
  const channels = isRecord(observation.channels) ? observation.channels : {}
  const channelValues = Object.values(channels).map((value) => value === "pass" ? "pass" : value === "fail" || value?.status === "fail" ? "fail" : "unavailable")
  const failed = status === "fail" || channelValues.includes("fail")
  const missing = requiredChannels.filter((channel) => channels[channel] !== "pass" && channels[channel]?.status !== "pass")
  const losses = Array.isArray(observation.losses) ? observation.losses : []
  if (failed) return { status: "fail", reason: observation.reason || "runtime observation failed", channels, losses }
  if (status !== "pass" || missing.length > 0 || channelValues.some((value) => value === "unavailable")) return { status: "unavailable", reason: observation.reason || "runtime observation is incomplete", channels, losses }
  return { status: "pass", reason: observation.reason, channels, losses }
}

export async function verifyUiIrProjectionV1(spec, options = {}) {
  const target = String(spec?.target || "")
  const document = spec?.document || {}
  const rawContract = spec?.projection?.capabilityContract ?? document?.capabilities
  const contract = normalizeCapabilityContract(rawContract, target)
  const declarationLosses = declarationCheck(spec, contract)
  const inspected = spec?.projection?.artifact != null
    ? inspectUiIrArtifact(document, String(spec.projection.artifact), target, contract)
    : { entries: [], integrityLosses: [] }
  const active = activeChannels(document)
  const losses = [...declarationLosses]
  const artifactLosses = []
  const channelResults = {}
  const evidenceEntries = Array.isArray(inspected.entries) ? inspected.entries : []

  for (const channel of active) {
    const entries = evidenceEntries.filter((entry) => entry.channel === channel)
    const capability = contract.channels?.[channel]
    const explicitLosses = entries.filter((entry) => entry.status === "lost")
    const unknown = entries.some((entry) => entry.status === "unknown" || entry.status === "unobserved")
    let status = entries.length === 0 ? "unknown" : explicitLosses.length ? "lost" : unknown ? "unknown" : "retained"
    if (capability?.support === "none") status = "lost"
    channelResults[channel] = { status, evidence: entries }
    if (status === "lost") {
      if (explicitLosses.length) {
        for (const entry of explicitLosses) {
          const loss = lossFromEntry(entry, document)
          losses.push(loss)
          artifactLosses.push(loss)
        }
      } else {
        const loss = lossFromEntry({ channel, source: { path: "document." + channel } }, document, "active channel has no declared target capability or artifact evidence")
        losses.push(loss)
        artifactLosses.push(loss)
      }
    }
  }

  for (const integrityLoss of inspected.integrityLosses || []) {
    const loss = { path: integrityLoss.path, field: integrityLoss.field, reason: integrityLoss.reason, severity: "critical", allowed: false }
    losses.push(loss)
    artifactLosses.push(loss)
  }

  const autoRuntimeChannels = active
    .filter((channel) => contract?.channels?.[channel]?.maxVerification === "runtime")
  const requiredRuntimeChannels = [...new Set([...(options.requiredRuntimeChannels || []), ...autoRuntimeChannels])]
  const runtime = runtimeCheck(spec?.observation, requiredRuntimeChannels)
  for (const [channel, result] of Object.entries(channelResults)) {
    const runtimeStatus = runtime.channels?.[channel]
    const runtimePass = runtimeStatus === "pass" || runtimeStatus?.status === "pass"
    const runtimeFail = runtimeStatus === "fail" || runtimeStatus?.status === "fail"
    if (result.status === "unknown" && runtimePass) {
      result.status = "retained"
      result.evidence = [...result.evidence, {
        channel,
        source: { path: "runtime.channels." + channel },
        evidence: { declaration: null, artifact: null, runtime: "workflow" },
        status: "retained",
      }]
    } else if (runtimeFail && result.status !== "lost") {
      result.status = "lost"
    }
  }
  const hasRuntimeFailure = runtime.status === "fail"
  const hasChannelFail = Object.entries(runtime.channels || {}).some(([, value]) => value === "fail" || value?.status === "fail")
  if (hasRuntimeFailure || hasChannelFail) {
    for (const runtimeLoss of runtime.losses || []) {
      const loss = { path: runtimeLoss.path || "runtime", field: runtimeLoss.field || "runtime", reason: runtimeLoss.reason || "runtime verification failed", severity: runtimeLoss.status === "unknown" || runtimeLoss.status === "unobserved" ? "warn" : "critical", allowed: allowedLoss(document, runtimeLoss.path || "runtime", runtimeLoss.field || "runtime") }
      losses.push(loss)
    }
    if (!(runtime.losses || []).length) losses.push({ path: "runtime", field: "runtime", reason: runtime.reason || "runtime verification failed", severity: "critical", allowed: false })
  } else if (runtime.status === "unavailable") {
    for (const runtimeLoss of runtime.losses || []) {
      const loss = { path: runtimeLoss.path || "runtime", field: runtimeLoss.field || "runtime", reason: runtimeLoss.reason || "runtime observation is unavailable", severity: "warn", allowed: allowedLoss(document, runtimeLoss.path || "runtime", runtimeLoss.field || "runtime") }
      losses.push(loss)
    }
    if (!(runtime.losses || []).length) losses.push({ path: "runtime", field: "runtime", reason: runtime.reason || "runtime observation is unavailable", severity: "warn", allowed: false })
  }

  const declarationVerdict = declarationLosses.length ? "fail" : "pass"
  const artifactCritical = artifactLosses.some((loss) => loss.severity === "critical" && !loss.allowed)
  const artifactVerdict = artifactCritical ? "fail" : "pass"
  const unapprovedCriticalLossCount = losses.filter((loss) => loss.severity === "critical" && !loss.allowed).length
  const hasUnknown = Object.values(channelResults).some((result) => result.status === "unknown" || result.status === "unobserved")
  let verdict = "pass"
  if (declarationVerdict === "fail" || artifactVerdict === "fail" || hasRuntimeFailure || unapprovedCriticalLossCount > 0) verdict = "fail"
  else if (hasUnknown || runtime.status === "unavailable") verdict = "inconclusive"
  if (!VERDICTS.includes(verdict)) verdict = "inconclusive"

  return {
    version: VERSION,
    target,
    declarationVerdict,
    artifactVerdict,
    runtimeVerdict: runtime,
    evidenceStatus: verdict === "pass" ? "complete" : verdict === "fail" ? "invalid" : "partial",
    channels: channelResults,
    losses,
    criticalLossCount: unapprovedCriticalLossCount,
    verdict,
  }
}

export const UI_IR_VALIDATION_V1_VERSION = VERSION
