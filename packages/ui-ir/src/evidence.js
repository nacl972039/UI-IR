import { projectUiIr } from "./projectors.js"
import { renderTraceableWebHtml } from "./research-export.js"
import { normalizeCapabilityContract, summarizeUiIrChannelsV1, collectUiIrNodes } from "./semantic.js"

const CHANNELS = ["intent", "structure", "tokens", "content", "assets", "state", "events", "transitions", "bindings", "provenance", "lossBudget", "slots", "accessibility", "responsive"]
const STATUSES = ["retained", "lost", "unknown", "unobserved"]
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const textFor = (node) => String(node?.props?.content ?? node?.props?.label ?? node?.text ?? "")
const sourceFor = (node) => String(node?.source ?? node?.props?.src ?? node?.props?.source ?? "")

function visibleHtml(artifact) {
  return String(artifact || "").replace(/<!--[\s\S]*?-->/g, "").replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<style\b[\s\S]*?<\/style>/gi, "")
}

function htmlIds(html) {
  return [...html.matchAll(/data-ui-ir-id\s*=\s*["']([^"']+)["']/gi)].map((match) => String(match[1]))
}

function readTraceDocument(artifact) {
  const match = String(artifact || "").match(/<script\b[^>]*data-ui-ir-manifest\s*=\s*["']0\.1["'][^>]*>([\s\S]*?)<\/script>/i)
  if (!match) return null
  try { return JSON.parse(match[1].trim())?.document || null } catch { return null }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map((entry) => canonical(entry))
  if (!record(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
}

function equivalent(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right))
}

function nodeRegion(html, id) {
  const escaped = String(id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const marker = new RegExp('data-ui-ir-id\\s*=\\s*["\\\']' + escaped + '["\\\']', "i")
  const match = marker.exec(html)
  if (!match) return ""
  const start = html.lastIndexOf("<", match.index)
  const rest = html.slice(match.index + match[0].length)
  const next = rest.search(/data-ui-ir-id\s*=\s*["']/i)
  return html.slice(Math.max(0, start), next < 0 ? html.length : match.index + match[0].length + next)
}

function namedSlotEntries(node) {
  return Object.entries(node?.slots || {}).flatMap(([slotName, values]) => (
    (Array.isArray(values) ? values : [])
      .filter((child) => child?.id != null)
      .map((child) => ({ id: String(child.id), slotName }))
  ))
}

function makeEntry(channel, source, status, artifact, kind, declaration = null) {
  return { channel, source, artifact: artifact ? { locator: artifact.locator, kind } : undefined, evidence: { declaration, artifact: artifact?.evidence || null, runtime: null }, status: STATUSES.includes(status) ? status : "unknown" }
}

function inspectEntries(document, artifact, target, contract) {
  const entries = []
  const web = target === "web"
  const visible = web ? visibleHtml(artifact) : ""
  const nodes = collectUiIrNodes(document?.screen)
  const expected = nodes.map(({ node, path }) => ({ node, path, id: node.id == null ? null : String(node.id) })).filter((item) => item.id)
  const ids = web ? htmlIds(visible) : []
  const duplicates = new Set(ids.filter((id, i) => ids.indexOf(id) !== i))
  const expectedIds = new Set(expected.map((item) => item.id))
  const extras = ids.filter((id) => !expectedIds.has(id))
  const declaration = (channel) => contract?.channels?.[channel] ? "capability-contract" : null
  const traceDocument = web ? readTraceDocument(artifact) : null
  for (const { node, path, id } of expected) {
    // Slot descendants are represented by the slots channel. Do not
    // double-count omitted slot content as unrelated structure/content loss.
    if (path.includes(".slots.")) continue
    const source = { path, id }
    if (!web) {
      const text = textFor(node)
      entries.push(makeEntry("structure", source, "unknown", { locator: text ? 'text="' + text + '"' : "ui-ir-id:" + id }, text ? "text-search" : "marker", declaration("structure")))
      if (text) entries.push(makeEntry("content", source, "unknown", { locator: 'text="' + text + '"' }, "text-search", declaration("content")))
      continue
    }
    const locator = '[data-ui-ir-id="' + id.replace(/"/g, '\\"') + '"]'
    const region = nodeRegion(visible, id)
    const structureStatus = region && !duplicates.has(id) && extras.length === 0 ? "retained" : "lost"
    entries.push(makeEntry("structure", source, structureStatus, { locator, evidence: region ? 'data-ui-ir-id="' + id + '"' : null }, "css", declaration("structure")))
    const text = textFor(node)
    if (text) entries.push(makeEntry("content", source, region && region.replace(/<[^>]+>/g, "").includes(text) ? "retained" : "lost", { locator, evidence: region && region.includes(text) ? text : null }, "css-text", declaration("content")))
    const src = sourceFor(node)
    if (src) entries.push(makeEntry("assets", source, region && region.includes(src) ? "retained" : "lost", { locator: locator + " img[src=\"" + src + "\"]", evidence: region && region.includes(src) ? src : null }, "css", declaration("assets")))
    if (node.slots && Object.values(node.slots).some((items) => Array.isArray(items) && items.length)) {
      const slotChildren = namedSlotEntries(node)
      const retained = slotChildren.length > 0 && slotChildren.every(({ id: slotId, slotName }) => {
        const slotRegion = nodeRegion(visible, slotId)
        const marker = slotRegion.match(/\bdata-ui-ir-slot\s*=\s*["']([^"']+)["']/i)
        return ids.filter((id) => id === slotId).length === 1 && marker?.[1] === slotName
      })
      entries.push(makeEntry("slots", source, retained ? "retained" : "lost", { locator, evidence: retained ? "named-slot-children" : null }, "css", declaration("slots")))
    }
  }
  if (web) {
    for (const [index, asset] of (Array.isArray(document?.assets) ? document.assets : []).entries()) {
      const source = String(asset?.source ?? asset?.src ?? "")
      if (!source) continue
      const retained = visible.includes(source)
      entries.push(makeEntry("assets", { path: "assets[" + index + "]", id: asset?.id == null ? undefined : String(asset.id) }, retained ? "retained" : "lost", { locator: "asset[src=\"" + source + "\"]", evidence: retained ? source : null }, "asset-source", declaration("assets")))
    }
  }
  // A valid inline trace manifest is artifact-level evidence for semantic
  // channels that are not directly observable in the rendered DOM. Keep
  // behavior/provenance/token declarations from being downgraded to unknown,
  // while runtime verification remains a separate layer.
  if (traceDocument) {
    for (const channel of ["intent", "tokens", "provenance", "lossBudget", "state", "events", "transitions", "bindings"]) {
      if (entries.some((entry) => entry.channel === channel)) continue
      const sourceValue = channel === "state" ? document?.states : channel === "events" ? document?.events : channel === "transitions" ? document?.transitions : channel === "bindings" ? document?.bindings : document?.[channel]
      const tracedValue = channel === "state" ? traceDocument?.states : channel === "events" ? traceDocument?.events : channel === "transitions" ? traceDocument?.transitions : channel === "bindings" ? traceDocument?.bindings : traceDocument?.[channel]
      const activeValue = channel === "intent" ? Boolean(sourceValue?.goal != null || sourceValue?.constraints?.length) : channel === "tokens" ? Boolean(sourceValue && Object.keys(sourceValue).length) : channel === "provenance" ? Boolean(sourceValue && Object.keys(sourceValue).length) : channel === "lossBudget" ? Boolean(sourceValue && (sourceValue.allowed?.length || sourceValue.records?.length)) : Array.isArray(sourceValue) && sourceValue.length > 0
      if (activeValue && contract?.channels?.[channel] && equivalent(sourceValue, tracedValue)) {
        entries.push(makeEntry(channel, { path: "document." + channel }, "retained", { locator: 'script[data-ui-ir-manifest="0.1"]', evidence: "trace-manifest" }, "manifest", declaration(channel)))
      }
    }
  }
  const summary = summarizeUiIrChannelsV1(document)
  const active = { intent: summary.intent, structure: summary.structure, tokens: summary.tokens, content: summary.content, assets: summary.assets, provenance: summary.provenance, lossBudget: summary.lossBudget, state: Boolean(document.states?.length), events: Boolean(document.events?.length), transitions: Boolean(document.transitions?.length), bindings: Boolean(document.bindings?.length), slots: entries.some((item) => item.channel === "slots"), accessibility: nodes.some(({ node }) => record(node.accessibility)), responsive: nodes.some(({ node }) => record(node.responsive || node.layout?.responsive)) }
  for (const channel of CHANNELS) {
    if (!active[channel] || entries.some((item) => item.channel === channel)) continue
    entries.push(makeEntry(channel, { path: "document." + channel }, ["state", "events", "transitions", "bindings"].includes(channel) ? "unknown" : channel === "slots" ? "lost" : "unknown", { locator: "", evidence: null }, "document", declaration(channel)))
  }
  const expectedOrder = expected.map((item) => item.id)
  const integrityLosses = []
  if (extras.length || duplicates.size) integrityLosses.push({ path: "artifact", field: "structure", reason: "artifact contains undeclared or duplicate UI-IR ids" })
  if (web && ids.length === expectedOrder.length && expectedOrder.some((id, index) => ids[index] !== id)) integrityLosses.push({ path: "artifact", field: "structure", reason: "artifact UI-IR ids do not preserve source order" })
  if (web && traceDocument && !equivalent(traceDocument, document)) integrityLosses.push({ path: "artifact.traceManifest", field: "artifact", reason: "artifact trace manifest does not match the source UI-IR document" })
  return { entries, traceDocument, traceValid: Boolean(web && traceDocument && ids.length && integrityLosses.length === 0), integrityLosses }
}

export function inspectUiIrArtifact(document, artifact, target, contract) {
  return inspectEntries(document, artifact, String(target || ""), contract || normalizeCapabilityContract(document?.capabilities, target))
}

export function projectUiIrWithEvidence(document, target, options = {}) {
  const platform = String(target || "")
  if (!["compose", "swiftui", "flutter", "web"].includes(platform)) throw new Error("unsupported target: " + platform)
  const runtime = options.runtime === "workflow" && platform === "web" ? { runtime: "workflow" } : {}
  const artifact = platform === "web" && options.traceable !== false ? renderTraceableWebHtml(document, runtime) : projectUiIr(document, platform)
  const capabilityContract = normalizeCapabilityContract(options.capabilityContract ?? document?.capabilities, platform)
  const inspected = inspectUiIrArtifact(document, artifact, platform, capabilityContract)
  return { target: platform, artifact, capabilityContract, evidenceMap: { version: "1", target: platform, entries: inspected.entries } }
}

export { CHANNELS as UI_IR_EVIDENCE_CHANNELS }
