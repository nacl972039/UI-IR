import { importUiIrDocument } from "./importers.js"
import { projectUiIr } from "./projectors.js"

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, "")
    .trim()
}

function htmlAttr(attributes, name) {
  const match = String(attributes || "").match(new RegExp(name + "\\s*=\\s*(?:\\\"([^\\\"]*)\\\"|'([^']*)')", "i"))
  return match ? decodeHtml(match[1] ?? match[2]) : ""
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function traceManifestSource(code) {
  const match = String(code || "").match(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)
  return (match || []).map((entry) => {
    const parsed = entry.match(/<script\b([^>]*)>([\s\S]*?)<\/script>/i)
    if (!parsed) return null
    const attributes = parsed[1]
    if (htmlAttr(attributes, "type") !== "application/ui-ir+json" || htmlAttr(attributes, "data-ui-ir-manifest") !== "0.1") return null
    return { payload: parsed[2] }
  }).find(Boolean) || null
}

function traceManifestFromCode(code) {
  const source = traceManifestSource(code)
  if (!source) return null
  try {
    const manifest = JSON.parse(source.payload.trim())
    if (manifest?.kind !== "ui-ir-trace-manifest" || manifest?.target !== "web" || !manifest.document) return null
    return manifest
  } catch {
    return null
  }
}

function collectManifestNodes(node, out = []) {
  if (!node || typeof node !== "object") return out
  if (node.id) out.push(node)
  for (const child of node.children || []) collectManifestNodes(child, out)
  return out
}

function findVisibleElement(code, id) {
  const idPattern = escapeRegExp(id)
  const opening = new RegExp("<([a-z][\\w-]*)\\b([^>]*data-ui-ir-id\\s*=\\s*(?:\\\"" + idPattern + "\\\"|'" + idPattern + "')[^>]*)>", "i").exec(String(code || ""))
  if (!opening) {
    const selfClosing = new RegExp("<([a-z][\\w-]*)\\b([^>]*data-ui-ir-id\\s*=\\s*(?:\\\"" + idPattern + "\\\"|'" + idPattern + "')[^>]*)/>", "i").exec(String(code || ""))
    if (!selfClosing) return null
    return { tag: selfClosing[1].toLowerCase(), attributes: selfClosing[2], content: "" }
  }
  const tag = opening[1].toLowerCase()
  const close = new RegExp("</" + tag + "\\s*>", "ig")
  close.lastIndex = opening.index + opening[0].length
  const closing = close.exec(String(code || ""))
  return {
    tag,
    attributes: opening[2],
    content: closing ? String(code || "").slice(opening.index + opening[0].length, closing.index) : "",
  }
}

function visibleText(element) {
  return decodeHtml(String(element?.content || "").replace(/<[^>]+>/g, ""))
}

function visibleEvidenceLosses(code, document) {
  const records = []
  const declaredIds = new Set(collectManifestNodes(document?.screen).map((node) => String(node.id)))
  for (const node of collectManifestNodes(document?.screen)) {
    const element = findVisibleElement(code, node.id)
    const path = "screen." + node.id
    if (!element) {
      records.push({ path, field: "structure", reason: "trace manifest node is missing from visible HTML", severity: "error", allowed: false, source: "web-trace" })
      continue
    }
    const visibleKind = htmlAttr(element.attributes, "data-ui-ir-kind")
    if (visibleKind !== String(node.kind || "")) {
      records.push({ path: path + ".kind", field: "structure", reason: "visible HTML node kind differs from trace manifest", severity: "error", allowed: false, source: "web-trace" })
    }
    if (node.kind === "Content") {
      const expected = String(node.text ?? node.props?.content ?? "")
      if (visibleText(element) !== expected) {
        records.push({ path: path + ".text", field: "content", reason: "visible text differs from trace manifest", severity: "error", allowed: false, source: "web-trace" })
      }
    }
    if (node.kind === "Asset" && node.assetKind === "image") {
      const source = htmlAttr(element.content, "src")
      if (source !== String(node.source ?? node.props?.src ?? "")) {
        records.push({ path: path + ".source", field: "assets", reason: "visible image source differs from trace manifest", severity: "error", allowed: false, source: "web-trace" })
      }
    }
  }
  const observedIds = new Set()
  const nodePattern = /<[a-z][\w-]*\b([^>]*data-ui-ir-id\s*=\s*(?:\"[^\"]*\"|'[^']*')[^>]*)>/gi
  for (const match of String(code || "").matchAll(nodePattern)) {
    const id = htmlAttr(match[1], "data-ui-ir-id")
    if (!id || observedIds.has(id) || declaredIds.has(id)) continue
    observedIds.add(id)
    records.push({ path: "screen." + id, field: "structure", reason: "visible HTML contains a node missing from the trace manifest", severity: "error", allowed: false, source: "web-trace" })
  }
  return records
}

function extractTraceableWebDocument(artifact, manifest, options = {}) {
  const document = clone(manifest.document)
  const evidenceLosses = visibleEvidenceLosses(artifact, document)
  document.extensions = {
    ...(document.extensions || {}),
    codeExtraction: {
      target: "web",
      parser: "ui-ir-trace-manifest-v0.1",
      evidence: "visible-html-attributes",
    },
  }
  document.lossBudget = {
    allowed: Array.isArray(document.lossBudget?.allowed) ? clone(document.lossBudget.allowed) : [],
    records: [
      ...(Array.isArray(document.lossBudget?.records) ? clone(document.lossBudget.records) : []),
      ...evidenceLosses,
    ],
  }
  if (!document.name && options.name) document.name = options.name
  return document
}

function extractWebNodes(code) {
  const children = []
  let sequence = 0
  const textPattern = /<div\s+class=["'][^"']*\btxt\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi
  for (const match of String(code || "").matchAll(textPattern)) {
    children.push({
      id: "extracted-text-" + (++sequence),
      kind: "Content",
      legacyType: "Text",
      contentKind: "text",
      text: decodeHtml(match[1]),
      props: { content: decodeHtml(match[1]) },
    })
  }

  const imagePattern = /<img\s+([^>]*?)\/?\s*>/gi
  for (const match of String(code || "").matchAll(imagePattern)) {
    const source = htmlAttr(match[1], "src")
    children.push({
      id: "extracted-asset-" + (++sequence),
      kind: "Asset",
      legacyType: "Image",
      assetKind: "image",
      source,
      props: { src: source },
    })
  }

  return children
}

export function extractUiIrFromCode(artifact, target, options = {}) {
  const platform = String(target || "")
  if (platform !== "web") {
    return importUiIrDocument({
      kind: "ui-ir",
      name: options.name || "code-extraction",
      screen: { id: "root", kind: "Screen", children: [] },
      provenance: { sourceTool: "ui-ir-code-extractor", sourceFormat: platform + "-code", normalizedBy: "extractUiIrFromCode" },
      lossBudget: {
        allowed: [],
        records: [{
          path: "code",
          field: "structure",
          reason: "this code extractor currently has no parser for the requested target",
          severity: "warn",
          allowed: false,
        }],
      },
    })
  }

  const manifestSource = traceManifestSource(artifact)
  const manifest = traceManifestFromCode(artifact)
  if (manifest) return extractTraceableWebDocument(artifact, manifest, options)
  if (manifestSource) {
    const children = extractWebNodes(artifact)
    return importUiIrDocument({
      kind: "ui-ir",
      name: options.name || "code-extraction",
      screen: { id: "root", kind: "Screen", legacyType: "List", children },
      provenance: { sourceTool: "ui-ir-code-extractor", sourceFormat: "web-html", normalizedBy: "extractUiIrFromCode" },
      lossBudget: {
        allowed: [],
        records: [{
          path: "code.manifest",
          field: "manifest",
          reason: "trace manifest is present but malformed or unsupported",
          severity: "error",
          allowed: false,
          source: "web-trace",
        }],
      },
      capabilities: { web: ["structure", "content", "assets"] },
      extensions: { codeExtraction: { target: platform, parser: "web-marker-v0.1", traceManifest: "invalid" } },
    })
  }

  const children = extractWebNodes(artifact)
  return importUiIrDocument({
    kind: "ui-ir",
    name: options.name || "code-extraction",
    screen: { id: "root", kind: "Screen", legacyType: "List", children },
    provenance: { sourceTool: "ui-ir-code-extractor", sourceFormat: "web-html", normalizedBy: "extractUiIrFromCode" },
    lossBudget: {
      allowed: [],
      records: [{
        path: "screen.relationships",
        field: "structure",
        reason: "HTML extraction confirms node presence but cannot reliably recover the original UI-IR parent and slot relationships",
        severity: "warn",
        allowed: false,
      }],
    },
    capabilities: { web: ["structure", "content", "assets"] },
    extensions: { codeExtraction: { target: platform, parser: "web-marker-v0.1" } },
  })
}

function collectNodes(node, out = []) {
  if (!node || typeof node !== "object") return out
  out.push(node)
  for (const child of node.children || []) collectNodes(child, out)
  return out
}

function tokenPaths(value, prefix = "", out = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return out
  for (const [key, entry] of Object.entries(value)) {
    const path = prefix ? prefix + "." + key : key
    if (entry && typeof entry === "object" && !Array.isArray(entry) && ("$value" in entry || "value" in entry)) out.push(path)
    else tokenPaths(entry, path, out)
  }
  return out
}

function channelEntrySignature(entry) {
  if (!entry || typeof entry !== "object") return JSON.stringify(entry)
  const comparable = Object.fromEntries(
    Object.entries(entry)
      .filter(([key]) => key !== "id" && key !== "nodeId")
      .sort(([left], [right]) => left.localeCompare(right)),
  )
  return JSON.stringify(comparable)
}

function channelRetained(sourceEntries, extractedEntries) {
  if (!sourceEntries.length) return true
  const extractedSignatures = new Set(extractedEntries.map(channelEntrySignature))
  return sourceEntries.every((entry) => extractedSignatures.has(channelEntrySignature(entry)))
}

function multisetRetained(sourceValues, extractedValues) {
  const remaining = new Map()
  for (const value of extractedValues) {
    const key = JSON.stringify(value)
    remaining.set(key, (remaining.get(key) || 0) + 1)
  }
  for (const value of sourceValues) {
    const key = JSON.stringify(value)
    const count = remaining.get(key) || 0
    if (count === 0) return false
    remaining.set(key, count - 1)
  }
  return true
}

function hasMeaningfulRecord(value) {
  return value && typeof value === "object" && Object.keys(value).length > 0
}

function recordSubsetRetained(sourceRecord, extractedRecord) {
  if (!hasMeaningfulRecord(sourceRecord)) return true
  if (!hasMeaningfulRecord(extractedRecord)) return false
  return Object.entries(sourceRecord).every(([key, value]) => {
    return Object.prototype.hasOwnProperty.call(extractedRecord, key) && JSON.stringify(extractedRecord[key]) === JSON.stringify(value)
  })
}

function provenanceRetained(sourceProvenance, extractedProvenance) {
  return recordSubsetRetained(sourceProvenance, extractedProvenance)
}

function lossBudgetRetained(sourceLossBudget, extractedLossBudget) {
  const sourceAllowed = Array.isArray(sourceLossBudget?.allowed) ? sourceLossBudget.allowed : []
  const sourceRecords = Array.isArray(sourceLossBudget?.records) ? sourceLossBudget.records : []
  const extractedAllowed = Array.isArray(extractedLossBudget?.allowed) ? extractedLossBudget.allowed : []
  const extractedRecords = Array.isArray(extractedLossBudget?.records) ? extractedLossBudget.records : []
  const allowedRetained = sourceAllowed.every((entry) => extractedAllowed.includes(entry))
  return allowedRetained && channelRetained(sourceRecords, extractedRecords)
}

export function summarizeUiIrChannels(document) {
  const nodes = collectNodes(document?.screen)
  const content = nodes.filter((node) => node.kind === "Content").map((node) => node.text || "")
  const assets = nodes.filter((node) => node.kind === "Asset").map((node) => ({ assetKind: node.assetKind, source: node.source }))
  return {
    intent: document?.extensions?.intent || null,
    structure: {
      rootId: document?.screen?.id || null,
      nodeCount: nodes.length,
      relationships: nodes.filter((node) => Array.isArray(node.children)).map((node) => ({ parentId: node.id, childIds: node.children.map((child) => child.id) })),
    },
    tokens: tokenPaths(document?.tokens),
    content,
    assets,
    behavior: {
      states: Array.isArray(document?.states) ? document.states : [],
      events: Array.isArray(document?.events) ? document.events : [],
      transitions: Array.isArray(document?.transitions) ? document.transitions : [],
      bindings: Array.isArray(document?.bindings) ? document.bindings : [],
    },
    provenance: document?.provenance || null,
    lossBudget: document?.lossBudget || { allowed: [], records: [] },
  }
}

export async function roundTripUiIr(document, target, options = {}) {
  const artifact = options.projectedCode == null ? projectUiIr(document, target) : String(options.projectedCode)
  const extractedDocument = extractUiIrFromCode(artifact, target, options)
  const source = summarizeUiIrChannels(document)
  const extracted = summarizeUiIrChannels(extractedDocument)
  const missingChannels = []
  if (source.structure.nodeCount > extracted.structure.nodeCount) missingChannels.push("structure")
  if (source.tokens.length > extracted.tokens.length) missingChannels.push("tokens")
  if (!multisetRetained(source.content, extracted.content)) missingChannels.push("content")
  if (!multisetRetained(source.assets, extracted.assets)) missingChannels.push("assets")
  if (!channelRetained(source.behavior.states, extracted.behavior.states)) missingChannels.push("state")
  if (!channelRetained(source.behavior.events, extracted.behavior.events)) missingChannels.push("events")
  if (!channelRetained(source.behavior.transitions, extracted.behavior.transitions)) missingChannels.push("transitions")
  if (!channelRetained(source.behavior.bindings, extracted.behavior.bindings)) missingChannels.push("bindings")
  if (!provenanceRetained(source.provenance, extracted.provenance)) missingChannels.push("provenance")
  if (!lossBudgetRetained(source.lossBudget, extracted.lossBudget)) missingChannels.push("lossBudget")
  return {
    target: String(target || ""),
    artifact,
    extractedDocument,
    sourceChannels: source,
    extractedChannels: extracted,
    delta: { missingChannels: [...new Set(missingChannels)] },
    lossless: missingChannels.length === 0 && extractedDocument.lossBudget.records.length === 0,
  }
}
