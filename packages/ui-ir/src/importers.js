import { normalizeIntent } from "./semantic.js"

export const UI_IR_VERSION = "0.1"

const CORE_PRIMITIVES = Object.freeze([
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

const CONTAINER_TYPES = new Set(["List", "Card", "Sheet"])
const CANONICAL_TOKEN_GROUPS = new Map([
  ["spacing", "space"],
  ["rounded", "radius"],
])

const NODE_KEYS = new Set([
  "id",
  "kind",
  "type",
  "legacyType",
  "containerKind",
  "component",
  "contentKind",
  "assetKind",
  "source",
  "text",
  "props",
  "layout",
  "typography",
  "children",
  "slots",
  "role",
  "subRole",
  "themeMark",
  "tokens",
  "deleted",
  "accessibility",
])

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function readTokenValue(value) {
  if (!isRecord(value)) return value
  if (Object.prototype.hasOwnProperty.call(value, "$value")) return value.$value
  if (Object.prototype.hasOwnProperty.call(value, "value")) return value.value
  return value
}

function normalizeTokenNode(value) {
  if (Array.isArray(value)) return value.map((entry) => normalizeTokenNode(entry))
  if (!isRecord(value)) return clone(value)
  const hasLeafValue = Object.prototype.hasOwnProperty.call(value, "$value") || Object.prototype.hasOwnProperty.call(value, "value")
  if (hasLeafValue) {
    const out = {}
    for (const [key, entry] of Object.entries(value)) {
      if (key === "$value" || key === "value") continue
      out[key] = normalizeTokenNode(entry)
    }
    const leafValue = clone(readTokenValue(value))
    out.$value = leafValue
    out.value = clone(leafValue)
    return out
  }
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    out[key] = normalizeTokenNode(entry)
  }
  return out
}

function mergeTokenGroups(target, source) {
  if (!isRecord(source)) return target
  for (const [key, value] of Object.entries(source)) {
    const current = target[key]
    if (isRecord(current) && isRecord(value) && !Object.prototype.hasOwnProperty.call(value, "$value") && !Object.prototype.hasOwnProperty.call(value, "value")) {
      target[key] = mergeTokenGroups(clone(current), value)
    } else {
      target[key] = normalizeTokenNode(value)
    }
  }
  return target
}

function normalizeDesignTokens(tokens) {
  const out = {}
  if (!isRecord(tokens)) return out

  for (const [rawGroup, groupValue] of Object.entries(tokens)) {
    const group = CANONICAL_TOKEN_GROUPS.get(rawGroup) || rawGroup
    if (!out[group]) out[group] = {}
    out[group] = mergeTokenGroups(out[group], groupValue)
  }

  return out
}

function splitSectionLines(lines, title) {
  const section = { title }
  const text = []
  const doItems = []
  const dontItems = []

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    const bullet = line.match(/^[-*]\s+(.*)$/)
    const content = bullet ? bullet[1].trim() : line
    if (/^Don't\s+/i.test(content)) {
      dontItems.push(content.replace(/^Don't\s+/i, ""))
      continue
    }
    if (/^Do(?: not)?\s+/i.test(content)) {
      doItems.push(content.replace(/^Do(?: not)?\s+/i, ""))
      continue
    }
    text.push(content)
  }

  if (doItems.length) section.do = doItems
  if (dontItems.length) section.dont = dontItems
  if (text.length) section.text = text.join(" ")
  return section
}

function normalizeDesignMd(input) {
  const markdown = typeof input === "string" ? input : String(input?.text ?? input?.content ?? "")
  const lines = markdown.split(/\r?\n/)
  const sections = []
  let title = ""
  let currentTitle = ""
  let currentLines = []

  const flush = () => {
    if (!currentTitle) return
    sections.push(splitSectionLines(currentLines, currentTitle))
    currentTitle = ""
    currentLines = []
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    const h1 = line.match(/^#\s+(.+)$/)
    if (h1 && !title) {
      title = h1[1].trim()
      continue
    }
    const h2 = line.match(/^##\s+(.+)$/)
    if (h2) {
      flush()
      currentTitle = h2[1].trim()
      continue
    }
    if (currentTitle) currentLines.push(rawLine)
  }

  flush()

  return {
    kind: "design-md",
    title: title || "ui-ir",
    sections,
    raw: markdown,
  }
}

function copyKnownMeta(node) {
  const out = {}
  for (const key of ["role", "subRole", "themeMark", "tokens", "deleted", "accessibility"]) {
    if (Object.prototype.hasOwnProperty.call(node, key) && node[key] !== undefined) {
      out[key] = clone(node[key])
    }
  }
  return out
}

function copyExtraNodeFields(node) {
  const out = {}
  for (const [key, value] of Object.entries(node)) {
    if (!NODE_KEYS.has(key)) out[key] = clone(value)
  }
  return out
}

function resolveNodeReference(ref, nodes) {
  if (!ref) return null
  if (isRecord(ref)) return ref
  if (typeof ref === "string" && isRecord(nodes) && isRecord(nodes[ref])) return nodes[ref]
  return null
}

function normalizeNodeCollection(values, context) {
  return (Array.isArray(values) ? values : [])
    .map((childRef) => normalizeNode(resolveNodeReference(childRef, context.nodes), context, false))
    .filter(Boolean)
}

function normalizeSlots(node, context) {
  if (!isRecord(node?.slots)) return undefined
  return Object.fromEntries(
    Object.entries(node.slots).map(([name, values]) => [name, normalizeNodeCollection(values, context)]),
  )
}

function normalizeNode(node, context, isRoot = false) {
  if (!isRecord(node)) return null
  const resolvedType = String(node.kind || node.type || (isRoot ? "Screen" : "Component"))
  const props = clone(node.props || {})
  const children = normalizeNodeCollection(node.children, context)

  const meta = copyKnownMeta(node)
  const slots = normalizeSlots(node, context)
  if (slots) meta.slots = slots
  const extras = copyExtraNodeFields(node)

  if (isRoot || resolvedType === "Screen" || node.type === "Screen") {
    return {
      id: node.id == null || node.id === "" ? context.rootId || "root" : String(node.id),
      kind: "Screen",
      legacyType: node.legacyType || node.type || "List",
      layout: clone(node.layout || { gap: props.gap || "md" }),
      props,
      children,
      ...meta,
      ...extras,
    }
  }

  if (resolvedType === "Content" || node.type === "Text") {
    return {
      id: node.id == null || node.id === "" ? undefined : String(node.id),
      kind: "Content",
      legacyType: node.legacyType || node.type || "Text",
      contentKind: node.contentKind || "text",
      text: String(node.text ?? props.content ?? ""),
      typography: clone(node.typography || {}),
      props,
      ...meta,
      ...extras,
    }
  }

  if (resolvedType === "Image") {
    return {
      id: node.id == null || node.id === "" ? undefined : String(node.id),
      kind: "Asset",
      legacyType: node.legacyType || "Image",
      assetKind: "image",
      source: String(node.source ?? props.src ?? ""),
      props,
      ...meta,
      ...extras,
    }
  }

  if (node.kind === "Asset") {
    return {
      id: node.id == null || node.id === "" ? undefined : String(node.id),
      kind: "Asset",
      legacyType: node.legacyType || node.assetKind || "Asset",
      assetKind: node.assetKind || "asset",
      source: String(node.source ?? props.src ?? props.glyph ?? ""),
      props,
      children,
      ...meta,
      ...extras,
    }
  }

  if (resolvedType === "Icon") {
    return {
      id: node.id == null || node.id === "" ? undefined : String(node.id),
      kind: "Asset",
      legacyType: node.legacyType || "Icon",
      assetKind: "glyph",
      source: String(node.source ?? props.glyph ?? ""),
      props,
      ...meta,
      ...extras,
    }
  }

  if (resolvedType === "List" || resolvedType === "Card" || resolvedType === "Sheet" || node.kind === "Container") {
    const legacyType = node.legacyType || node.containerKind || node.type || resolvedType
    return {
      id: node.id == null || node.id === "" ? undefined : String(node.id),
      kind: "Container",
      legacyType,
      containerKind: node.containerKind || legacyType,
      layout: clone(node.layout || { flow: legacyType === "List" ? "column" : "stack", gap: props.gap || "md" }),
      props,
      children,
      ...meta,
      ...extras,
    }
  }

  if (CORE_PRIMITIVES.includes(resolvedType)) {
    return {
      id: node.id == null || node.id === "" ? undefined : String(node.id),
      kind: resolvedType,
      legacyType: node.legacyType,
      component: node.component,
      props,
      children,
      ...meta,
      ...extras,
    }
  }

  return {
    id: node.id == null || node.id === "" ? undefined : String(node.id),
    kind: "Component",
    legacyType: node.legacyType || node.type || resolvedType,
    component: node.component || node.type || resolvedType,
    props,
    children,
    ...meta,
    ...extras,
  }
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
  for (const values of Object.values(node.slots || {})) {
    for (const child of Array.isArray(values) ? values : []) collectBindings(child, out)
  }
  return out
}

function collectStates(node, out = []) {
  const props = node.props || {}
  const type = node.legacyType || node.component || node.kind
  if (type === "Button") {
    out.push(
      { id: "state:" + node.id + ":default", kind: "State", nodeId: node.id, name: "default", type: "variant", value: "default", default: true },
      { id: "state:" + node.id + ":hover", kind: "State", nodeId: node.id, name: "hover", type: "variant", value: "hover", default: false },
      { id: "state:" + node.id + ":pressed", kind: "State", nodeId: node.id, name: "pressed", type: "variant", value: "pressed", default: false },
      { id: "state:" + node.id + ":disabled", kind: "State", nodeId: node.id, name: "disabled", type: "boolean", value: !!props.disabled, default: false },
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
  for (const values of Object.values(node.slots || {})) {
    for (const child of Array.isArray(values) ? values : []) collectStates(child, out)
  }
  return out
}

function collectEvents(node, out = []) {
  const type = node.legacyType || node.component || node.kind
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
  for (const values of Object.values(node.slots || {})) {
    for (const child of Array.isArray(values) ? values : []) collectEvents(child, out)
  }
  return out
}

function collectTransitions(node, out = []) {
  const type = node.legacyType || node.component || node.kind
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
  for (const values of Object.values(node.slots || {})) {
    for (const child of Array.isArray(values) ? values : []) collectTransitions(child, out)
  }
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
  for (const values of Object.values(node.slots || {})) {
    for (const child of Array.isArray(values) ? values : []) collectAssets(child, out)
  }
  return out
}

function mergeAssets(declaredAssets, derivedAssets) {
  const result = []
  const seen = new Set()
  for (const asset of [...(Array.isArray(declaredAssets) ? declaredAssets : []), ...(Array.isArray(derivedAssets) ? derivedAssets : [])]) {
    if (!isRecord(asset)) continue
    const key = String(asset.id || asset.nodeId || asset.source || JSON.stringify(asset))
    if (seen.has(key)) continue
    seen.add(key)
    result.push(clone(asset))
  }
  return result
}

function buildUiIrDocument({ name, screen, tokens, assets, sourceUiMdPath, extensions, provenance, lossBudget, capabilities, states, events, transitions, bindings, intent }) {
  const canonicalScreen = isRecord(screen) && screen.kind ? screen : normalizeNode(screen, { nodes: {}, rootId: "root" }, true)
  return {
    version: UI_IR_VERSION,
    kind: "ui-ir",
    name: name || "ui-ir",
    sourceUiMdPath: sourceUiMdPath || "UI.md",
    primitives: [...CORE_PRIMITIVES],
    tokens: normalizeDesignTokens(tokens || {}),
    screen: canonicalScreen || { id: "root", kind: "Screen", children: [] },
    intent: normalizeIntent(intent, extensions),
    assets: mergeAssets(assets, collectAssets(canonicalScreen)),
    states: Array.isArray(states) ? clone(states) : collectStates(canonicalScreen),
    events: Array.isArray(events) ? clone(events) : collectEvents(canonicalScreen),
    transitions: Array.isArray(transitions) ? clone(transitions) : collectTransitions(canonicalScreen),
    bindings: Array.isArray(bindings) ? clone(bindings) : collectBindings(canonicalScreen),
    provenance: clone(provenance || { sourceTool: "importer", sourceFormat: sourceUiMdPath || "ui-json", normalizedBy: "importUiIrDocument" }),
    lossBudget: clone(lossBudget || { allowed: [], records: [] }),
    capabilities: clone(capabilities || {}),
    extensions: clone(extensions || {}),
  }
}

function mergeExtensions(base, extra) {
  const out = isRecord(base) ? clone(base) : {}
  for (const [key, value] of Object.entries(extra || {})) {
    if (value === undefined) continue
    out[key] = clone(value)
  }
  return out
}

function extractUnknownRootFields(input) {
  const known = new Set([
    "version",
    "kind",
    "name",
    "sourceUiMdPath",
    "primitives",
    "tokens",
    "designTokens",
    "screen",
    "root",
    "nodes",
    "rootId",
    "canvas",
    "designMd",
    "source",
    "assets",
    "states",
    "events",
    "transitions",
    "bindings",
    "intent",
    "provenance",
    "lossBudget",
    "capabilities",
    "extensions",
  ])
  const out = {}
  for (const [key, value] of Object.entries(input || {})) {
    if (!known.has(key) && value !== undefined) out[key] = value
  }
  return out
}

function collectStitchLosses(input) {
  const records = []
  const nodes = isRecord(input?.nodes) ? input.nodes : {}
  const unsupported = ["responsive", "responsiveConstraints", "interaction"]
  for (const [nodeId, node] of Object.entries(nodes)) {
    if (!isRecord(node)) continue
    for (const field of unsupported) {
      if (Object.prototype.hasOwnProperty.call(node, field)) {
        records.push({
          path: "nodes." + nodeId + "." + field,
          reason: "Stitch semantic field is preserved as an extension but has no canonical UI-IR channel yet",
          severity: "warn",
          allowed: false,
          source: "stitch",
        })
      }
    }
  }
  return records
}

function hasOpaqueIntentData(intent) {
  if (!isRecord(intent)) return false
  if (Object.keys(intent).some((key) => !["goal", "constraints"].includes(key))) return true
  if (!Array.isArray(intent.constraints)) return Object.prototype.hasOwnProperty.call(intent, "constraints")
  return intent.constraints.some((constraint) => {
    if (!isRecord(constraint)) return true
    return Object.keys(constraint).some((key) => !["id", "kind", "value", "severity"].includes(key))
  })
}

function importUiIrDocument(input) {
  const source = String(input?.source || (input?.kind === "ui-ir" ? "ui-json" : "ui-json"))
  const tokens = normalizeDesignTokens(input?.tokens || input?.designTokens || {})
  const designMd = input?.designMd
  const designMdDoc = designMd ? normalizeDesignMd(designMd) : undefined
  const extensions = mergeExtensions(input?.extensions, {
    ...extractUnknownRootFields(input),
    ...(Object.prototype.hasOwnProperty.call(input?.extensions || {}, "importedFrom") ? {} : {
      importedFrom: {
        source,
        format: input?.kind === "ui-ir" ? "ui-json" : source,
      },
    }),
    ...(designMdDoc ? { designMd: designMdDoc } : {}),
  })
  const legacyIntent = isRecord(extensions.intent) ? clone(extensions.intent) : null
  const intent = normalizeIntent(input?.intent, extensions)
  delete extensions.intent
  if (legacyIntent && (isRecord(input?.intent) || hasOpaqueIntentData(legacyIntent))) extensions.intent = legacyIntent

  let screen = input?.screen || input?.root || null
  if (source === "stitch") {
    const nodes = input?.nodes || {}
    const rootId = String(input?.rootId || screen?.id || "root")
    const rootNode = resolveNodeReference(nodes[rootId] || screen || rootId, nodes) || nodes[rootId] || screen
    screen = normalizeNode(rootNode, { nodes, rootId }, true)
  } else if (source === "magic-patterns") {
    const nodes = input?.nodes || {}
    const rootNode = input?.canvas?.root || input?.canvas || input?.screen || screen
    screen = normalizeNode(rootNode, { nodes, rootId: rootNode?.id || "root" }, true)
  } else {
    const nodes = input?.nodes || {}
    screen = normalizeNode(screen, { nodes, rootId: screen?.id || "root" }, true)
  }

  if (!screen) {
    screen = { id: "root", kind: "Screen", children: [] }
  }

  const importedLosses = source === "stitch" ? collectStitchLosses(input) : []
  const inputLossBudget = isRecord(input?.lossBudget) ? input.lossBudget : {}
  const lossBudget = {
    allowed: Array.isArray(inputLossBudget.allowed) ? clone(inputLossBudget.allowed) : [],
    records: [...(Array.isArray(inputLossBudget.records) ? clone(inputLossBudget.records) : []), ...importedLosses],
  }

  return buildUiIrDocument({
    name: input?.name || screen.id || "ui-ir",
    screen,
    tokens,
    assets: input?.assets,
    sourceUiMdPath: input?.sourceUiMdPath || "UI.md",
    extensions,
    provenance: input?.provenance,
    lossBudget,
    capabilities: input?.capabilities,
    states: input?.states,
    events: input?.events,
    transitions: input?.transitions,
    bindings: input?.bindings,
    intent,
  })
}

export {
  normalizeDesignTokens,
  normalizeDesignMd,
  importUiIrDocument,
}

