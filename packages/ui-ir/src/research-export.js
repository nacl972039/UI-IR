import {
  createResearchBundleFromBenchmark,
  renderResearchBundleMarkdown,
  renderResearchNoteMarkdown,
} from "./research.js"
import {
  toLegacyScreen,
  createUiIrDocument,
  renderComposeKt,
  renderFlutterDart,
  renderSwiftUi,
} from "./core.js"
import { validateUiIrCase } from "./validation.js"
import { buildWebRuntimeDescriptor, buildWebRuntimeHook } from "./web-runtime.js"

export const UI_IR_RESEARCH_EXPORT_VERSION = "0.1"

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function resolve(tokens, ref) {
  const parts = String(ref || "").split(".")
  let current = tokens
  for (const part of parts) {
    if (current && Object.prototype.hasOwnProperty.call(current, part)) current = current[part]
    else return ""
  }
  if (current && typeof current === "object") {
    if (Object.prototype.hasOwnProperty.call(current, "$value")) return String(current.$value ?? "")
    if (Object.prototype.hasOwnProperty.call(current, "value")) return String(current.value ?? "")
  }
  return String(current ?? "")
}

function dpToPx(value) {
  const match = String(value || "").match(/-?\d+(\.\d+)?/)
  return match ? parseFloat(match[0]) : 0
}

function escapeHtmlAttribute(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function escapeHtmlText(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function normalizeComponentType(node) {
  const aliases = {
    button: "Button",
    card: "Card",
    container: "Card",
    image: "Image",
    input: "Input",
    list: "List",
    progressbar: "ProgressBar",
    sheet: "Sheet",
    slider: "Slider",
    switch: "Switch",
    text: "Text",
  }
  const values = [node?.type, node?.legacyType, node?.component, node?.kind].filter((value) => value != null && String(value).trim() !== "")
  for (const value of values) {
    const normalized = String(value).trim().toLowerCase().replace(/[\s_-]+/g, "")
    if (aliases[normalized]) return aliases[normalized]
  }
  return String(values[0] || "")
}

function accessibilityAttributes(node) {
  const accessibility = node?.accessibility || {}
  const attributes = []
  const ariaLabel = accessibility["aria-label"] ?? accessibility.label ?? node?.props?.["aria-label"]
  const role = accessibility.role ?? node?.role
  if (ariaLabel != null && String(ariaLabel) !== "") {
    attributes.push(' aria-label="' + escapeHtmlAttribute(ariaLabel) + '"')
  }
  if (role != null && String(role) !== "") {
    attributes.push(' role="' + escapeHtmlAttribute(role) + '"')
  }
  return attributes.join("")
}

function nodeContent(node, keys) {
  for (const key of keys) {
    const value = key === "props.label"
      ? node?.props?.label
      : key === "props.content"
        ? node?.props?.content
        : key === "text"
          ? node?.text
          : node?.[key]
    if (value !== undefined && value !== null && String(value) !== "") return value
  }
  return ""
}
function traceAttributes(node, traceable, slotName = null) {
  if (!traceable || !node?.id) return ""
  const slot = slotName ? " data-ui-ir-slot=\"" + escapeHtmlAttribute(slotName) + "\"" : ""
  return " data-ui-ir-id=\"" + escapeHtmlAttribute(node.id) + "\" data-ui-ir-kind=\"" + escapeHtmlAttribute(node.__uiIrKind || node.kind || node.type || "") + "\"" + slot
}

function attachTraceKinds(canonical, legacy) {
  if (!canonical || !legacy) return legacy
  legacy.__uiIrKind = canonical.kind || canonical.type || ""
  const canonicalChildren = Array.isArray(canonical.children) ? canonical.children : []
  const legacyChildren = Array.isArray(legacy.children) ? legacy.children : []
  for (let index = 0; index < legacyChildren.length; index += 1) {
    attachTraceKinds(canonicalChildren[index], legacyChildren[index])
  }
  return legacy
}

function serializeTraceManifest(document) {
  return JSON.stringify({
    version: "0.1",
    kind: "ui-ir-trace-manifest",
    target: "web",
    document,
  })
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
}

function serializeRuntimeDescriptor(descriptor) {
  return JSON.stringify(descriptor)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
}

function shadowCss(tokens, variant) {
  const up = resolve(tokens, "shadow.up")
  const dn = resolve(tokens, "shadow.dn")
  if (variant === "convex") return "inset 2px 2px 4px " + up + ", inset -2px -2px 4px " + dn
  if (variant === "concave") return "inset 3px 3px 6px " + dn + ", inset -3px -3px 6px " + up
  if (variant === "flat") return "3px 3px 8px " + up + ", -3px -3px 8px " + dn
  return "none"
}

function childrenHtml(node, tokens, indent, options) {
  const children = [...(Array.isArray(node.children) ? node.children : [])]
  if (options.renderSlots) {
    for (const [slotName, values] of Object.entries(node.slots || {})) {
      if (Array.isArray(values)) {
        for (const child of values) children.push({ ...child, __uiIrSlotName: slotName })
      }
    }
  }
  if (children.length === 0) return ""
  return children.map((child) => nodeToHtml(child, tokens, indent, options)).join("\n") + "\n"
}

function nodeToHtml(node, tokens, indent, options = {}) {
  const props = node.props || {}
  const bg = resolve(tokens, "color.bg")
  const radius = dpToPx(resolve(tokens, "radius." + (props.radius || "sm")))
  const shadow = shadowCss(tokens, props.variant || "flat")
  const trace = traceAttributes(node, options.traceable, node.__uiIrSlotName)
  const accessibility = accessibilityAttributes(node)
  const type = normalizeComponentType(node)

  switch (type) {
    case "Button":
      return indent + '<button class="btn"' + trace + accessibility + ' style="border-radius:' + radius + 'px;background:' + bg + ';box-shadow:' + shadow + '">' + escapeHtmlText(nodeContent(node, ["props.label", "props.content", "text"]) || "按钮") + "</button>"
    case "Card":
      return indent + '<div class="card"' + trace + accessibility + ' style="border-radius:' + radius + 'px;background:' + bg + ';box-shadow:' + shadow + '">\n' + childrenHtml(node, tokens, indent + "  ", options) + indent + "</div>"
    case "Input":
      return indent + '<input class="input"' + trace + accessibility + ' placeholder="' + escapeHtmlAttribute(props.placeholder || "") + '" style="border-radius:' + radius + 'px;background:' + bg + ';box-shadow:' + shadow + '" />'
    case "Text": {
      const sizes = { sm: 13, base: 15, lg: 18, title: 26 }
      const weights = { regular: 400, medium: 500, bold: 700 }
      return indent + '<div class="txt"' + trace + accessibility + ' style="font-size:' + (sizes[props.size || "base"]) + 'px;font-weight:' + (weights[props.weight || "regular"]) + ';color:' + resolve(tokens, "color.text-primary") + '">' + escapeHtmlText(nodeContent(node, ["props.content", "text"])) + "</div>"
    }
    case "List":
      return indent + '<div class="list"' + trace + accessibility + ' style="display:flex;flex-direction:column;gap:' + dpToPx(resolve(tokens, "space." + (props.gap || "md"))) + 'px">\n' + childrenHtml(node, tokens, indent + "  ", options) + indent + "</div>"
    case "Sheet":
      return indent + '<div class="sheet"' + trace + accessibility + ' style="border-radius:24px;background:' + bg + ';box-shadow:' + shadow + '">\n' + childrenHtml(node, tokens, indent + "  ", options) + indent + "</div>"
    case "Slider":
      return indent + '<div class="slider"' + trace + ' style="background:' + bg + ';box-shadow:' + shadowCss(tokens, "concave") + '"><div style="width:' + (props.value || 0) + '%;background:' + resolve(tokens, "color.status-normal") + '"></div></div>'
    case "ProgressBar":
      return indent + '<div class="progress"' + trace + ' style="background:' + bg + ';box-shadow:' + shadowCss(tokens, "concave") + '"><div style="width:' + (props.value || 0) + '%;background:' + resolve(tokens, "color.status-normal") + '"></div></div>'
    case "Switch":
      return indent + '<div class="switch"' + trace + ' style="background:' + (props.checked ? resolve(tokens, "color.status-normal") : bg) + ';box-shadow:' + shadowCss(tokens, "concave") + '"></div>'
    case "Icon":
      return indent + '<div class="icon"' + trace + ' style="background:' + bg + ';box-shadow:' + shadow + ';color:' + resolve(tokens, "color.text-primary") + '">' + (props.glyph || "+") + "</div>"
    case "Image":
      return indent + '<div class="image"' + trace + ' style="border-radius:' + radius + 'px;background:' + bg + ';box-shadow:' + shadow + '">' + (props.src ? '<img src="' + escapeHtmlAttribute(props.src) + '"/>' : "图片占位") + "</div>"
    default:
      return indent + "<!-- 未知组件 " + escapeHtmlText(type) + " (unsupported UI-IR component, id=" + escapeHtmlText(node?.id || "") + ") -->"
  }
}

export function renderWebHtml(doc, options = {}) {
  const legacyScreen = toLegacyScreen(doc && doc.screen ? doc.screen : { kind: "Screen", id: "root", children: [] })
  if (options.traceable && doc?.screen) attachTraceKinds(doc.screen, legacyScreen)
  const tokens = (doc && doc.tokens) || {}
  const body = nodeToHtml(legacyScreen, tokens, "    ", options)
  const traceManifest = options.traceable ? '  <script type="application/ui-ir+json" data-ui-ir-manifest="0.1">' + serializeTraceManifest(doc) + "</script>\n" : ""
  const runtime = options.runtime === "workflow" && doc ? '  <script type="application/ui-ir+json" data-ui-ir-runtime="workflow">' + serializeRuntimeDescriptor(buildWebRuntimeDescriptor(doc)) + "</script>\n  <script>" + buildWebRuntimeHook(doc) + "</script>\n" : ""

  return '<!DOCTYPE html>\n' +
    '<html lang="zh-CN">\n' +
    '<head>\n' +
    '<meta charset="UTF-8" />\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n' +
    '<title>UI-IR 导出</title>\n' +
    '<style>\n' +
    '  body { margin:0; background:' + (resolve(tokens, "color.bg-sunken") || "#e0e4ea") + '; font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif; display:flex; justify-content:center; padding:40px; }\n' +
    '  .phone { width:390px; background:' + resolve(tokens, "color.bg") + '; border-radius:32px; padding:24px; box-shadow:0 20px 50px rgba(0,0,0,0.15); }\n' +
    '</style>\n' +
    traceManifest +
    runtime +
    '</head>\n' +
    '<body>\n' +
    '  <div class="phone">\n' +
    body +
    '  </div>\n' +
    '</body>\n' +
    '</html>'
}

export function renderTraceableWebHtml(doc, options = {}) {
  return renderWebHtml(doc, { traceable: true, ...options })
}

export function createUiIrTraceManifest(document, target) {
  const cloneDocument = document && typeof document === "object"
    ? typeof structuredClone === "function"
      ? structuredClone(document)
      : JSON.parse(JSON.stringify(document))
    : null
  return {
    version: "0.1",
    kind: "ui-ir-trace-manifest",
    target: String(target || ""),
    document: cloneDocument,
  }
}

function renderPlatformCode(doc, platform) {
  if (platform === "swiftui") return renderSwiftUi(doc)
  if (platform === "flutter") return renderFlutterDart(doc)
  if (platform === "web") return renderWebHtml(doc)
  return renderComposeKt(doc)
}

function buildBaseCaseId(caseId, platform, screen) {
  const source = String(caseId || (screen && screen.id) || "screen").replace(/[^a-zA-Z0-9._-]+/g, "-")
  return source
}

function publicationFiles(bundle) {
  const publication = bundle?.publication || {}
  return [publication.paper, publication.patent, publication.copyright]
    .filter(Boolean)
    .map((draft) => ({
      kind: draft.kind,
      filename: draft.filename,
      mime: 'text/markdown',
      text: draft.markdown,
    }))
}

export async function buildResearchExportPack(screen, tokens, options = {}) {
  const platform = String(options.platform || "compose")
  const caseId = buildBaseCaseId(options.caseId, platform, screen)
  const doc = createUiIrDocument({
    name: screen && screen.id ? screen.id : "screen",
    screen,
    tokens,
    sourceUiMdPath: options.sourceUiMdPath || "UI.md",
    provenance: options.provenance,
    lossBudget: options.lossBudget,
    capabilities: options.capabilityMatrix,
    states: options.states,
    events: options.events,
    transitions: options.transitions,
    bindings: options.bindings,
    extensions: options.extensions,
  })

  const projectedCode = options.projectedCode || renderPlatformCode(doc, platform)
  const report = await validateUiIrCase(
    {
      caseId,
      platform,
      sourceDoc: doc,
      projectedCode,
      capabilityMatrix: options.capabilityMatrix,
    },
    {
      capabilityMatrix: options.capabilityMatrix,
      semanticScorer: options.semanticScorer,
    },
  )

  const reports = [report]
  const theoryDeltas = report.theoryDelta ? [report.theoryDelta] : []
  const bundle = createResearchBundleFromBenchmark({ reports, theoryDeltas }, options)
  const researchNote = report.researchNote || null

  return {
    version: UI_IR_RESEARCH_EXPORT_VERSION,
    caseId,
    platform,
    projectedCode,
    report,
    researchNote,
    researchBundle: bundle,
    files: [
      {
        kind: "validation-report",
        filename: caseId + ".validation-report.json",
        mime: "application/json",
        text: JSON.stringify(report, null, 2),
      },
      {
        kind: "research-note",
        filename: caseId + ".research-note.md",
        mime: "text/markdown",
        text: researchNote ? renderResearchNoteMarkdown(researchNote) : "# Research Note\n\n- Case: " + caseId + "\n- Platform: " + platform + "\n- Verdict: " + report.verdict + "\n\nNo research note was generated because this case passed validation.",
      },
      {
        kind: "research-bundle",
        filename: caseId + ".research-bundle.md",
        mime: "text/markdown",
        text: renderResearchBundleMarkdown(bundle),
      },
      ...publicationFiles(bundle),
    ],
  }
}

export function cloneResearchExportPack(pack) {
  return clone(pack)
}
