import { projectUiIr } from "./projectors.js"
import { renderTraceableWebHtml, createUiIrTraceManifest } from "./research-export.js"

const TRACE_VERSION = "0.1"

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function digestText(value) {
  let hash = 2166136261
  const text = String(value || "")
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return "fnv1a32-" + (hash >>> 0).toString(16).padStart(8, "0")
}

function safeName(value) {
  return String(value || "ui-ir")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "ui-ir"
}

function parseManifest(value) {
  if (value && typeof value === "object") return clone(value)
  try {
    return JSON.parse(String(value || ""))
  } catch {
    return null
  }
}

function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map((entry) => canonicalJson(entry)).join(",") + "]"
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}"
  }
  return JSON.stringify(value)
}

function readInlineManifest(value) {
  const entries = String(value || "").matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)
  for (const entry of entries) {
    const attributes = entry[1]
    const type = attributes.match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1]
    const version = attributes.match(/\bdata-ui-ir-manifest\s*=\s*["']([^"']+)["']/i)?.[1]
    if (type === "application/ui-ir+json" && version === TRACE_VERSION) {
      return { found: true, manifest: parseManifest(entry[2].trim()) }
    }
  }
  return { found: false, manifest: null }
}

function manifestLoss(path, field, reason) {
  return { path, field, reason, severity: "error", allowed: false, source: "ui-ir-trace" }
}

function validateManifest(manifest, target) {
  const records = []
  if (!manifest || typeof manifest !== "object") {
    records.push(manifestLoss("trace.manifest", "manifest", "trace manifest is missing or invalid JSON"))
    return records
  }
  if (manifest.version !== TRACE_VERSION || manifest.kind !== "ui-ir-trace-manifest") {
    records.push(manifestLoss("trace.manifest", "manifest", "trace manifest version or kind is unsupported"))
  }
  if (manifest.target !== String(target || "")) {
    records.push(manifestLoss("trace.target", "target", "trace manifest target does not match the requested projection target"))
  }
  if (!manifest.document || typeof manifest.document !== "object") {
    records.push(manifestLoss("trace.document", "document", "trace manifest does not contain a UI-IR document"))
  }
  if (String(target || "") !== "web") {
    if (!manifest.evidenceDigest) {
      records.push(manifestLoss("trace.evidenceDigest", "evidenceDigest", "native trace manifest does not contain a source artifact evidence digest"))
    } else if (manifest.evidenceDigest.algorithm !== "fnv1a32") {
      records.push(manifestLoss("trace.evidenceDigest.algorithm", "evidenceDigest", "native trace manifest uses an unsupported evidence digest algorithm"))
    }
  }
  return records
}

export function createTraceableProjection(document, target) {
  const platform = String(target || "")
  if (!["compose", "swiftui", "flutter", "web"].includes(platform)) {
    throw new Error("unsupported target: " + platform)
  }

  const artifact = platform === "web" ? renderTraceableWebHtml(document) : projectUiIr(document, platform)
  const baseManifest = createUiIrTraceManifest(clone(document), platform)
  const manifest = platform === "web"
    ? baseManifest
    : {
      ...baseManifest,
      evidenceDigest: { algorithm: "fnv1a32", value: digestText(artifact) },
    }

  return {
    version: TRACE_VERSION,
    target: platform,
    artifact,
    evidenceMode: platform === "web" ? "inline-visible" : "sidecar-source",
    manifest,
    manifestText: JSON.stringify(manifest, null, 2),
    ...(platform === "web" ? {} : { manifestFilename: safeName(document?.name) + "." + platform + ".ui-ir.json" }),
  }
}

export function verifyTraceableProjection(artifact, manifestInput, target) {
  const platform = String(target || "")
  const manifest = parseManifest(manifestInput)
  const lossRecords = validateManifest(manifest, platform)
  if (manifest?.evidenceDigest?.algorithm === "fnv1a32") {
    const actual = digestText(artifact)
    if (manifest.evidenceDigest.value !== actual) {
      lossRecords.push(manifestLoss("trace.artifactDigest", "artifact", "projected source does not match the trace manifest evidence digest"))
    }
  }
  if (platform === "web" && manifest?.document) {
    const inline = readInlineManifest(artifact)
    if (!inline.found) {
      lossRecords.push(manifestLoss("trace.manifest", "manifest", "Web artifact does not contain the required inline trace manifest"))
    } else if (!inline.manifest) {
      lossRecords.push(manifestLoss("trace.manifest", "manifest", "Web artifact inline trace manifest is invalid JSON"))
    } else if (canonicalJson(inline.manifest) !== canonicalJson(manifest)) {
      lossRecords.push(manifestLoss("trace.manifest", "manifest", "Web artifact inline trace manifest differs from the supplied trace manifest"))
    }
    const expectedArtifact = renderTraceableWebHtml(manifest.document)
    if (String(artifact) !== expectedArtifact) {
      lossRecords.push(manifestLoss("trace.visibleEvidence", "artifact", "projected Web artifact does not match the deterministic trace render"))
    }
  }

  return {
    version: TRACE_VERSION,
    target: platform,
    evidenceValid: lossRecords.length === 0,
    manifest,
    document: manifest?.document || null,
    lossRecords,
  }
}
