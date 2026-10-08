import { normalizeIntent } from "./semantic.js"

export const UI_IR_VERSION = "0.1"

export const CORE_PRIMITIVES = Object.freeze([
  "Screen",
  "Container",
  "Component",
  "Token",
  "Asset",
  "Content",
  "State",
  "Event",
  "Transition",
  "Binding",
])

const META_KEYS = ["role", "subRole", "themeMark", "tokens", "deleted", "accessibility"]
const CONTAINER_TYPES = new Set(["List", "Card", "Sheet"])

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function copyMeta(node) {
  const out = {}
  for (const key of META_KEYS) {
    if (Object.prototype.hasOwnProperty.call(node, key) && node[key] !== undefined) {
      out[key] = clone(node[key])
    }
  }
  return out
}

function readTokenValue(value) {
  if (!isRecord(value)) return value
  if (Object.prototype.hasOwnProperty.call(value, "$value")) return value.$value
  if (Object.prototype.hasOwnProperty.call(value, "value")) return value.value
  return value
}

function flattenTokenGroup(group, prefix = "", out = []) {
  if (!isRecord(group)) return out
  for (const [key, value] of Object.entries(group)) {
    const path = prefix ? prefix + "." + key : key
    if (isRecord(value) && (Object.prototype.hasOwnProperty.call(value, "$value") || Object.prototype.hasOwnProperty.call(value, "value"))) {
      out.push({ path, value: readTokenValue(value) })
    } else if (isRecord(value)) {
      flattenTokenGroup(value, path, out)
    } else {
      out.push({ path, value })
    }
  }
  return out
}

function joinLines(lines) {
  return lines.join("\n")
}

function legacyToCanonical(node, isRoot = false) {
  const meta = copyMeta(node)
  const props = clone(node.props || {})
  const children = Array.isArray(node.children) ? node.children.map((child) => legacyToCanonical(child, false)) : []
  const slots = isRecord(node?.slots)
    ? Object.fromEntries(Object.entries(node.slots).map(([name, values]) => [name, Array.isArray(values) ? values.map((child) => legacyToCanonical(child, false)) : []]))
    : undefined
  if (slots) meta.slots = slots

  if (isRoot || node.id === "root" || node.type === "List") {
    return {
      id: node.id || "root",
      kind: "Screen",
      legacyType: node.type || "List",
      layout: {
        flow: "column",
        gap: props.gap || "md",
      },
      props,
      children,
      ...meta,
    }
  }

  if (CONTAINER_TYPES.has(node.type)) {
    return {
      id: node.id,
      kind: "Container",
      legacyType: node.type,
      containerKind: node.type,
      layout: node.type === "List"
        ? { flow: "column", gap: props.gap || "md" }
        : { flow: "stack", gap: props.gap || "md" },
      props,
      children,
      ...meta,
    }
  }

  if (node.type === "Text") {
    return {
      id: node.id,
      kind: "Content",
      legacyType: "Text",
      contentKind: "text",
      text: String(props.content ?? ""),
      typography: {
        size: props.size || "base",
        weight: props.weight || "regular",
      },
      props,
      ...meta,
    }
  }

  if (node.type === "Image") {
    return {
      id: node.id,
      kind: "Asset",
      legacyType: "Image",
      assetKind: "image",
      source: String(props.src ?? ""),
      props,
      ...meta,
    }
  }

  if (node.type === "Icon") {
    return {
      id: node.id,
      kind: "Asset",
      legacyType: "Icon",
      assetKind: "glyph",
      source: String(props.glyph ?? ""),
      props,
      ...meta,
    }
  }

  return {
    id: node.id,
    kind: "Component",
    legacyType: node.type,
    component: node.type,
    props,
    children,
    ...meta,
  }
}

function canonicalToLegacy(node) {
  const meta = copyMeta(node)

  if (node.kind === "Screen") {
    const children = Array.isArray(node.children) ? node.children.map((child) => canonicalToLegacy(child)) : []
    const result = {
      id: node.id || "root",
      type: "List",
      props: { gap: node.layout?.gap || node.props?.gap || "md" },
      children,
      ...meta,
    }
    if (node.slots) result.slots = Object.fromEntries(Object.entries(node.slots).map(([name, values]) => [name, (values || []).map((child) => canonicalToLegacy(child))]))
    return result
  }

  if (node.kind === "Container") {
    const children = Array.isArray(node.children) ? node.children.map((child) => canonicalToLegacy(child)) : []
    const props = clone(node.props || {})
    if (node.layout?.gap && props.gap == null) props.gap = node.layout.gap
    const result = {
      id: node.id,
      type: node.legacyType || node.containerKind || "Card",
      props,
      children,
      ...meta,
    }
    if (node.slots) result.slots = Object.fromEntries(Object.entries(node.slots).map(([name, values]) => [name, (values || []).map((child) => canonicalToLegacy(child))]))
    return result
  }

  if (node.kind === "Content") {
    const props = clone(node.props || {})
    if (props.content == null) props.content = node.text || ""
    if (node.typography?.size && props.size == null) props.size = node.typography.size
    if (node.typography?.weight && props.weight == null) props.weight = node.typography.weight
    return {
      id: node.id,
      type: node.legacyType || "Text",
      props,
      ...meta,
    }
  }

  if (node.kind === "Asset") {
    const props = clone(node.props || {})
    if (node.assetKind === "image") {
      if (props.src == null) props.src = node.source || ""
    } else if (node.assetKind === "glyph") {
      if (props.glyph == null) props.glyph = node.source || ""
    }
    return {
      id: node.id,
      type: node.legacyType || (node.assetKind === "glyph" ? "Icon" : "Image"),
      props,
      ...meta,
    }
  }

  const children = Array.isArray(node.children) ? node.children.map((child) => canonicalToLegacy(child)) : []
  const result = {
    id: node.id,
    type: node.legacyType || node.component || "Component",
    props: clone(node.props || {}),
    children,
    ...meta,
  }
  if (node.text !== undefined) result.text = clone(node.text)
  if (node.content !== undefined) result.content = clone(node.content)
  if (node.label !== undefined) result.label = clone(node.label)
  return result
}

function collectBindings(node, out = []) {
  const props = node.props || {}

  if (typeof props.radius === "string") {
    out.push({
      id: "binding:" + node.id + ":radius",
      kind: "Binding",
      nodeId: node.id,
      target: "props.radius",
      source: "tokens.radius." + props.radius,
      mode: "token",
    })
  }

  if (typeof props.gap === "string") {
    out.push({
      id: "binding:" + node.id + ":gap",
      kind: "Binding",
      nodeId: node.id,
      target: "props.gap",
      source: "tokens.space." + props.gap,
      mode: "token",
    })
  }

  if (node.kind === "Content") {
    out.push({
      id: "binding:" + node.id + ":content",
      kind: "Binding",
      nodeId: node.id,
      target: "content.text",
      source: "content:" + node.id,
      mode: "content",
    })
  }

  if (node.kind === "Asset") {
    out.push({
      id: "binding:" + node.id + ":asset",
      kind: "Binding",
      nodeId: node.id,
      target: "asset.source",
      source: node.assetKind === "glyph" ? "glyph:" + (node.source || node.id) : "asset:" + node.id,
      mode: "asset",
    })
  }

  if (typeof props.checked === "boolean") {
    out.push({
      id: "binding:" + node.id + ":checked",
      kind: "Binding",
      nodeId: node.id,
      target: "state.checked",
      source: "state:" + node.id + ".checked",
      mode: "state",
    })
  }

  for (const child of node.children || []) collectBindings(child, out)
  return out
}

function collectStates(node, out = []) {
  const props = node.props || {}
  const type = node.legacyType || node.component

  if (type === "Button") {
    out.push(
      { id: "state:" + node.id + ":default", kind: "State", nodeId: node.id, name: "default", type: "variant", value: "default", default: true },
      { id: "state:" + node.id + ":hover", kind: "State", nodeId: node.id, name: "hover", type: "variant", value: "hover", default: false },
      { id: "state:" + node.id + ":pressed", kind: "State", nodeId: node.id, name: "pressed", type: "variant", value: "pressed", default: false },
      { id: "state:" + node.id + ":disabled", kind: "State", nodeId: node.id, name: "disabled", type: "boolean", value: !!props.disabled, default: false }
    )
  } else if (type === "Switch") {
    out.push({
      id: "state:" + node.id + ":checked",
      kind: "State",
      nodeId: node.id,
      name: "checked",
      type: "boolean",
      value: !!props.checked,
      default: !!props.checked,
    })
  } else if (type === "Slider") {
    out.push({
      id: "state:" + node.id + ":value",
      kind: "State",
      nodeId: node.id,
      name: "value",
      type: "number",
      value: Number(props.value ?? 0),
      default: Number(props.value ?? 0),
    })
  } else if (type === "ProgressBar") {
    out.push({
      id: "state:" + node.id + ":status",
      kind: "State",
      nodeId: node.id,
      name: "status",
      type: "enum",
      value: props.status || "normal",
      default: props.status || "normal",
    })
  } else if (type === "Input") {
    out.push({
      id: "state:" + node.id + ":focused",
      kind: "State",
      nodeId: node.id,
      name: "focused",
      type: "boolean",
      value: false,
      default: false,
    })
  }

  for (const child of node.children || []) collectStates(child, out)
  return out
}

function collectEvents(node, out = []) {
  const type = node.legacyType || node.component
  const eventName = type === "Button" ? "tap" : type === "Input" ? "change" : type === "Slider" ? "drag" : type === "Switch" ? "toggle" : null
  if (eventName) {
    out.push({
      id: "event:" + node.id + ":" + eventName,
      kind: "Event",
      nodeId: node.id,
      name: eventName,
      trigger: eventName,
    })
  }
  for (const child of node.children || []) collectEvents(child, out)
  return out
}

function collectTransitions(node, out = []) {
  const type = node.legacyType || node.component
  if (type === "Button") {
    out.push({
      id: "transition:" + node.id + ":tap",
      kind: "Transition",
      nodeId: node.id,
      event: "event:" + node.id + ":tap",
      from: "state:" + node.id + ":default",
      to: "state:" + node.id + ":pressed",
    })
  }
  if (type === "Switch") {
    out.push({
      id: "transition:" + node.id + ":toggle",
      kind: "Transition",
      nodeId: node.id,
      event: "event:" + node.id + ":toggle",
      from: "state:" + node.id + ":checked",
      to: "state:" + node.id + ":checked",
    })
  }
  for (const child of node.children || []) collectTransitions(child, out)
  return out
}

function collectAssets(node, out = []) {
  if (node.kind === "Asset") {
    out.push({
      id: "asset:" + node.id,
      kind: "Asset",
      assetKind: node.assetKind || "asset",
      source: node.source || "",
      nodeId: node.id,
    })
  }
  for (const child of node.children || []) collectAssets(child, out)
  return out
}

function collectKinds(node, inventory = { containers: [], components: [], assets: [] }) {
  if (node.kind === "Screen") inventory.containers.push("Screen")
  else if (node.kind === "Container") inventory.containers.push(node.containerKind || "Container")
  else if (node.kind === "Component") inventory.components.push(node.component || node.legacyType || "Component")
  else if (node.kind === "Content") inventory.components.push("Content")
  else if (node.kind === "Asset") inventory.assets.push(node.assetKind || "asset")
  for (const child of node.children || []) collectKinds(child, inventory)
  return inventory
}

function describeGroup(group, title) {
  const flat = flattenTokenGroup(group)
  if (!flat.length) return ["- No " + title.toLowerCase() + " tokens defined."]
  return flat.map((entry) => "- " + entry.path + ": " + JSON.stringify(entry.value))
}

function validateNode(node, issues, path = []) {
  const nextPath = path.concat(node.id || node.kind || "node")
  if (!CORE_PRIMITIVES.includes(node.kind)) issues.push("unknown primitive at " + nextPath.join(".") + ": " + node.kind)
  if (!node.id) issues.push("missing id at " + nextPath.join("."))
  if (node.kind === "Screen" && node.id !== "root") issues.push("screen id must be root")
  if (node.children != null && !Array.isArray(node.children)) issues.push("children must be an array at " + nextPath.join("."))
  if (node.kind === "Content" && typeof node.text !== "string") issues.push("content node missing text at " + nextPath.join("."))
  if (node.kind === "Asset" && typeof node.source !== "string") issues.push("asset node missing source at " + nextPath.join("."))
  for (const child of node.children || []) validateNode(child, issues, nextPath)
}

export function createUiIrDocument({
  name,
  screen,
  tokens,
  sourceUiMdPath = "UI.md",
  extensions = {},
  provenance,
  lossBudget,
  capabilities,
  states,
  events,
  transitions,
  bindings,
  intent,
}) {
  const canonicalScreen = legacyToCanonical(screen, true)
  const canonicalExtensions = clone(extensions || {})
  delete canonicalExtensions.intent
  return {
    version: UI_IR_VERSION,
    kind: "ui-ir",
    name: name || "ui-ir",
    sourceUiMdPath,
    primitives: [...CORE_PRIMITIVES],
    tokens: clone(tokens || {}),
    screen: canonicalScreen,
    intent: normalizeIntent(intent, extensions),
    assets: collectAssets(canonicalScreen),
    states: Array.isArray(states) ? clone(states) : collectStates(canonicalScreen),
    events: Array.isArray(events) ? clone(events) : collectEvents(canonicalScreen),
    transitions: Array.isArray(transitions) ? clone(transitions) : collectTransitions(canonicalScreen),
    bindings: Array.isArray(bindings) ? clone(bindings) : collectBindings(canonicalScreen),
    provenance: clone(provenance || { sourceTool: "legacy-editor", sourceFormat: "legacy-editor", normalizedBy: "createUiIrDocument" }),
    lossBudget: clone(lossBudget || { allowed: [], records: [] }),
    capabilities: clone(capabilities || {}),
    extensions: canonicalExtensions,
  }
}

export function serializeUiJson(doc) {
  return JSON.stringify(doc, null, 2)
}

export function renderUiMd(doc) {
  const tokens = doc && doc.tokens ? doc.tokens : {}
  const inventory = collectKinds(doc && doc.screen ? doc.screen : { kind: "Screen", id: "root", children: [] })
  return joinLines([
    "# UI.md",
    "",
    "## Overview",
    "This companion document describes the agent-readable UI exchange standard for " + (doc && doc.name ? doc.name : "ui-ir") + ".",
    "- Source of truth: ui.json",
    "- Companion path: " + (doc && doc.sourceUiMdPath ? doc.sourceUiMdPath : "UI.md"),
    "- Target bindings: Android Compose and Web",
    "",
    "## Colors",
    ...describeGroup(tokens.color, "Colors"),
    "",
    "## Typography",
    ...describeGroup(tokens.typography, "Typography"),
    "",
    "## Layout",
    ...describeGroup(tokens.space || tokens.spacing, "Layout"),
    "",
    "## Elevation & Depth",
    ...describeGroup(tokens.shadow, "Elevation"),
    "",
    "## Shapes",
    ...describeGroup(tokens.radius || tokens.rounded, "Shapes"),
    "",
    "## Components",
    "- Containers: " + (inventory.containers.length ? inventory.containers.join(", ") : "none"),
    "- Components: " + (inventory.components.length ? inventory.components.join(", ") : "none"),
    "- Assets: " + (inventory.assets.length ? inventory.assets.join(", ") : "none"),
    "",
    "## Do's and Don'ts",
    "- Do keep id, kind, and bindings stable across adapters.",
    "- Do preserve unknown extensions fields round-trip.",
    "- Do treat ui.json as the canonical machine IR and UI.md as the readable companion.",
    "- Don't silently drop unsupported state, transition, or binding data.",
    "- Don't remap the component taxonomy unless the bridge layer explicitly needs it.",
    "",
  ])
}

export function validateUiIrDocument(doc) {
  const issues = []
  if (!isRecord(doc)) {
    return { valid: false, issues: ["document must be an object"] }
  }
  if (doc.version !== UI_IR_VERSION) issues.push("version must be " + UI_IR_VERSION)
  if (doc.kind !== "ui-ir") issues.push("kind must be ui-ir")
  if (!Array.isArray(doc.primitives) || doc.primitives.length !== CORE_PRIMITIVES.length || !doc.primitives.every((value, index) => value === CORE_PRIMITIVES[index])) {
    issues.push("primitives must match CORE_PRIMITIVES in order")
  }
  if (!isRecord(doc.tokens)) issues.push("tokens must be an object")
  if (!isRecord(doc.screen)) {
    issues.push("screen must be an object")
  } else {
    if (doc.screen.kind !== "Screen") issues.push("screen.kind must be Screen")
    validateNode(doc.screen, issues)
  }
  if (!Array.isArray(doc.assets)) issues.push("assets must be an array")
  if (!Array.isArray(doc.states)) issues.push("states must be an array")
  if (!Array.isArray(doc.events)) issues.push("events must be an array")
  if (!Array.isArray(doc.transitions)) issues.push("transitions must be an array")
  if (!Array.isArray(doc.bindings)) issues.push("bindings must be an array")
  if (!isRecord(doc.extensions)) issues.push("extensions must be an object")
  return { valid: issues.length === 0, issues }
}

export function toLegacyScreen(screen) {
  return canonicalToLegacy(screen)
}

function escapeKtString(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, "\\n")
}

function indent(level) {
  return "  ".repeat(level)
}

function resolveTokenValue(tokens, path) {
  if (!isRecord(tokens) || !path) return undefined
  let current = tokens
  for (const part of String(path).split(".")) {
    if (!isRecord(current) || !Object.prototype.hasOwnProperty.call(current, part)) return undefined
    current = current[part]
  }
  return readTokenValue(current)
}

function dimensionToDp(value, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return value
  const match = String(value ?? "").match(/-?\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : fallback
}

function asBoolean(value) {
  return value === true || value === "true" || value === 1 || value === "1"
}

function asFloat(value, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return value
  const match = String(value ?? "").match(/-?\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : fallback
}

function asProgress(value) {
  const raw = asFloat(value, 0)
  const normalized = raw > 1 ? raw / 100 : raw
  return Math.max(0, Math.min(normalized, 1))
}

function pascalCase(value) {
  const parts = String(value ?? "")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
  if (!parts.length) return ""
  return parts.map((part) => part.slice(0, 1).toUpperCase() + part.slice(1)).join("")
}

function collectComposeIcons(node, out = new Set()) {
  if (!node) return out
  if (node.kind === "Asset" && node.assetKind === "glyph") {
    out.add(pascalCase(node.source || node.props?.glyph || "edit") || "Edit")
  }
  for (const child of node.children || []) collectComposeIcons(child, out)
  return out
}

function renderComposeText(label, level) {
  return indent(level) + 'Text(text = "' + escapeKtString(label) + '")'
}

function renderComposeIcon(node, level) {
  const iconName = pascalCase(node.source || node.props?.glyph || "edit") || "Edit"
  return indent(level) + "Icon(imageVector = Icons.Filled." + iconName + ", contentDescription = null)"
}

function renderComposeChildren(node, doc, level) {
  if (!Array.isArray(node.children) || node.children.length === 0) return ""
  return node.children.map((child) => renderComposeNode(child, doc, level)).join("\n")
}

function renderComposeNode(node, doc, level = 1) {
  if (!node) return indent(level) + "// Unsupported node"

  const pad = indent(level)
  const props = node.props || {}
  const type = node.legacyType || node.containerKind || node.component || node.kind
  const tokens = doc && doc.tokens ? doc.tokens : {}

  if (node.kind === "Screen") {
    const gapKey = node.layout?.gap || props.gap || "lg"
    const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 24)
    const children = renderComposeChildren(node, doc, level + 1)
    return [
      pad + "Column(",
      pad + "  modifier = Modifier.fillMaxWidth().padding(" + gap + ".dp),",
      pad + "  verticalArrangement = Arrangement.spacedBy(" + gap + ".dp),",
      pad + ") {",
      children,
      pad + "}",
    ].join("\n")
  }

  if (node.kind === "Container") {
    if (type === "Card" || type === "Sheet") {
      const radiusKey = props.radius || "card"
      const radius = dimensionToDp(resolveTokenValue(tokens, "radius." + radiusKey), 24)
      const gapKey = node.layout?.gap || props.gap || "md"
      const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 16)
      const children = renderComposeChildren(node, doc, level + 2)
      return [
        pad + "Card(",
        pad + "  modifier = Modifier.fillMaxWidth(),",
        pad + "  shape = RoundedCornerShape(" + radius + ".dp),",
        pad + ") {",
        pad + "  Column(",
        pad + "    modifier = Modifier.padding(" + gap + ".dp),",
        pad + "    verticalArrangement = Arrangement.spacedBy(" + gap + ".dp),",
        pad + "  ) {",
        children,
        pad + "  }",
        pad + "}",
      ].join("\n")
    }

    const gapKey = node.layout?.gap || props.gap || "md"
    const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 16)
    const children = renderComposeChildren(node, doc, level + 1)
    return [
      pad + "Column(",
      pad + "  modifier = Modifier.fillMaxWidth(),",
      pad + "  verticalArrangement = Arrangement.spacedBy(" + gap + ".dp),",
      pad + ") {",
      children,
      pad + "}",
    ].join("\n")
  }

  if (type === "Button") {
    const radiusKey = props.radius || "btn"
    const radius = dimensionToDp(resolveTokenValue(tokens, "radius." + radiusKey), 16)
    const label = props.label || props.content || node.text || node.id || "Button"
    return [
      pad + "Button(",
      pad + "  onClick = {},",
      pad + "  enabled = " + (!asBoolean(props.disabled)) + ",",
      pad + "  shape = RoundedCornerShape(" + radius + ".dp),",
      pad + "  modifier = Modifier.fillMaxWidth(),",
      pad + ") {",
      renderComposeText(label, level + 1),
      pad + "}",
    ].join("\n")
  }

  if (node.kind === "Content" || type === "Text") {
    return renderComposeText(props.content ?? node.text ?? "", level)
  }

  if (type === "ProgressBar") {
    return [
      pad + "LinearProgressIndicator(",
      pad + "  progress = " + asProgress(props.value) + "f,",
      pad + "  modifier = Modifier.fillMaxWidth(),",
      pad + ")",
    ].join("\n")
  }

  if (type === "Slider") {
    return [
      pad + "Slider(",
      pad + "  value = " + asFloat(props.value, 0) + "f,",
      pad + "  valueRange = 0f..100f,",
      pad + "  onValueChange = {},",
      pad + "  modifier = Modifier.fillMaxWidth(),",
      pad + ")",
    ].join("\n")
  }

  if (type === "Switch") {
    return [
      pad + "Switch(",
      pad + "  checked = " + asBoolean(props.checked) + ",",
      pad + "  onCheckedChange = {},",
      pad + ")",
    ].join("\n")
  }

  if (type === "Icon" || (node.kind === "Asset" && node.assetKind === "glyph")) {
    return renderComposeIcon(node, level)
  }

  if (node.kind === "Asset" && node.assetKind === "image") {
    return renderComposeText(node.source || node.id || "Image", level)
  }

  if (Array.isArray(node.children) && node.children.length > 0) {
    const gapKey = props.gap || "md"
    const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 16)
    const children = renderComposeChildren(node, doc, level + 1)
    return [
      pad + "Column(",
      pad + "  modifier = Modifier.fillMaxWidth(),",
      pad + "  verticalArrangement = Arrangement.spacedBy(" + gap + ".dp),",
      pad + ") {",
      children,
      pad + "}",
    ].join("\n")
  }

  return pad + "// Unsupported node " + escapeKtString(type)
}

export function renderComposeKt(doc) {
  const screen = doc && doc.screen ? doc.screen : { kind: "Screen", id: "root", children: [] }
  const iconImports = Array.from(collectComposeIcons(screen)).sort()

  return joinLines([
    "package com.uiir.generated",
    "",
    "import androidx.compose.foundation.layout.Arrangement",
    "import androidx.compose.foundation.layout.Column",
    "import androidx.compose.foundation.layout.fillMaxWidth",
    "import androidx.compose.foundation.layout.padding",
    "import androidx.compose.foundation.shape.RoundedCornerShape",
    "import androidx.compose.material.icons.Icons",
    ...iconImports.map((name) => "import androidx.compose.material.icons.filled." + name),
    "import androidx.compose.material3.Button",
    "import androidx.compose.material3.Card",
    "import androidx.compose.material3.Icon",
    "import androidx.compose.material3.LinearProgressIndicator",
    "import androidx.compose.material3.Slider",
    "import androidx.compose.material3.Switch",
    "import androidx.compose.material3.Text",
    "import androidx.compose.runtime.Composable",
    "import androidx.compose.ui.Modifier",
    "import androidx.compose.ui.unit.dp",
    "",
    "@Composable",
    "fun UiIrScreen() {",
    renderComposeNode(screen, doc, 1),
    "}",
    "",
  ])
}

function renderSwiftUiText(label, level) {
  return indent(level) + 'Text("' + escapeKtString(label) + '")'
}

function mapSwiftUiSymbol(glyph) {
  const normalized = String(glyph ?? "edit")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
  const lookup = {
    add: "plus",
    check: "checkmark",
    close: "xmark",
    delete: "trash",
    edit: "pencil",
    favorite: "heart",
    home: "house",
    info: "info.circle",
    search: "magnifyingglass",
    settings: "gearshape",
  }
  return lookup[normalized] || normalized || "pencil"
}

function renderSwiftUiChildren(node, doc, level) {
  if (!Array.isArray(node.children) || node.children.length === 0) return ""
  return node.children.map((child) => renderSwiftUiNode(child, doc, level)).join("\n")
}

function renderSwiftUiNode(node, doc, level = 2) {
  if (!node) return indent(level) + "EmptyView()"

  const pad = indent(level)
  const props = node.props || {}
  const type = node.legacyType || node.containerKind || node.component || node.kind
  const tokens = doc && doc.tokens ? doc.tokens : {}

  if (node.kind === "Screen") {
    const gapKey = node.layout?.gap || props.gap || "lg"
    const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 24)
    const children = renderSwiftUiChildren(node, doc, level + 1)
    return [
      pad + "VStack(alignment: .leading, spacing: " + gap + ") {",
      children,
      pad + "}",
      pad + ".padding(" + gap + ")",
      pad + ".frame(maxWidth: .infinity, alignment: .leading)",
    ].join("\n")
  }

  if (node.kind === "Container") {
    if (type === "Card" || type === "Sheet") {
      const radiusKey = props.radius || "card"
      const radius = dimensionToDp(resolveTokenValue(tokens, "radius." + radiusKey), 24)
      const gapKey = node.layout?.gap || props.gap || "md"
      const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 16)
      const children = renderSwiftUiChildren(node, doc, level + 1)
      return [
        pad + "VStack(alignment: .leading, spacing: " + gap + ") {",
        children,
        pad + "}",
        pad + ".padding(" + gap + ")",
        pad + ".frame(maxWidth: .infinity, alignment: .leading)",
        pad + ".background(",
        pad + "  RoundedRectangle(cornerRadius: " + radius + ").fill(Color(.secondarySystemBackground))",
        pad + ")",
      ].join("\n")
    }

    const gapKey = node.layout?.gap || props.gap || "md"
    const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 16)
    const children = renderSwiftUiChildren(node, doc, level + 1)
    return [
      pad + "VStack(alignment: .leading, spacing: " + gap + ") {",
      children,
      pad + "}",
      pad + ".frame(maxWidth: .infinity, alignment: .leading)",
    ].join("\n")
  }

  if (type === "Button") {
    const radiusKey = props.radius || "btn"
    const radius = dimensionToDp(resolveTokenValue(tokens, "radius." + radiusKey), 16)
    const label = props.label || props.content || node.text || node.id || "Button"
    return [
      pad + "Button(action: {}) {",
      renderSwiftUiText(label, level + 1),
      pad + "}",
      pad + ".buttonStyle(.borderedProminent)",
      pad + ".clipShape(RoundedRectangle(cornerRadius: " + radius + "))",
    ].join("\n")
  }

  if (node.kind === "Content" || type === "Text") {
    return renderSwiftUiText(props.content ?? node.text ?? "", level)
  }

  if (type === "ProgressBar") {
    return pad + "ProgressView(value: " + asProgress(props.value) + ")"
  }

  if (type === "Slider") {
    return pad + "Slider(value: .constant(" + asFloat(props.value, 0) + "), in: 0...100)"
  }

  if (type === "Switch") {
    return [
      pad + "Toggle(isOn: .constant(" + asBoolean(props.checked) + ")) {",
      pad + "  Text(\"\")",
      pad + "}",
    ].join("\n")
  }

  if (type === "Icon" || (node.kind === "Asset" && node.assetKind === "glyph")) {
    return pad + 'Image(systemName: "' + escapeKtString(mapSwiftUiSymbol(node.source || node.props?.glyph || "edit")) + '")'
  }

  if (node.kind === "Asset" && node.assetKind === "image") {
    const source = escapeKtString(node.source || "")
    return pad + 'AsyncImage(url: URL(string: "' + source + '")) { image in image.resizable() } placeholder: { Color.clear }'
  }

  if (Array.isArray(node.children) && node.children.length > 0) {
    const gapKey = props.gap || "md"
    const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 16)
    const children = renderSwiftUiChildren(node, doc, level + 1)
    return [
      pad + "VStack(alignment: .leading, spacing: " + gap + ") {",
      children,
      pad + "}",
      pad + ".frame(maxWidth: .infinity, alignment: .leading)",
    ].join("\n")
  }

  return pad + "EmptyView()"
}

export function renderSwiftUi(doc) {
  const screen = doc && doc.screen ? doc.screen : { kind: "Screen", id: "root", children: [] }
  return joinLines([
    "import SwiftUI",
    "",
    "struct UiIrScreen: View {",
    "  var body: some View {",
    renderSwiftUiNode(screen, doc, 2),
    "  }",
    "}",
    "",
  ])
}

function renderFlutterText(label, level) {
  return indent(level) + 'Text("' + escapeKtString(label) + '")'
}

function mapFlutterIcon(glyph) {
  const normalized = String(glyph ?? "edit")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
  const lookup = {
    add: "add",
    check: "check",
    close: "close",
    delete: "delete",
    edit: "edit",
    favorite: "favorite",
    home: "home",
    info: "info",
    search: "search",
    settings: "settings",
  }
  return lookup[normalized] || "circle"
}

function renderFlutterChildren(node, doc, level) {
  if (!Array.isArray(node.children) || node.children.length === 0) return ""
  return node.children.map((child) => renderFlutterNode(child, doc, level)).join("\n")
}

function renderFlutterNode(node, doc, level = 2) {
  if (!node) return indent(level) + "const SizedBox.shrink()"

  const pad = indent(level)
  const props = node.props || {}
  const type = node.legacyType || node.containerKind || node.component || node.kind
  const tokens = doc && doc.tokens ? doc.tokens : {}

  if (node.kind === "Screen") {
    const gapKey = node.layout?.gap || props.gap || "lg"
    const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 24)
    const children = renderFlutterChildren(node, doc, level + 3)
    return [
      pad + "Padding(",
      pad + "  padding: EdgeInsets.all(" + gap + "),",
      pad + "  child: Column(",
      pad + "    crossAxisAlignment: CrossAxisAlignment.stretch,",
      pad + "    mainAxisSize: MainAxisSize.min,",
      pad + "    children: [",
      children,
      pad + "    ],",
      pad + "  ),",
      pad + ")",
    ].join("\n")
  }

  if (node.kind === "Container") {
    if (type === "Card" || type === "Sheet") {
      const radiusKey = props.radius || "card"
      const radius = dimensionToDp(resolveTokenValue(tokens, "radius." + radiusKey), 24)
      const gapKey = node.layout?.gap || props.gap || "md"
      const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 16)
      const children = renderFlutterChildren(node, doc, level + 4)
      return [
        pad + "Card(",
        pad + "  shape: RoundedRectangleBorder(",
        pad + "    borderRadius: BorderRadius.circular(" + radius + "),",
        pad + "  ),",
        pad + "  child: Padding(",
        pad + "    padding: EdgeInsets.all(" + gap + "),",
        pad + "    child: Column(",
        pad + "      crossAxisAlignment: CrossAxisAlignment.stretch,",
        pad + "      mainAxisSize: MainAxisSize.min,",
        pad + "      children: [",
        children,
        pad + "      ],",
        pad + "    ),",
        pad + "  ),",
        pad + ")",
      ].join("\n")
    }

    const gapKey = node.layout?.gap || props.gap || "md"
    const gap = dimensionToDp(resolveTokenValue(tokens, "space." + gapKey), 16)
    const children = renderFlutterChildren(node, doc, level + 3)
    return [
      pad + "Column(",
      pad + "  crossAxisAlignment: CrossAxisAlignment.stretch,",
      pad + "  mainAxisSize: MainAxisSize.min,",
      pad + "  children: [",
      children,
      pad + "  ],",
      pad + ")",
    ].join("\n")
  }

  if (type === "Button") {
    const radiusKey = props.radius || "btn"
    const radius = dimensionToDp(resolveTokenValue(tokens, "radius." + radiusKey), 16)
    const label = props.label || props.content || node.text || node.id || "Button"
    return [
      pad + "ElevatedButton(",
      pad + "  onPressed: () {},",
      pad + "  style: ElevatedButton.styleFrom(",
      pad + "    shape: RoundedRectangleBorder(",
      pad + "      borderRadius: BorderRadius.circular(" + radius + "),",
      pad + "    ),",
      pad + "  ),",
      pad + "  child: " + renderFlutterText(label, 0).trim(),
      pad + ")",
    ].join("\n")
  }

  if (node.kind === "Content" || type === "Text") {
    return renderFlutterText(props.content ?? node.text ?? "", level)
  }

  if (type === "ProgressBar") {
    return pad + "LinearProgressIndicator(value: " + asProgress(props.value) + ")"
  }

  if (type === "Slider") {
    return [
      pad + "Slider(",
      pad + "  value: " + asFloat(props.value, 0) + ",",
      pad + "  min: 0,",
      pad + "  max: 100,",
      pad + "  onChanged: (_) {},",
      pad + ")",
    ].join("\n")
  }

  if (type === "Switch") {
    return [
      pad + "Switch(",
      pad + "  value: " + asBoolean(props.checked) + ",",
      pad + "  onChanged: (_) {},",
      pad + ")",
    ].join("\n")
  }

  if (type === "Icon" || (node.kind === "Asset" && node.assetKind === "glyph")) {
    return pad + "Icon(Icons." + mapFlutterIcon(node.source || node.props?.glyph || "edit") + ")"
  }

  if (node.kind === "Asset" && node.assetKind === "image") {
    const source = String(node.source || "")
    const escaped = escapeKtString(source)
    if (/^https?:\/\//i.test(source)) {
      return pad + 'Image.network("' + escaped + '")'
    }
    return pad + 'Image.asset("' + escaped + '")'
  }

  if (Array.isArray(node.children) && node.children.length > 0) {
    const children = renderFlutterChildren(node, doc, level + 3)
    return [
      pad + "Column(",
      pad + "  crossAxisAlignment: CrossAxisAlignment.stretch,",
      pad + "  mainAxisSize: MainAxisSize.min,",
      pad + "  children: [",
      children,
      pad + "  ],",
      pad + ")",
    ].join("\n")
  }

  return pad + "const SizedBox.shrink()"
}

export function renderFlutterDart(doc) {
  const screen = doc && doc.screen ? doc.screen : { kind: "Screen", id: "root", children: [] }
  return joinLines([
    "import 'package:flutter/material.dart';",
    "",
    "class UiIrScreen extends StatelessWidget {",
    "  const UiIrScreen({super.key});",
    "",
    "  @override",
    "  Widget build(BuildContext context) {",
    "    return Scaffold(",
    "      body: SafeArea(",
    "        child: " + renderFlutterNode(screen, doc, 4).trimStart(),
    "      ),",
    "    );",
    "  }",
    "}",
    "",
  ])
}

export * from "./validation.js"
export * from "./research.js"
export * from "./publication.js"
export * from "./research-export.js"
export * from "./benchmarks.js"
export * from "./importers.js"
