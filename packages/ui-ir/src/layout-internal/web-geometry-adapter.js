import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { auditLayoutArtifact } from "./layout-artifact-audit.js"

export const WEB_GEOMETRY_ADAPTER_VERSION = "uiir-web-geometry-v1"
const hash = text => "sha256:" + createHash("sha256").update(text, "utf8").digest("hex")
const digest = value => hash(JSON.stringify(value))
const ADAPTER_BUILD = hash(readFileSync(new URL(import.meta.url), "utf8"))
const RELATIONS = ["size-policy", "size-bounds", "ordered", "gap", "alignment", "overlap", "anchor", "layer-order", "track-equality", "cell-assignment", "grid-row-sizing", "containment", "overflow", "scroll-viewport", "content-extent", "responsive-selection", "aspect-ratio"]
const finite = n => typeof n === "number" && Number.isFinite(n) && n >= 0
function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}
const result = (status, reason, extra = {}) => freeze({ status, reason, ...extra })
function environmentIssue(e) {
  if (!e || e.target !== "web") return "unsupported-target: a Web environment is required"
  if (![e.viewportLu?.inline, e.viewportLu?.block].every(n => Number.isInteger(n) && n > 0)) return "unsupported-viewport: positive integer extents are required"
  if (!finite(e.pixelsPerLu) || e.pixelsPerLu === 0) return "unsupported-scale: pixelsPerLu must be positive and finite"
  if (!Number.isFinite(e.dpr) || e.dpr <= 0) return "missing-or-invalid-dpr: dpr must be positive and finite"
  if (!e.typographyProfile || typeof e.typographyProfile.locale !== "string" || !e.typographyProfile.locale) return "missing-typography-profile: an explicit locale is required"
  if (e.targetUnit !== undefined && e.targetUnit !== "css-px") return "unsupported-target-unit: CSS pixels must map one-to-one to lu"
  return null
}
function traceFor(representative) {
  const byId = new Map(representative.nodes.map(n => [n.nodeId, n]))
  const roots = representative.nodes.filter(n => n.parentId == null)
  const trace = [], seen = new Set()
  function visit(node, parentId) {
    if (!node || seen.has(node.nodeId) || (node.parentId ?? null) !== parentId || !Array.isArray(node.children)) throw new Error("invalid-representative-tree")
    seen.add(node.nodeId)
    trace.push({ nodeId: node.nodeId, parentId, childIds: [...node.children] })
    node.children.forEach(id => visit(byId.get(id), node.nodeId))
  }
  if (roots.length !== 1 || byId.size !== representative.nodes.length) throw new Error("invalid-representative-tree")
  visit(roots[0], null)
  if (seen.size !== byId.size) throw new Error("invalid-representative-tree")
  return trace
}
function traceMatches(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && actual.every((t, i) => t && Object.keys(t).length === 3
    && Object.keys(t).every(k => ["nodeId", "parentId", "childIds"].includes(k))
    && t.nodeId === expected[i].nodeId && t.parentId === expected[i].parentId
    && JSON.stringify(t.childIds) === JSON.stringify(expected[i].childIds))
}
async function withPage(environment, suppliedBrowser, action) {
  let browser, context, output, phase = "browser-launch-failed"
  try {
    const { chromium } = await import("playwright")
    if (suppliedBrowser && suppliedBrowser.browserType?.() !== chromium) return result("unavailable", "unsupported-browser: a real Playwright Chromium browser is required")
    browser = suppliedBrowser ?? await chromium.launch({ headless: true })
    phase = "browser-runtime-failed"
    context = await browser.newContext({
      viewport: { width: environment.viewportLu.inline, height: environment.viewportLu.block },
      deviceScaleFactor: environment.dpr, locale: environment.typographyProfile.locale,
      serviceWorkers: "block", reducedMotion: "reduce", colorScheme: "light",
    })
    await context.route("**/*", route => route.abort("blockedbyclient"))
    const page = await context.newPage()
    const observed = await page.evaluate(() => ({ inline: innerWidth, block: innerHeight, dpr: devicePixelRatio }))
    const dprBound = Math.abs(Math.fround(environment.dpr) - environment.dpr)
      + Number.EPSILON * Math.max(1, Math.abs(environment.dpr))
    if (observed.inline !== environment.viewportLu.inline || observed.block !== environment.viewportLu.block
      || !Number.isFinite(environment.dpr) || environment.dpr <= 0
      || Math.abs(observed.dpr - environment.dpr) > dprBound) throw new Error("runtime-environment-mismatch")
    const browserEnvironment = { declaredDpr: environment.dpr, observedDpr: observed.dpr,
      maxAbsDprRepresentationError: dprBound, declaredPixelsPerLu: environment.pixelsPerLu }
    output = await action(page, browser.version(), browserEnvironment)
  } catch (error) { output = result("unavailable", phase, { detail: error.message }) }
  finally {
    try {
      if (context) await context.close()
      if (browser && !suppliedBrowser) await browser.close()
    } catch (error) { output = result("unavailable", "browser-cleanup-failed", { detail: error.message }) }
  }
  return freeze(output)
}
const documentFor = source => "<!doctype html><html><head><meta charset=\"utf-8\"><style>body{margin:0}</style></head><body>" + source + "</body></html>"
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

async function setDocumentLanguage(page, locale) {
  const value = await page.evaluate(language => { document.documentElement.lang = language; return document.documentElement.lang }, locale)
  return { kind: "controlled-runtime-boundary", name: "document-language", element: "html", attribute: "lang", value, sourceModified: false }
}

// Runs in Chromium. All geometry and ordering below are observations, never semantic allocations.
function observeGeometry({ trace, maxAbsErrorLu }) {
  const attr = "data-uiir-layout-node", marked = [...document.querySelectorAll("[" + attr + "]")]
  const entries = trace.map(t => {
    const matches = marked.filter(e => e.getAttribute(attr) === t.nodeId)
    if (matches.length !== 1) throw new Error("marker-not-exactly-once: " + t.nodeId)
    return { trace: t, element: matches[0] }
  })
  if (marked.length !== entries.length) throw new Error("unexpected-runtime-marker")
  const boundaries = [{ kind: "controlled-runtime-boundary", name: "body-margin-reset", css: "body{margin:0}", sourceModified: false },
    { kind: "unit-mapping", cssPixelsPerLu: 1 },
    { kind: "integer-quantization", fields: ["clientLeft", "clientTop", "clientWidth", "clientHeight", "scrollWidth", "scrollHeight"], maxAbsErrorLu: Math.max(0.5, maxAbsErrorLu) }]
  const box = (x, y, w, h, error = maxAbsErrorLu) => ({ inlineStartLu: x, blockStartLu: y, inlineExtentLu: w, blockExtentLu: h, maxAbsErrorLu: error })
  const number = value => Number.parseFloat(value) || 0
  const integerError = Math.max(0.5, maxAbsErrorLu)
  const records = entries.map(({ trace: t, element: e }) => {
    const parentId = e.parentElement?.getAttribute(attr) ?? null
    const childIds = [...e.children].map(c => c.getAttribute(attr)).filter(id => id !== null)
    if (parentId !== t.parentId || JSON.stringify(childIds) !== JSON.stringify(t.childIds)) throw new Error("runtime-marker-tree-mismatch: " + t.nodeId)
    const r = e.getBoundingClientRect(), s = getComputedStyle(e)
    if (s.direction !== "ltr" || s.writingMode !== "horizontal-tb" || s.transform !== "none") throw new Error("unsupported-runtime-coordinate-system")
    const pl = number(s.paddingLeft), pr = number(s.paddingRight), pt = number(s.paddingTop), pb = number(s.paddingBottom)
    const bl = number(s.borderLeftWidth), br = number(s.borderRightWidth), bt = number(s.borderTopWidth), bb = number(s.borderBottomWidth)
    // Only a scrollbar on the opposite axis can reduce this axis's padding box.
    // Non-scrolling axes retain fractional DOMRect precision; client integers remain on scroll metrics.
    const inlineQuantized = !["visible", "clip", "hidden"].includes(s.overflowY)
    const blockQuantized = !["visible", "clip", "hidden"].includes(s.overflowX)
    const inlineViewport = inlineQuantized ? e.clientWidth : Math.max(0, r.width - bl - br)
    const blockViewport = blockQuantized ? e.clientHeight : Math.max(0, r.height - bt - bb)
    const boxError = inlineQuantized || blockQuantized ? integerError + maxAbsErrorLu : maxAbsErrorLu
    const maxAbsErrorLuByAxis = {
      inline: inlineQuantized ? integerError + maxAbsErrorLu : maxAbsErrorLu,
      block: blockQuantized ? integerError + maxAbsErrorLu : maxAbsErrorLu,
    }
    const viewportBox = { ...box(r.x + bl, r.y + bt, inlineViewport, blockViewport, boxError), maxAbsErrorLuByAxis }
    const contentBox = box(viewportBox.inlineStartLu + pl, viewportBox.blockStartLu + pt,
      Math.max(0, inlineViewport - pl - pr), Math.max(0, blockViewport - pt - pb), boxError)
    const computedOverflow = { inline: s.overflowX, block: s.overflowY }
    const authored = { inline: e.style.overflowX, block: e.style.overflowY }
    if (authored.inline !== s.overflowX || authored.block !== s.overflowY) boundaries.push({ kind: "computed-overflow-coupling", nodeId: t.nodeId, authored, computed: computedOverflow })
    const clipping = [s.overflowX, s.overflowY].map(v => ["hidden", "clip", "scroll", "auto"].includes(v))
    const clipBox = clipping.every(Boolean) ? { ...viewportBox }
      : { status: "unavailable", reason: clipping.some(Boolean) ? "unbounded-clip-axis" : "no-observable-local-clip" }
    const clipAxes = Object.fromEntries(["inline", "block"].map((axis, index) => [axis, clipping[index]
      ? { status: "available", [axis + "StartLu"]: viewportBox[axis + "StartLu"],
        [axis + "ExtentLu"]: viewportBox[axis + "ExtentLu"], maxAbsErrorLu: maxAbsErrorLuByAxis[axis] }
      : { status: "unavailable", reason: "unbounded-clip-axis" }]))
    const node = { nodeId: t.nodeId, parentId, childIds, borderBox: box(r.x, r.y, r.width, r.height), contentBox, clipBox, clipAxes, viewportBox, computedOverflow,
      scroll: {
        inline: { viewportExtentLu: e.clientWidth, contentExtentLu: e.scrollWidth, offsetLu: e.scrollLeft, maxAbsErrorLu: integerError },
        block: { viewportExtentLu: e.clientHeight, contentExtentLu: e.scrollHeight, offsetLu: e.scrollTop, maxAbsErrorLu: integerError },
      }, paintOrder: { status: "unavailable", reason: "no-observable-overlap-witness" } }
    const variant = e.getAttribute("data-uiir-layout-variant")
    if (variant !== null) node.variantId = variant
    if (s.display === "grid" || s.display === "inline-grid") {
      const tracks = value => {
        if (value === "none") return []
        const parts = value.trim().split(/\s+/)
        if (!parts.every(v => /^\d+(?:\.\d+)?px$/.test(v))) throw new Error("unsupported-computed-grid-tracks")
        return parts.map(v => Number.parseFloat(v))
      }
      node.gridTracks = { inline: tracks(s.gridTemplateColumns), block: tracks(s.gridTemplateRows), maxAbsErrorLu }
    }
    return { element: e, rect: r, node }
  })
  // Context identity is the participating siblings' common ancestor context, never each child's context.
  const contextIds = new Map([[document.documentElement, "stacking-context:document"]])
  const createsContext = e => {
    const s = getComputedStyle(e), parentDisplay = e.parentElement ? getComputedStyle(e.parentElement).display : ""
    return e === document.documentElement || ["fixed", "sticky"].includes(s.position)
      || (s.zIndex !== "auto" && (s.position !== "static" || /flex|grid/.test(parentDisplay)))
      || Number(s.opacity) < 1 || s.transform !== "none" || s.filter !== "none" || s.perspective !== "none"
      || s.isolation === "isolate" || s.mixBlendMode !== "normal" || /paint|layout|strict|content/.test(s.contain)
      || /transform|opacity|filter|perspective/.test(s.willChange)
  }
  const contextFor = e => {
    while (e && !createsContext(e)) e = e.parentElement
    return e ?? document.documentElement
  }
  const contextId = e => {
    if (!contextIds.has(e)) contextIds.set(e, "stacking-context:" + (e.getAttribute(attr) ?? "anonymous-" + contextIds.size))
    return contextIds.get(e)
  }
  for (let i = 0; i < records.length; i++) for (let j = i + 1; j < records.length; j++) {
    const a = records[i], b = records[j]
    if (a.element.parentElement !== b.element.parentElement) continue
    const context = contextFor(a.element.parentElement)
    if (context !== contextFor(b.element.parentElement)) continue
    const left = Math.max(a.rect.left, b.rect.left, 0), right = Math.min(a.rect.right, b.rect.right, innerWidth)
    const top = Math.max(a.rect.top, b.rect.top, 0), bottom = Math.min(a.rect.bottom, b.rect.bottom, innerHeight)
    if (right <= left || bottom <= top) continue
    let found = false
    for (const fx of [0.5, 0.25, 0.75]) {
      for (const fy of [0.5, 0.25, 0.75]) {
        const x = left + (right - left) * fx, y = top + (bottom - top) * fy
        const hits = document.elementsFromPoint(x, y)
        const ai = hits.indexOf(a.element), bi = hits.indexOf(b.element)
        if (ai < 0 || bi < 0) continue
        const ids = [a.node.nodeId, b.node.nodeId]
        const witness = { id: "overlap:" + JSON.stringify([ids, x, y]), inlineLu: x, blockLu: y, nodeIds: ids,
          paintedNodeIds: hits.map(e => e.getAttribute(attr)).filter(id => id !== null) }
        for (const [entry, index] of [[a, ai], [b, bi]]) {
          const comparison = { stackingContextId: contextId(context), rank: hits.length - 1 - index, overlapWitness: witness, witness }
          if (entry.node.paintOrder.status !== "available") entry.node.paintOrder = { status: "available", ...comparison, comparisons: [] }
          entry.node.paintOrder.comparisons.push(comparison)
        }
        found = true
        break
      }
      if (found) break
    }
  }
  return { nodes: records.map(r => r.node), boundaries }
}

export async function collectWebGeometry(input, options = {}) {
  let snapshot
  try { snapshot = freeze(structuredClone(input)) }
  catch { return result("inconclusive", "invalid-input-snapshot: input must be structured-cloneable") }
  const audit = auditLayoutArtifact(snapshot)
  if (audit.status !== "pass") return result("unavailable", "artifact-audit-failed", { audit })
  if (snapshot.target !== "web") return result("inconclusive", "unsupported-target: geometry collection requires Web")
  const issue = environmentIssue(snapshot.environment)
  if (issue) return result("inconclusive", issue)
  const maxAbsErrorLu = options.maxAbsErrorLu
  if (!finite(maxAbsErrorLu)) return result("inconclusive", "missing-or-invalid-max-absolute-error: maxAbsErrorLu must be explicit, finite and nonnegative")
  let trace
  try { trace = traceFor(snapshot.representative) }
  catch (error) { return result("unavailable", error.message) }
  if (!traceMatches(snapshot.lowering.traceMap, trace)) return result("unavailable", "trace-map-mismatch")
  if (options.environment !== undefined && digest(options.environment) !== digest(snapshot.environment)) return result("inconclusive", "options-environment-mismatch")
  const environment = snapshot.environment, artifactDigest = hash(snapshot.lowering.source)
  const traceManifestDigest = digest(snapshot.lowering.traceMap), environmentDigest = digest(environment)
  return withPage(environment, options.browser, async (page, browserVersion, runtimeEnvironment) => {
    await page.setContent(documentFor(snapshot.lowering.source), { waitUntil: "load" })
    const languageBoundary = await setDocumentLanguage(page, environment.typographyProfile.locale)
    await settle(page)
    const observed = await page.evaluate(observeGeometry, { trace, maxAbsErrorLu })
    observed.boundaries.push(languageBoundary)
    observed.boundaries.push({ kind: "device-scale-observation", declaredDpr: runtimeEnvironment.declaredDpr, observedDpr: runtimeEnvironment.observedDpr, maxAbsDprRepresentationError: runtimeEnvironment.maxAbsDprRepresentationError, declaredPixelsPerLu: environment.pixelsPerLu })
    const variantId = observed.nodes.find(n => n.variantId !== undefined)?.variantId
    return { version: "uiir.layout.geometry.v1", kind: "runtime-geometry", status: "available", environment,
      adapterVersion: WEB_GEOMETRY_ADAPTER_VERSION, browserVersion, browserEnvironment: runtimeEnvironment, artifactDigest, traceManifestDigest, environmentDigest, maxAbsErrorLu,
      binding: { browserVersion, adapterBuild: ADAPTER_BUILD, adapterVersion: WEB_GEOMETRY_ADAPTER_VERSION,
        environmentDigest, artifactHash: artifactDigest, traceDigest: traceManifestDigest,
        representativeDigest: digest(snapshot.representative), declarationDigest: digest(snapshot.declaration) },
      ...observed, ...(variantId === undefined ? {} : { variantId }) }
  })
}

// Independent analytic controls: no lowerer, representative, acceptance dataset, or acceptance source.
const CALIBRATION_SOURCE = `
<div id="fractional" style="position:absolute;left:0.13px;top:1.17px;width:13.37px;height:9.23px"></div>
<div id="spacing" style="position:absolute;left:0;top:20px;display:flex;align-items:center;width:101.37px;height:11.37px;gap:3.13px">
 <div id="space-a" style="flex:1 1 0;min-width:0;height:3.13px"></div><div id="space-b" style="flex:1 1 0;min-width:0;height:5.17px"></div>
</div>
<div id="anchor-host" style="position:absolute;left:0;top:40px;width:70.37px;height:25.13px">
 <div id="anchor" style="position:absolute;right:3.17px;bottom:2.19px;width:7.13px;height:5.17px"></div>
</div>
<div id="grid" style="position:absolute;left:0;top:80px;display:grid;width:101.37px;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:3.13px;row-gap:2.17px;grid-auto-rows:max-content;align-items:start">
 <div id="cell-a" style="width:7.11px;height:9.17px"></div><div id="cell-b" style="width:11.13px;height:13.23px"></div><div id="cell-c" style="width:5.19px;height:7.31px"></div>
</div>
<div id="scroll" style="position:absolute;left:0;top:120px;box-sizing:border-box;width:31.37px;height:21.23px;padding:2.13px 3.17px;border:1.11px solid;overflow:scroll">
 <div id="scroll-child" style="width:70.13px;height:50.19px"></div>
</div>
<div id="bounds-min" style="position:absolute;left:0;top:180px;width:1px;min-width:17.17px;height:1px"></div>
<div id="bounds-max" style="position:absolute;left:0;top:190px;width:100px;max-width:19.19px;height:1px"></div>
<div id="ratio" style="position:absolute;left:0;top:200px;width:25.37px;aspect-ratio:2/1"></div>
<div id="layers" style="position:fixed;left:0;top:0;width:1px;height:1px;isolation:isolate;z-index:1000">
 <div id="lower" style="position:absolute;left:0.125px;top:0.125px;width:0.5px;height:0.5px;z-index:1"></div>
 <div id="upper" style="position:absolute;left:0.25px;top:0.125px;width:0.5px;height:0.5px;z-index:2"></div>
</div>`
function observeCalibration() {
  const el = id => document.getElementById(id), rect = id => el(id).getBoundingClientRect()
  const r = rect("fractional"), host = rect("spacing"), a = rect("space-a"), b = rect("space-b")
  const anchorHost = rect("anchor-host"), anchor = rect("anchor"), g = rect("grid")
  const c = rect("cell-c"), cb = rect("cell-b"), sc = el("scroll"), sr = rect("scroll"), child = rect("scroll-child")
  const css = getComputedStyle(sc), gridCss = getComputedStyle(el("grid"))
  const columns = gridCss.gridTemplateColumns.split(/\s+/).map(Number.parseFloat), rows = gridCss.gridTemplateRows.split(/\s+/).map(Number.parseFloat)
  if (columns.length !== 2 || rows.length !== 2 || ![...columns, ...rows].every(Number.isFinite)) throw new Error("unsupported-calibration-grid-tracks")
  const hits = document.elementsFromPoint(0.4375, 0.375), lower = hits.indexOf(el("lower")), upper = hits.indexOf(el("upper"))
  if (lower < 0 || upper < 0) throw new Error("unobservable-calibration-layer-order")
  const lo = rect("lower"), up = rect("upper"), ratio = rect("ratio")
  const paddingX = parseFloat(css.paddingLeft) + parseFloat(css.paddingRight)
  const paddingY = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom)
  const clientContentWidth = sc.clientWidth - paddingX, clientContentHeight = sc.clientHeight - paddingY
  const scrollbars = { inline: sc.offsetWidth - sc.clientWidth - parseFloat(css.borderLeftWidth) - parseFloat(css.borderRightWidth),
    block: sc.offsetHeight - sc.clientHeight - parseFloat(css.borderTopWidth) - parseFloat(css.borderBottomWidth) }
  const media = matchMedia("(min-width: " + innerWidth + "px)").matches && !matchMedia("(min-width: " + (innerWidth + 1) + "px)").matches
  return {
    "size-policy": [r.x - 0.13, r.y - 1.17, r.width - 13.37, r.height - 9.23, a.width - (101.37 - 3.13) / 2],
    "size-bounds": [rect("bounds-min").width - 17.17, rect("bounds-max").width - 19.19],
    ordered: [b.x - a.right - 3.13], gap: [b.x - a.right - 3.13],
    alignment: [a.y - host.y - (11.37 - 3.13) / 2, b.y - host.y - (11.37 - 5.17) / 2],
    overlap: [Math.min(lo.right, up.right) - Math.max(lo.left, up.left) - 0.375],
    anchor: [anchorHost.right - anchor.right - 3.17, anchorHost.bottom - anchor.bottom - 2.19],
    "layer-order": [upper < lower ? 0 : 1],
    "track-equality": [columns[0] - columns[1], columns[0] - (101.37 - 3.13) / 2],
    "cell-assignment": [cb.x - g.x - columns[0] - 3.13, c.y - g.y - rows[0] - 2.17],
    "grid-row-sizing": [rows[0] - 13.23, rows[1] - 7.31],
    containment: [child.x - sr.x - parseFloat(css.borderLeftWidth) - 3.17, child.y - sr.y - parseFloat(css.borderTopWidth) - 2.13],
    overflow: [sc.scrollWidth - (70.13 + paddingX), sc.scrollHeight - (50.19 + paddingY)],
    "scroll-viewport": [clientContentWidth + paddingX + scrollbars.inline + parseFloat(css.borderLeftWidth) + parseFloat(css.borderRightWidth) - 31.37,
      clientContentHeight + paddingY + scrollbars.block + parseFloat(css.borderTopWidth) + parseFloat(css.borderBottomWidth) - 21.23],
    "content-extent": [sc.scrollWidth - (70.13 + paddingX), sc.scrollHeight - (50.19 + paddingY)],
    "responsive-selection": [media ? 0 : 1], "aspect-ratio": [ratio.width - 2 * ratio.height],
  }
}
export async function calibrateWebGeometry(environment, options = {}) {
  let snapshot, caps
  try { snapshot = freeze(structuredClone(environment)); caps = freeze(structuredClone(options.maxToleranceLuByRelation)) }
  catch { return result("inconclusive", "invalid-calibration-profile: environment and tolerance caps must be structured-cloneable") }
  const issue = environmentIssue(snapshot)
  if (issue) return result("inconclusive", issue)
  const maxAbsErrorLu = options.maxAbsErrorLu
  if (!finite(maxAbsErrorLu)) return result("inconclusive", "missing-or-invalid-max-absolute-error: maxAbsErrorLu must be explicit, finite and nonnegative")
  if (!caps || Array.isArray(caps) || typeof caps !== "object" || !RELATIONS.every(kind => Object.hasOwn(caps, kind) && finite(caps[kind]))) return result("inconclusive", "missing-or-invalid-relation-caps: every relation requires an explicit finite nonnegative maximum")
  const environmentDigest = digest(snapshot)
  return withPage(snapshot, options.browser, async (page, browserVersion, browserEnvironment) => {
    await page.setContent(documentFor(CALIBRATION_SOURCE), { waitUntil: "load" })
    const languageBoundary = await setDocumentLanguage(page, snapshot.typographyProfile.locale)
    await settle(page)
    const residuals = await page.evaluate(observeCalibration)
    const relations = {}, exceeded = []
    for (const kind of RELATIONS) {
      const values = residuals[kind]
      if (!Array.isArray(values) || !values.length || !values.every(Number.isFinite)) return result("inconclusive", "unsupported-calibration-relation: " + kind)
      const baseline = ["overflow", "scroll-viewport", "content-extent", "containment"].includes(kind) ? Math.max(0.5, maxAbsErrorLu) : Math.max(1 / 64, maxAbsErrorLu)
      const residualEnvelopeLu = Math.max(...values.map(Math.abs)) + baseline
      relations[kind] = { residualEnvelopeLu, maxToleranceLu: caps[kind] }
      if (residualEnvelopeLu > caps[kind]) exceeded.push(kind)
    }
    const source = { kind: "independent-calibration", caseIds: ["fractional-rect-v1", "fractional-spacing-alignment-v1", "anchor-v1", "grid-tracks-cells-rows-v1", "scroll-padding-border-v1", "min-max-v1", "aspect-ratio-v1", "hit-test-layer-v1", "viewport-media-v1"] }
    const id = digest({ adapterBuild: ADAPTER_BUILD, environmentDigest, browserVersion, browserEnvironment, source, relations })
    return { version: "uiir.layout.geometry.calibration.v1", status: exceeded.length ? "inconclusive" : "available", id, source,
      environmentDigest, adapterVersion: WEB_GEOMETRY_ADAPTER_VERSION, browserVersion, browserEnvironment,
      binding: { browserVersion, adapterBuild: ADAPTER_BUILD, adapterVersion: WEB_GEOMETRY_ADAPTER_VERSION, environmentDigest },
      relations, boundaries: [languageBoundary], maxAbsErrorLu, quantizationBaselineLu: { rect: 1 / 64, client: 0.5 },
      ...(exceeded.length ? { reason: "calibration-envelope-exceeds-explicit-cap", exceededRelations: exceeded } : {}) }
  })
}
