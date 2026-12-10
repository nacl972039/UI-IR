import { createHash } from "node:crypto"
import { describeLayoutTextContent } from "./layout-lowering.js"
import { layoutExtentQueryKey, validateLayoutMeasurementPacks } from "./layout-measurements.js"

const ADAPTER_VERSION = "uiir-web-measurement-v1"
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value)
const positive = value => typeof value === "number" && Number.isFinite(value) && value > 0

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]"
  if (isRecord(value)) return "{" + Object.keys(value).filter(key => value[key] !== undefined).sort()
    .map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}"
  return JSON.stringify(value)
}
const digest = value => "sha256:" + createHash("sha256").update(canonical(value), "utf8").digest("hex")

function validated(packs) {
  const result = validateLayoutMeasurementPacks(packs)
  if (!result.valid) throw new TypeError(result.issues.join("; "))
  return result.packs
}

function environmentPack(environment, candidates, requests, maxAbsErrorLu) {
  if (!isRecord(environment) || environment.target !== "web") {
    throw new TypeError("Measurement environment target must be web")
  }
  if (![environment.viewportLu?.inline, environment.viewportLu?.block]
    .every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new TypeError("Measurement viewportLu requires positive integer inline and block extents")
  }
  if (!positive(environment.dpr) || !positive(environment.pixelsPerLu)) {
    throw new TypeError("Measurement environment requires explicit positive finite dpr and pixelsPerLu")
  }
  if (environment.targetUnit !== undefined && environment.targetUnit !== "css-px") {
    throw new TypeError("Web measurement targetUnit must be css-px")
  }
  const inputDigest = digest({ candidates, requests, environment, maxAbsErrorLu })
  return {
    version: "uiir.layout.measurements.v1",
    kind: "leaf-measurements",
    environment: { ...environment, adapterVersion: ADAPTER_VERSION },
    source: {
      kind: "probe", id: ADAPTER_VERSION + ":" + inputDigest.slice(7), inputDigest,
      environmentDigest: digest(environment),
    },
    samples: [],
  }
}

function collectText(candidates) {
  const nodes = new Map()
  const leaves = new Map()
  const hug = new Set()
  for (const candidate of candidates) {
    if (!isRecord(candidate) || !Array.isArray(candidate.nodes)) {
      throw new TypeError("Measurement candidate requires a nodes array")
    }
    const seen = new Set()
    for (const node of candidate.nodes) {
      if (!isRecord(node) || typeof node.nodeId !== "string" || !node.nodeId || seen.has(node.nodeId)) {
        throw new TypeError("Measurement candidate requires unique nonempty nodeId values")
      }
      seen.add(node.nodeId)
      const leaf = node.primitive?.value?.kind === "Leaf"
      if (nodes.has(node.nodeId) && nodes.get(node.nodeId) !== leaf) {
        throw new TypeError("Ambiguous measurement node kind across candidates: " + node.nodeId)
      }
      nodes.set(node.nodeId, leaf)
      if (!leaf && node.content === undefined) continue
      const description = describeLayoutTextContent(node)
      if (description.status === "unsupported") {
        throw new TypeError("Unsupported text at node " + node.nodeId + ": " + description.reason)
      }
      if (leaves.has(node.nodeId) && canonical(leaves.get(node.nodeId)) !== canonical(description)) {
        throw new TypeError("Ambiguous text content or style across candidates: " + node.nodeId)
      }
      leaves.set(node.nodeId, description)
      if (description.status === "available"
        && [node.size?.inline, node.size?.block].some(field => field?.value?.kind === "hug")) {
        hug.add(node.nodeId)
      }
    }
  }
  return { nodes, leaves, hug }
}

function collectRequests(requests, environments, nodes) {
  if (!Array.isArray(requests)) throw new TypeError("Measurement requests must be an array")
  const environmentIds = new Set(environments.map(environment => environment?.id))
  const unique = new Map()
  for (const request of requests) {
    if (!isRecord(request) || !environmentIds.has(request.environmentId)) {
      throw new TypeError("Measurement request references an unknown environment")
    }
    if (!nodes.has(request.nodeId)) throw new TypeError("Measurement request references an unknown node")
    if (!nodes.get(request.nodeId)) throw new TypeError("Measurement request node must be a text Leaf")
    const extent = request.availableInline
    if (!isRecord(extent) || !["finite", "unbounded"].includes(extent.kind)) {
      throw new TypeError("Measurement request requires finite or unbounded availableInline")
    }
    const key = extent.kind === "unbounded" ? "unbounded" : layoutExtentQueryKey(extent.valueLu)
    const query = {
      environmentId: request.environmentId, nodeId: request.nodeId,
      availableInline: extent.kind === "unbounded" ? { kind: "unbounded" }
        : { kind: "finite", valueLu: Object.is(extent.valueLu, -0) ? 0 : extent.valueLu },
    }
    const identity = JSON.stringify([query.environmentId, query.nodeId, key])
    const previous = unique.get(identity)
    // Text identity is checked across every candidate before canonical queries are deduplicated.
    // Keep the smallest original extent so canonical collisions are independent of request order.
    if (!previous || (extent.kind === "finite" && query.availableInline.valueLu < previous.availableInline.valueLu)) {
      unique.set(identity, query)
    }
  }
  return [...unique.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, query]) => query)
}

// Independent M_e text measurement: no lowered artifact, target marker, or G_e observation.
async function measureText(page, description, availableInline) {
  return page.evaluate(async ({ content, availableInline }) => {
    const host = document.createElement("div")
    const finite = availableInline.kind === "finite"
    Object.assign(host.style, {
      position: "absolute", left: "0", top: "0", margin: "0", padding: "0", border: "0",
      width: finite ? availableInline.valueLu + "px" : "max-content",
    })
    const element = document.createElement("div")
    const t = content.typography
    Object.assign(element.style, {
      boxSizing: "border-box", direction: "ltr", writingMode: "horizontal-tb",
      margin: "0", padding: "0", border: "0", minWidth: "0", minHeight: "0", height: "max-content",
      fontFamily: t.fontFamily, fontSize: t.fontSizeLu + "px", lineHeight: t.lineHeightLu + "px",
      fontWeight: String(t.fontWeight), letterSpacing: t.letterSpacingLu + "px",
      whiteSpace: t.whiteSpace, overflowWrap: t.overflowWrap,
    })
    element.textContent = content.text
    host.append(element)
    document.body.append(host)
    try {
      await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      element.style.width = "min-content"
      const minContentInline = element.getBoundingClientRect().width
      element.style.width = "max-content"
      const maxContentInline = element.getBoundingClientRect().width
      element.style.width = "fit-content"
      element.style.maxWidth = finite ? availableInline.valueLu + "px" : "none"
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const rect = element.getBoundingClientRect()
      return { minContentInline, maxContentInline, measuredInline: rect.width, blockExtent: rect.height }
    } finally {
      host.remove()
    }
  }, { content: description.content, availableInline })
}

async function measureEnvironment(browser, pack, requests, leaves, maxAbsErrorLu) {
  const environment = pack.environment
  const context = await browser.newContext({
    viewport: { width: environment.viewportLu.inline, height: environment.viewportLu.block },
    deviceScaleFactor: environment.dpr, locale: environment.typographyProfile.locale,
    serviceWorkers: "block",
  })
  try {
    await context.route("**/*", route => route.abort("blockedbyclient"))
    const page = await context.newPage()
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"></head><body style="margin:0"></body></html>`)
    const observed = await page.evaluate(locale => {
      document.documentElement.lang = locale
      return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio }
    }, environment.typographyProfile.locale)
    const expectedDpr = Math.fround(environment.dpr)
    const dprRepresentationBound = Math.abs(expectedDpr - environment.dpr)
      + Number.EPSILON * Math.max(1, Math.abs(environment.dpr))
    if (observed.width !== environment.viewportLu.inline || observed.height !== environment.viewportLu.block
      || !Number.isFinite(environment.dpr) || environment.dpr <= 0
      || Math.abs(observed.dpr - environment.dpr) > dprRepresentationBound) {
      throw new TypeError("Browser measurement environment binding mismatch")
    }
    pack.source.browserEnvironment = { declaredDpr: environment.dpr, observedDpr: observed.dpr,
      maxAbsDprRepresentationError: dprRepresentationBound, declaredPixelsPerLu: environment.pixelsPerLu }
    for (const request of requests) {
      const description = leaves.get(request.nodeId)
      const values = await measureText(page, description, request.availableInline)
      const metrics = Object.fromEntries(Object.entries(values)
        .map(([name, valueLu]) => [name, { valueLu, maxAbsErrorLu }]))
      metrics.baseline = { status: "unavailable", reason: "Independent text baseline is not exposed by the browser" }
      pack.samples.push({
        nodeId: request.nodeId, contentDigest: description.contentDigest, styleDigest: description.styleDigest,
        availableInline: request.availableInline, status: "measured", metrics,
      })
    }
    pack.source.browserVersion = browser.version()
  } finally {
    await context.close()
  }
}

/** Probe explicit text queries; maxAbsErrorLu is a caller-declared absolute error bound in lu. */
export async function probeLayoutMeasurements(view, options = {}) {
  if (!isRecord(options) || typeof options.maxAbsErrorLu !== "number"
    || !Number.isFinite(options.maxAbsErrorLu) || options.maxAbsErrorLu < 0) {
    throw new TypeError("options.maxAbsErrorLu requires an explicit non-negative finite absolute error bound")
  }
  if (!isRecord(view) || !Array.isArray(view.candidates) || !Array.isArray(view.environments)) {
    throw new TypeError("Measurement view requires candidates and environments arrays")
  }
  const input = structuredClone(view)
  const maxAbsErrorLu = options.maxAbsErrorLu
  const { nodes, leaves, hug } = collectText(input.candidates)
  const requests = collectRequests(structuredClone(options.requests ?? []), input.environments, nodes)
  const packs = input.environments.map(environment => environmentPack(environment, input.candidates,
    requests.filter(request => request.environmentId === environment.id), maxAbsErrorLu))
  validated(packs)
  for (const environment of input.environments) {
    for (const nodeId of hug) {
      if (!requests.some(request => request.environmentId === environment.id && request.nodeId === nodeId)) {
        throw new TypeError("Hug text requires an explicit availableInline request for environment "
          + environment.id + ", node " + nodeId + "; viewport inference is not permitted")
      }
    }
  }
  const measurable = requests.filter(request => leaves.get(request.nodeId)?.status === "available")
  if (!measurable.length) return validated(packs)
  const suppliedBrowser = options.browser
  const browser = suppliedBrowser ?? await (await import("playwright")).chromium.launch({ headless: true })
  try {
    if (typeof browser.newContext !== "function" || typeof browser.version !== "function"
      || typeof browser.browserType !== "function" || browser.browserType().name() !== "chromium") {
      throw new TypeError("options.browser must be a Playwright Chromium Browser")
    }
    for (const pack of packs) {
      const selected = measurable.filter(request => request.environmentId === pack.environment.id)
      if (selected.length) await measureEnvironment(browser, pack, selected, leaves, maxAbsErrorLu)
    }
    return validated(packs)
  } finally {
    if (!suppliedBrowser) await browser.close()
  }
}
