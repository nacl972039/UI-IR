// Phase 2A read-only artifact source locator (spec 3.4).
// It re-lowers the representative with the frozen certified lowering to get a reference artifact A*, parses A and A*
// inside the certified Web subset, and reports per-node declaration differences as loci. It never decides a verdict
// (the Oracle does), never returns reference parameter values, and returns an empty difference instead of guessing.
import { lowerLayoutArtifact } from "../layout-internal/layout-lowering.js"
import { phase2aCanonicalDigest } from "./attribution.js"

// Certified Web style properties, checked against the real output of layout-lowering.js web().
// Each maps to the declaration field it lowers from; null means no patchable declaration field.
const PROPERTY_FIELD = {
  "box-sizing": null, direction: null, "writing-mode": null,
  "min-width": "size.inline", width: "size.inline", "max-width": "size.inline",
  "min-height": "size.block", height: "size.block", "max-height": "size.block",
  flex: "main-axis", "flex-shrink": "main-axis",
  "overflow-x": "overflow.inline", "overflow-y": "overflow.block",
  "font-family": "content", "font-size": "content", "line-height": "content", "font-weight": "content",
  "letter-spacing": "content", "white-space": "content", "overflow-wrap": "content",
  padding: "padding", gap: "gap",
  display: "primitive.value.kind", "flex-direction": "primitive.value.axis", "flex-wrap": "primitive.value.kind",
  "align-items": "primitive.value.alignment",
  "grid-template-columns": "primitive.value.columns",
  "grid-template-rows": "primitive.value.rowSizing", "grid-auto-rows": "primitive.value.rowSizing",
  "align-content": "primitive.value.rowSizing",
  position: "anchor.edge", left: "anchor.insets.inline", right: "anchor.insets.inline",
  top: "anchor.insets.block", bottom: "anchor.insets.block", "z-index": "layerOrder",
}
const ATTRIBUTES = new Set(["data-uiir-layout-node", "data-uiir-layout-variant", "data-uiir-layout-path",
  "data-uiir-layout-contract", "style"])
const ATTRIBUTE_FIELD = {
  "data-uiir-layout-variant": "@responsive.variants", "data-uiir-layout-path": "@responsive.variants",
  "data-uiir-layout-contract": null,
}
const SCRIPT_OPEN = "<script>"
const SCRIPT_CLOSE = "</script>\n"

class ParseError extends Error {}
const need = (condition) => { if (!condition) throw new ParseError("locator-parse") }

// Strict parser for the certified Web subset. Offsets are absolute positions in the source string.
function parseWeb(source) {
  need(typeof source === "string")
  let offset = 0
  let script = null
  if (source.startsWith(SCRIPT_OPEN)) {
    const close = source.indexOf(SCRIPT_CLOSE)
    need(close > 0)
    script = { text: source.slice(SCRIPT_OPEN.length, close), start: SCRIPT_OPEN.length, end: close }
    offset = close + SCRIPT_CLOSE.length
  }
  const nodes = []
  const attribute = /\s([a-z][a-z0-9-]*)="([^"<>\r\n]*)"/y
  const parseDiv = (parent) => {
    need(source.startsWith("<div", offset))
    const tagStart = offset
    offset += 4
    const attrs = {}
    while (source[offset] !== ">") {
      attribute.lastIndex = offset
      const match = attribute.exec(source)
      need(match && match.index === offset && ATTRIBUTES.has(match[1]) && !Object.hasOwn(attrs, match[1]))
      const valueStart = offset + match[0].indexOf('"') + 1
      attrs[match[1]] = { value: match[2], start: valueStart, end: valueStart + match[2].length }
      offset += match[0].length
    }
    offset++
    need(attrs.style)
    const rules = new Map()
    let cursor = attrs.style.start
    for (const text of attrs.style.value.split(";")) {
      const colon = text.indexOf(":")
      need(colon > 0 && colon < text.length - 1)
      const property = text.slice(0, colon)
      need(/^[a-z-]+$/.test(property) && Object.hasOwn(PROPERTY_FIELD, property) && !rules.has(property))
      rules.set(property, { value: text.slice(colon + 1), start: cursor, end: cursor + text.length })
      cursor += text.length + 1
    }
    const node = { marker: attrs["data-uiir-layout-node"]?.value ?? null, parent, attrs, rules,
      tag: { start: tagStart, end: offset }, childMarkers: [], text: null }
    nodes.push(node)
    let text = ""
    let textStart = null
    while (!source.startsWith("</div>", offset)) {
      need(offset < source.length)
      if (source.startsWith("<div", offset)) node.childMarkers.push(parseDiv(node.marker))
      else {
        const next = source.indexOf("<", offset)
        need(next > offset)
        if (textStart === null) textStart = offset
        text += source.slice(offset, next)
        offset = next
      }
    }
    node.text = { value: text, start: textStart ?? offset, end: textStart === null ? offset : textStart + text.length }
    offset += "</div>".length
    return node.marker
  }
  parseDiv(null)
  need(source.slice(offset) === "\n" || offset === source.length)
  return { script, nodes }
}

function coverageMatches(actual, reference) {
  if (actual.nodes.length !== reference.nodes.length) return false
  const markers = actual.nodes.map((node) => node.marker)
  if (markers.some((marker) => typeof marker !== "string") || new Set(markers).size !== markers.length) return false
  const byMarker = new Map(actual.nodes.map((node) => [node.marker, node]))
  return reference.nodes.every((ref) => {
    const node = byMarker.get(ref.marker)
    return node && node.parent === ref.parent && node.childMarkers.join("\u0000") === ref.childMarkers.join("\u0000")
  })
}

// flex / flex-shrink lower the size policy on the parent's main axis (structure, not a parameter value).
function fieldOf(property, refNode, refByMarker) {
  const field = PROPERTY_FIELD[property]
  if (field !== "main-axis") return field
  const direction = refByMarker.get(refNode.parent)?.rules.get("flex-direction")?.value
  return direction === "row" ? "size.inline" : direction === "column" ? "size.block" : null
}

const diff = (nodeId, field, property, range, actualText) => ({
  nodeId, field, property, traceRange: { start: range.start, end: range.end },
  actualDigest: phase2aCanonicalDigest(actualText ?? null),
})

function differences(actual, reference) {
  const out = []
  if ((actual.script?.text ?? null) !== (reference.script?.text ?? null)) {
    out.push(diff(null, "@responsive.variants", "script", actual.script ?? { start: 0, end: 0 }, actual.script?.text))
  }
  const byMarker = new Map(actual.nodes.map((node) => [node.marker, node]))
  const refByMarker = new Map(reference.nodes.map((node) => [node.marker, node]))
  for (const ref of reference.nodes) {
    const node = byMarker.get(ref.marker)
    for (const key of Object.keys(ATTRIBUTE_FIELD)) {
      const left = node.attrs[key]
      if ((left?.value ?? null) !== (ref.attrs[key]?.value ?? null)) {
        out.push(diff(ref.marker, ATTRIBUTE_FIELD[key], "attr:" + key, left ?? node.tag, left?.value))
      }
    }
    const properties = [...ref.rules.keys(), ...[...node.rules.keys()].filter((key) => !ref.rules.has(key))]
    for (const property of properties) {
      const left = node.rules.get(property)
      if ((left?.value ?? null) === (ref.rules.get(property)?.value ?? null)) continue
      out.push(diff(ref.marker, fieldOf(property, ref, refByMarker), property, left ?? node.attrs.style, left?.value))
    }
    if (node.text.value !== ref.text.value) out.push(diff(ref.marker, "content", "text", node.text, node.text.value))
  }
  return out
}

const stop = (status, reason) => ({ status, reason, diffs: [] })

export function phase2aLocateArtifact(input) {
  if (input?.target !== "web") return stop("unsupported", "target-outside-certified-web-subset")
  let actual
  try { actual = parseWeb(input.source) } catch (error) {
    if (error instanceof ParseError) return stop("unlocatable", "parse-failed")
    throw error
  }
  const lowering = lowerLayoutArtifact({ representative: input.representative, declaration: input.declaration,
    target: "web", environment: input.environment, lossBudget: input.lossBudget })
  if (lowering.status !== "pass") return stop("unlocatable", "reference-lowering-unsupported")
  let reference
  try { reference = parseWeb(lowering.source) } catch (error) {
    if (error instanceof ParseError) return stop("unlocatable", "reference-lowering-unsupported")
    throw error
  }
  if (!coverageMatches(actual, reference)) return stop("unlocatable", "marker-coverage-mismatch")
  const diffs = differences(actual, reference)
  return { status: diffs.length === 0 ? "consistent" : "located", diffs }
}
