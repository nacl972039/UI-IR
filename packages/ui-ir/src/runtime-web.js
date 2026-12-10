import { JSDOM } from "jsdom"

const RUNTIME_VERSION = "0.2"
const RUNTIME_MODE = "dom-simulation"
const RUNTIME_SCOPE = "traceable-visible-dom"

function runtimeLoss(path, field, reason, status = "lost") {
  return {
    path,
    field,
    reason,
    status,
    severity: status === "lost" ? "error" : "warn",
    allowed: false,
    source: "ui-ir-web-runtime",
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function parseManifest(value) {
  if (isRecord(value)) return value
  try {
    return JSON.parse(String(value || ""))
  } catch {
    return null
  }
}

function textLossStatus(expected, actual) {
  if (expected === actual) return "pass"
  if (expected === "" || expected == null) return "unobserved"
  return "fail"
}

function assetLossStatus(expected, actual) {
  if (expected === actual) return "pass"
  if (!expected || !actual) return "unobserved"
  return "fail"
}

function walkRuntimeNodes(root, out = []) {
  if (!root || typeof root !== "object") return out
  if (root.nodeType === 1) {
    const id = root.getAttribute("data-ui-ir-id")
    const kind = root.getAttribute("data-ui-ir-kind")
    if (id || kind) {
      const imgSrc = root.tagName === "IMG" ? root.getAttribute("src") : (root.querySelector && root.querySelector("img[src]")?.getAttribute("src") || null)
      out.push({
        id: id || null,
        kind: kind || null,
        text: (root.textContent || "").trim(),
        src: imgSrc,
      })
    }
    if (root.children) {
      for (const child of root.children) walkRuntimeNodes(child, out)
    }
  }
  return out
}

export function verifyUiIrWebRuntime(artifactInput, traceManifest, options = {}) {
  const executeScripts = options.executeScripts === true
  const manifest = parseManifest(traceManifest)
  const document = manifest?.document || null
  const html = String(artifactInput || "")

  const losses = []
  if (!manifest || typeof manifest !== "object") {
    return {
      version: RUNTIME_VERSION,
      target: "web",
      status: "fail",
      mode: "dom-simulation",
      scope: "traceable-visible-dom",
      channels: { structure: "fail", content: "fail", assets: "fail", runtimeErrors: "unavailable", runtimeResourceErrors: "unavailable" },
      losses: [runtimeLoss("runtime.manifest", "manifest", "trace manifest is missing or invalid")],
      evidence: { manifestValid: false },
      verdict: "fail",
      runtimeValid: false,
    }
  }
  if (manifest.version !== "0.1" || manifest.kind !== "ui-ir-trace-manifest") {
    return {
      version: RUNTIME_VERSION,
      target: manifest.target || "web",
      status: "fail",
      mode: "dom-simulation",
      scope: "traceable-visible-dom",
      channels: { structure: "fail", content: "fail", assets: "fail", runtimeErrors: "unavailable", runtimeResourceErrors: "unavailable" },
      losses: [runtimeLoss("runtime.manifest", "manifest", "trace manifest version or kind is unsupported")],
      evidence: { manifestValid: false },
      verdict: "fail",
      runtimeValid: false,
    }
  }
  if (manifest.target !== "web") {
    return {
      version: RUNTIME_VERSION,
      target: manifest.target || "web",
      status: "fail",
      mode: "dom-simulation",
      scope: "traceable-visible-dom",
      channels: { structure: "fail", content: "fail", assets: "fail", runtimeErrors: "unavailable", runtimeResourceErrors: "unavailable" },
      losses: [runtimeLoss("runtime.manifest.target", "manifest", "trace manifest target is not web")],
      evidence: { manifestValid: false },
      verdict: "fail",
      runtimeValid: false,
    }
  }
  if (!document || typeof document !== "object") {
    return {
      version: RUNTIME_VERSION,
      target: "web",
      status: "fail",
      mode: "dom-simulation",
      scope: "traceable-visible-dom",
      channels: { structure: "fail", content: "fail", assets: "fail", runtimeErrors: "unavailable", runtimeResourceErrors: "unavailable" },
      losses: [runtimeLoss("runtime.document", "manifest", "trace manifest document is missing")],
      evidence: { manifestValid: false },
      verdict: "fail",
      runtimeValid: false,
    }
  }

  const expectedNodes = []
  const seenIds = new Set()
  function collectExpected(node) {
    if (!node || typeof node !== "object") return
    if (node.id) {
      if (seenIds.has(node.id)) return
      seenIds.add(node.id)
      expectedNodes.push({
        id: node.id,
        kind: node.__uiIrKind || node.kind || node.type || "",
        text: node.text == null ? (node.props?.text ?? node.props?.content ?? node.props?.label ?? "") : String(node.text),
        src: node.source ?? node.props?.src ?? node.props?.source ?? null,
      })
    }
    for (const child of node.children || []) collectExpected(child)
  }
  collectExpected(document.screen || document.root || {})

  let dom
  try {
    dom = new JSDOM(html, { url: "http://localhost" })
  } catch (e) {
    return {
      version: RUNTIME_VERSION,
      target: "web",
      status: "fail",
      mode: "dom-simulation",
      scope: "traceable-visible-dom",
      channels: { structure: "fail", content: "fail", assets: "fail", runtimeErrors: "unavailable", runtimeResourceErrors: "unavailable" },
      losses: [runtimeLoss("runtime.dom", "runtime", "failed to parse artifact in jsdom: " + (e && e.message))],
      evidence: { manifestValid: true, domParseable: false },
      verdict: "fail",
      runtimeValid: false,
    }
  }

  const window = dom.window
  const runtimeErrors = []
  const runtimeResourceErrors = []
  window.addEventListener("error", (event) => {
    if (event.message) runtimeErrors.push({ message: event.message, filename: event.filename || null, lineno: event.lineno || null })
    if (event.target && event.target !== window && event.target.tagName && event.target.src) runtimeResourceErrors.push({ src: event.target.src, tagName: event.target.tagName })
  })
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason)
    runtimeErrors.push({ message: reason, kind: "unhandledrejection" })
  })

  const runtimeNodes = walkRuntimeNodes(window.document.documentElement)
  const runtimeTexts = {}
  const runtimeAssets = {}
  const runtimeIds = new Set()
  const runtimeKinds = new Set()
  const runtimeIdCounts = {}
  for (const node of runtimeNodes) {
    if (node.id) {
      runtimeIds.add(node.id)
      runtimeTexts[node.id] = node.text
      if (node.src) runtimeAssets[node.id] = node.src
      runtimeIdCounts[node.id] = (runtimeIdCounts[node.id] || 0) + 1
    }
    if (node.kind) runtimeKinds.add(node.kind)
  }

  for (const expected of expectedNodes) {
    const idPath = "runtime." + expected.id
    if (!runtimeIds.has(expected.id)) {
      losses.push(runtimeLoss(idPath, "structure", "runtime DOM is missing expected node: " + expected.id))
      continue
    }
    if ((runtimeIdCounts[expected.id] || 0) > 1) {
      losses.push(runtimeLoss(idPath, "structure", "runtime DOM contains duplicate expected node: " + expected.id))
    }
    const kindPath = idPath + ".kind"
    const actualKind = runtimeNodes.find((n) => n.id === expected.id)?.kind
    if (actualKind !== expected.kind) {
      losses.push(runtimeLoss(kindPath, "structure", "runtime DOM node kind does not match expected kind for " + expected.id))
    }
    const textPath = idPath + ".text"
    if (expected.text) {
      const textStatus = textLossStatus(expected.text, runtimeTexts[expected.id] || "")
      if (textStatus === "fail") losses.push(runtimeLoss(textPath, "content", "runtime text content differs from declared content for " + expected.id))
      else if (textStatus === "unobserved") losses.push(runtimeLoss(textPath, "content", "runtime text content is unobserved for " + expected.id, "unobserved"))
    }
    const assetPath = idPath + ".source"
    if (expected.src) {
      const assetStatus = assetLossStatus(expected.src, runtimeAssets[expected.id])
      if (assetStatus === "fail") losses.push(runtimeLoss(assetPath, "assets", "runtime asset source differs from declared source for " + expected.id))
      else if (assetStatus === "unobserved") losses.push(runtimeLoss(assetPath, "assets", "runtime asset source is unobserved for " + expected.id, "unobserved"))
    }
  }

  const undeclaredRuntimeIds = [...runtimeIds].filter((id) => !expectedNodes.some((n) => n.id === id))
  for (const id of undeclaredRuntimeIds) {
    losses.push(runtimeLoss("runtime." + id, "structure", "runtime DOM contains undeclared node: " + id))
  }

  if (!executeScripts) {
    runtimeErrors.push({ message: "script execution is disabled in dom-simulation", kind: "runtime-observation" })
    runtimeResourceErrors.push({ message: "resource loading is disabled in dom-simulation", kind: "runtime-observation" })
  }
  if (executeScripts) {
    for (const err of runtimeErrors) {
      const path = err.filename ? "runtime.errors." + err.filename : "runtime.errors"
      losses.push(runtimeLoss(path, "runtimeErrors", err.message || "runtime script error"))
    }
    for (const err of runtimeResourceErrors) {
      const path = err.src ? "runtime.resourceErrors." + err.src : "runtime.resourceErrors"
      losses.push(runtimeLoss(path, "runtimeResourceErrors", err.src || "runtime resource load error"))
    }
  }

  const channels = {
    structure: losses.some((l) => l.field === "structure" && l.status === "lost") ? "fail" : "pass",
    content: losses.some((l) => l.field === "content" && l.status === "lost") ? "fail" : losses.some((l) => l.field === "content" && l.status === "unobserved") ? "unavailable" : "pass",
    assets: losses.some((l) => l.field === "assets" && l.status === "lost") ? "fail" : losses.some((l) => l.field === "assets" && l.status === "unobserved") ? "unavailable" : "pass",
    runtimeErrors: "unavailable",
    runtimeResourceErrors: "unavailable",
  }
  const effectiveFailures = channels.structure === "fail" || channels.content === "fail" || channels.assets === "fail" || channels.runtimeErrors === "fail" || channels.runtimeResourceErrors === "fail"
  const status = effectiveFailures ? "fail" : "pass"

  const result = {
    version: RUNTIME_VERSION,
    target: "web",
    status,
    mode: "dom-simulation",
    scope: "traceable-visible-dom",
    channels,
    losses,
    evidence: {
      manifestValid: true,
      domParseable: true,
      executeScripts,
      runtimeErrors,
      runtimeResourceErrors,
      runtimeNodeCount: runtimeNodes.length,
      declaredNodeCount: expectedNodes.length,
      runtimeIds: [...runtimeIds].sort(),
      declaredIds: expectedNodes.map((n) => n.id).sort(),
    },
    verdict: status === "fail" ? "fail" : "pass",
    runtimeValid: status !== "fail",
  }

  if (dom) dom.window.close()
  return result
}

export function adaptUiIrWebRuntimeObservation(raw) {
  if (!raw || typeof raw !== "object") {
    return { status: "unavailable", reason: "no runtime observation was supplied", source: "ui-ir-web-runtime", version: RUNTIME_VERSION, target: "web", channels: {}, errors: {}, mode: RUNTIME_MODE, scope: RUNTIME_SCOPE, losses: [], evidence: {} }
  }
  const channels = isRecord(raw.channels) ? raw.channels : {}
  const visibleChannels = {}
  for (const channel of ["structure", "content", "assets"]) {
    if (Object.prototype.hasOwnProperty.call(channels, channel)) {
      const value = channels[channel]
      visibleChannels[channel] = value === "pass" ? "pass" : value === "fail" || value?.status === "fail" ? "fail" : "unavailable"
    }
  }
  const channelStatuses = Object.values(visibleChannels)
  const errors = isRecord(raw.errors) ? raw.errors : {
    runtimeErrors: { status: channels.runtimeErrors === "fail" ? "fail" : "unavailable", evidence: raw.evidence?.runtimeErrors || [] },
    runtimeResourceErrors: { status: channels.runtimeResourceErrors === "fail" ? "fail" : "unavailable", evidence: raw.evidence?.runtimeResourceErrors || [] },
  }
  const base = {
    source: "ui-ir-web-runtime",
    version: RUNTIME_VERSION,
    target: "web",
    mode: raw.mode || RUNTIME_MODE,
    scope: raw.scope || RUNTIME_SCOPE,
    losses: Array.isArray(raw.losses) ? raw.losses : [],
    evidence: isRecord(raw.evidence) ? raw.evidence : {},
    errors,
  }
  if ((raw.target && raw.target !== "web") || (raw.version && raw.version !== RUNTIME_VERSION) || (raw.mode && raw.mode !== RUNTIME_MODE)) {
    return {
      ...base,
      status: "fail",
      reason: "runtime observation target, version, or mode is unsupported",
      channels: { structure: "fail", content: "fail", assets: "fail" },
    }
  }
  if (channelStatuses.includes("fail")) {
    return {
      ...base,
      status: "fail",
      reason: raw.reason || "runtime observation failed",
      channels: visibleChannels,
    }
  }
  if (raw.status === "fail" || errors.runtimeErrors?.status === "fail" || errors.runtimeResourceErrors?.status === "fail") {
    return { ...base, status: "fail", reason: raw.reason || "runtime observation failed", channels: visibleChannels }
  }
  if (raw.status === "unavailable" || raw.status === "inconclusive" || channelStatuses.length === 0 || channelStatuses.some((value) => value === "unavailable")) {
    return {
      ...base,
      status: "unavailable",
      reason: raw.reason || "runtime observation is incomplete",
      channels: visibleChannels,
    }
  }
  return {
    ...base,
    status: "pass",
    reason: raw.reason,
    channels: visibleChannels,
  }
}
