const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const clone = (value) => {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

export function normalizeIntent(intent, extensions = {}) {
  const source = isRecord(intent) ? intent : (isRecord(extensions?.intent) ? extensions.intent : {})
  return {
    goal: source.goal == null ? null : String(source.goal),
    constraints: (Array.isArray(source.constraints) ? source.constraints : []).map((constraint, index) => {
      if (!isRecord(constraint)) return { id: "constraint:" + index, kind: "unknown", value: clone(constraint), severity: "required" }
      const result = { id: String(constraint.id || "constraint:" + index), kind: String(constraint.kind || "unknown") }
      if (Object.prototype.hasOwnProperty.call(constraint, "value")) result.value = clone(constraint.value)
      result.severity = constraint.severity === "preferred" ? "preferred" : "required"
      return result
    }),
  }
}

const defaultChannel = (support = "none", evidence = ["declaration"], maxVerification = "declaration") => ({ support, evidence, maxVerification })

function normalizeStructuredChannel(raw) {
  if (!isRecord(raw)) return clone(raw)
  const result = clone(raw)
  if (!Object.prototype.hasOwnProperty.call(raw, "support")) result.support = "none"
  if (!Object.prototype.hasOwnProperty.call(raw, "evidence")) result.evidence = ["declaration"]
  if (!Object.prototype.hasOwnProperty.call(raw, "maxVerification")) {
    const evidence = Array.isArray(raw.evidence) ? raw.evidence : result.evidence
    result.maxVerification = evidence.includes("runtime") ? "runtime" : evidence.includes("artifact") ? "artifact" : "declaration"
  }
  return result
}

export function normalizeCapabilityContract(value, target) {
  const input = isRecord(value) ? value : {}
  const hasChannelsField = Object.prototype.hasOwnProperty.call(input, "channels")
  const hasStructured = isRecord(input.channels)
  const targetName = hasStructured && input.target != null
    ? String(input.target)
    : String(target || input.target || "unknown")
  const channels = {}
  const legacy = Array.isArray(input[targetName]) ? input[targetName] : null
  if (legacy) for (const channel of legacy) channels[String(channel)] = defaultChannel("full", ["declaration", "artifact"], "artifact")
  const structured = hasStructured ? input.channels : (!legacy && isRecord(input[targetName]) ? input[targetName] : {})
  for (const [channel, raw] of Object.entries(structured)) {
    if (!hasStructured && Array.isArray(raw)) channels[channel] = defaultChannel("full", ["declaration", "artifact"], "artifact")
    else channels[channel] = normalizeStructuredChannel(raw)
  }
  return {
    version: Object.prototype.hasOwnProperty.call(input, "version") ? clone(input.version) : "1",
    target: hasStructured && Object.prototype.hasOwnProperty.call(input, "target") ? clone(input.target) : targetName,
    channels: hasChannelsField && !hasStructured ? clone(input.channels) : channels,
  }
}

function indexByReference(items) {
  const index = new Map()
  for (const item of Array.isArray(items) ? items : []) {
    if (!isRecord(item)) continue
    for (const key of ["id", "name", "value"]) if (item[key] != null && !index.has(String(item[key]))) index.set(String(item[key]), item)
  }
  return index
}

export function collectUiIrNodes(node, callback = null, path = "screen", output = []) {
  const walk = (current, currentPath, parentId, slot, index) => {
    if (!isRecord(current)) return
    const record = { node: clone(current), path: currentPath }
    if (parentId !== undefined) record.parentId = parentId
    if (slot !== undefined) record.slot = slot
    if (index !== undefined) record.index = index
    output.push(record)
    if (callback) callback(record.node, currentPath)
    for (const [childIndex, child] of (Array.isArray(current.children) ? current.children : []).entries()) {
      walk(child, currentPath + ".children[" + childIndex + "]", current.id, undefined, childIndex)
    }
    for (const [slotName, nodes] of Object.entries(current.slots || {})) {
      for (const [slotIndex, child] of (Array.isArray(nodes) ? nodes : []).entries()) {
        walk(child, currentPath + ".slots." + slotName + "[" + slotIndex + "]", current.id, slotName, slotIndex)
      }
    }
  }
  walk(node, path, undefined, undefined, undefined)
  return output
}

function referenceKey(value) {
  if (isRecord(value)) {
    for (const key of ["id", "name", "value"]) {
      if (value[key] != null) return String(value[key])
    }
    return null
  }
  return value == null ? "" : String(value)
}

function hasReference(item, field) {
  return isRecord(item) && Object.prototype.hasOwnProperty.call(item, field) && item[field] != null
}

function hasStateReference(source, states) {
  const value = String(source)
  if (!value.startsWith("state:")) return false
  const reference = value.slice("state:".length)
  if ([...states.keys()].some((key) => value === key || value.startsWith(key + ".") || value.startsWith(key + ":") || reference === key)) return true
  return [...states.values()].some((state) => {
    const nodeId = state?.nodeId == null ? "" : String(state.nodeId)
    const name = state?.name == null ? "" : String(state.name)
    return Boolean(nodeId && name && reference === nodeId + "." + name)
  })
}

function hasEventReference(source, events) {
  const value = String(source)
  if (!value.startsWith("event:")) return false
  if ([...events.keys()].includes(value) || [...events.keys()].includes(value.slice("event:".length))) return true
  const reference = value.slice("event:".length)
  return [...events.values()].some((event) => {
    const nodeId = event?.nodeId == null ? "" : String(event.nodeId)
    const name = event?.name ?? event?.trigger
    return Boolean(nodeId && name && (reference === nodeId + ":" + name || reference === nodeId + "." + name))
  })
}

export function summarizeUiIrBehavior(document = {}) {
  const states = Array.isArray(document.states) ? document.states : []
  const events = Array.isArray(document.events) ? document.events : []
  const transitions = Array.isArray(document.transitions) ? document.transitions : []
  const bindings = Array.isArray(document.bindings) ? document.bindings : []
  const stateIndex = indexByReference(states)
  const eventIndex = indexByReference(events)
  const nodeRecords = collectUiIrNodes(document.screen)
  const nodeIndex = indexByReference(nodeRecords.map(({ node }) => node))
  const dangling = []
  for (const item of transitions) {
    for (const [field, index] of [["from", stateIndex], ["to", stateIndex], ["event", eventIndex]]) {
      if (!hasReference(item, field)) continue
      const key = referenceKey(item?.[field])
      if (!key || !index.has(key)) dangling.push({ path: "transitions." + (item.id || "unknown") + "." + field, reference: item[field] })
    }
  }
  for (const item of bindings) {
    if (hasReference(item, "nodeId")) {
      const nodeKey = referenceKey(item?.nodeId)
      if (!nodeKey || !nodeIndex.has(nodeKey)) dangling.push({ path: "bindings." + (item.id || "unknown") + ".nodeId", reference: item.nodeId })
    }
    const sourceValue = item?.source
    const source = String(sourceValue || "")
    const objectSourceKey = referenceKey(sourceValue)
    const invalidObjectSource = isRecord(sourceValue) && (!objectSourceKey || (!stateIndex.has(objectSourceKey) && !eventIndex.has(objectSourceKey)))
    if (invalidObjectSource || (source.startsWith("state:") && !hasStateReference(source, stateIndex)) || (source.startsWith("event:") && !hasEventReference(source, eventIndex))) {
      dangling.push({ path: "bindings." + (item.id || "unknown") + ".source", reference: item.source })
    }
  }
  return { states, events, transitions, bindings, dangling, valid: dangling.length === 0 }
}

export function summarizeUiIrChannelsV1(document = {}) {
  const behavior = summarizeUiIrBehavior(document)
  const nodes = collectUiIrNodes(document.screen).map(({ node }) => node)
  const hasContent = nodes.some((node) => node.kind === "Content" || node.type === "Text" || node.contentKind)
  const hasSlots = nodes.some((node) => Object.values(node.slots || {}).some((values) => Array.isArray(values) && values.length > 0))
  const hasAccessibility = nodes.some((node) => isRecord(node.accessibility))
  const hasResponsive = nodes.some((node) => isRecord(node.responsive || node.layout?.responsive))
  return {
    intent: Boolean(document.intent && (document.intent.goal != null || document.intent.constraints?.length)),
    structure: Boolean(document.screen),
    tokens: Boolean(document.tokens && Object.keys(document.tokens).length),
    content: hasContent,
    assets: Array.isArray(document.assets) && document.assets.length > 0 || nodes.some((node) => node.kind === "Asset" || node.type === "Image" || node.assetKind),
    behavior: Boolean(behavior.states.length || behavior.events.length || behavior.transitions.length || behavior.bindings.length),
    provenance: Boolean(document.provenance && Object.keys(document.provenance).length),
    lossBudget: Boolean(document.lossBudget && (document.lossBudget.allowed?.length || document.lossBudget.records?.length)),
    state: behavior.states.length > 0,
    events: behavior.events.length > 0,
    transitions: behavior.transitions.length > 0,
    bindings: behavior.bindings.length > 0,
    slots: hasSlots,
    accessibility: hasAccessibility,
    responsive: hasResponsive,
  }
}
