const TRIGGER_ACTIONS = new Set(["tap", "submit", "input", "change", "focus", "blur", "toggle"])

export function buildWebRuntimeDescriptor(document = {}) {
  const supportedActions = ["click", "fill", "select", "focus", "blur"]
  const behaviorChannels = []
  if (Array.isArray(document.states) && document.states.length) behaviorChannels.push("state")
  if (Array.isArray(document.events) && document.events.length) behaviorChannels.push("events")
  if (Array.isArray(document.transitions) && document.transitions.length) behaviorChannels.push("transitions")
  if (Array.isArray(document.bindings) && document.bindings.length) behaviorChannels.push("bindings")
  return {
    version: "1",
    target: "web",
    supportedActions,
    behaviorChannels,
    behaviorDigest: String(JSON.stringify({ states: document.states, events: document.events, transitions: document.transitions, bindings: document.bindings })),
  }
}

export function buildWebRuntimeHook(document = {}) {
  const states = Array.isArray(document.states) ? document.states : []
  const events = Array.isArray(document.events) ? document.events : []
  const transitions = Array.isArray(document.transitions) ? document.transitions : []
  const bindings = Array.isArray(document.bindings) ? document.bindings : []

  const stateRecords = states.map((state) => ({
    id: String(state.id || state.name || state.value),
    nodeId: state.nodeId == null ? null : String(state.nodeId),
    name: state.name == null ? "" : String(state.name),
  }))

  const eventRecords = events.map((event) => {
    const id = String(event.id || event.name || event.value || "")
    const trigger = String(event.trigger || event.type || "")
    const nodeId = event.nodeId == null ? null : String(event.nodeId)
    if (trigger && !TRIGGER_ACTIONS.has(trigger)) return null
    return { id, trigger: trigger || "tap", nodeId }
  }).filter(Boolean)

  const transitionRecords = transitions.map((transition) => {
    const id = String(transition.id || "")
    const eventId = String(transition.event || "")
    const from = transition.from == null ? null : String(transition.from)
    const to = transition.to == null ? null : String(transition.to)
    const nodeId = transition.nodeId == null ? null : String(transition.nodeId)
    return { id, eventId, from, to, nodeId, status: "applied" }
  })

  const bindingRecords = bindings.map((binding) => {
    const id = String(binding.id || "")
    const nodeId = binding.nodeId == null ? null : String(binding.nodeId)
    const source = String(binding.source || "")
    const target = String(binding.target || "")
    const mode = String(binding.mode || "state")
    return { id, nodeId, source, target, mode, supported: mode === "state" }
  })

    return `(function() {
    const __uiIrState = ${JSON.stringify(Object.fromEntries(states.map((state) => [String(state.id || state.name || state.value), state.value])))}
    const __uiIrStateRecords = ${JSON.stringify(stateRecords)}
    const __uiIrEvents = ${JSON.stringify(eventRecords)}
    const __uiIrTransitions = ${JSON.stringify(transitionRecords)}
    const __uiIrBindings = ${JSON.stringify(bindingRecords)}
    const __uiIrLog = []
    const __uiIrEventNodes = new Set(${JSON.stringify(eventRecords.filter((event) => event.nodeId).map((event) => event.nodeId))})

    function __uiIrEvidenceAttribute(prefix, id) {
      return prefix + String(id || "").replace(/\\s+/g, "-")
    }

    function __uiIrSetEvidence(prefix, id, value) {
      if (typeof document === "undefined" || !document.documentElement) return
      document.documentElement.setAttribute(__uiIrEvidenceAttribute(prefix, id), String(value))
    }

    function __uiIrResolveNode(nodeId) {
      if (typeof document === "undefined") return null
      if (nodeId) {
        const direct = document.querySelector('[data-ui-ir-id="' + String(nodeId).replace(/"/g, '\\"') + '"]')
        if (direct) return direct
      }
      return document.querySelector('[data-ui-ir-id="root"]') || null
    }

    function __uiIrBoolean(value) {
      return value === true || value === "true" || value === "active"
    }

    function __uiIrApplyVisibleState(record, value) {
      const node = __uiIrResolveNode(record.nodeId)
      if (!node) return
      const name = String(record.name || record.id || "").toLowerCase()
      const active = __uiIrBoolean(value)
      if (name.includes("loading")) node.setAttribute("aria-busy", String(active))
      if (name.includes("error")) node.setAttribute("aria-invalid", String(active || (value != null && value !== "" && value !== false)))
      if (name.includes("disabled")) {
        const label = node.textContent ? node.textContent.trim() : "UI"
        node.setAttribute("aria-label", label + (active ? " disabled" : " enabled"))
      }
    }

    function __uiIrSyncStateEvidence() {
      for (const [key, value] of Object.entries(__uiIrState)) {
        __uiIrSetEvidence("data-ui-ir-state-", key, value === undefined ? "null" : value)
        const record = __uiIrStateRecords.find((item) => item.id === key)
        if (record) __uiIrApplyVisibleState(record, value)
      }
    }

    function __uiIrApplyBinding(sourceKey) {
      const after = __uiIrState[sourceKey]
      for (const binding of __uiIrBindings) {
        if (!binding.supported) continue
        const source = binding.source || ""
        const target = binding.target || ""
        const normalizedSource = source.startsWith("state:") ? source.slice("state:".length) : source
        const normalizedSourceKey = sourceKey.startsWith("state:") ? sourceKey.slice("state:".length) : sourceKey
        if (normalizedSource !== normalizedSourceKey) continue
        const node = __uiIrResolveNode(binding.nodeId)
        if (target === "props.disabled" && node) {
          const label = node.textContent ? node.textContent.trim() : binding.nodeId
          node.setAttribute("aria-label", label + (__uiIrBoolean(after) ? " disabled" : " enabled"))
          __uiIrSetEvidence("data-ui-ir-binding-", binding.id, "applied")
          continue
        }
        if (target === "props.value" && node && "value" in node) {
          node.value = after == null ? "" : String(after)
          __uiIrSetEvidence("data-ui-ir-binding-", binding.id, "applied")
          continue
        }
        const targetKey = target.startsWith("state:") ? target.slice("state:".length) : target
        if (!Object.prototype.hasOwnProperty.call(__uiIrState, targetKey)) {
          __uiIrSetEvidence("data-ui-ir-binding-", binding.id, "unresolved")
          continue
        }
        __uiIrState[targetKey] = after
        __uiIrSetEvidence("data-ui-ir-binding-", binding.id, "applied")
      }
    }

    function __uiIrApplyTransition(eventId) {
      const transition = __uiIrTransitions.find((item) => item.eventId === eventId)
      if (!transition) return
      if (transition.from) {
        const currentState = Object.keys(__uiIrState).find((key) => __uiIrState[key] === true || __uiIrState[key] === "active")
      if (!currentState || currentState !== transition.from) {
        transition.status = "unresolved"
          const node = __uiIrResolveNode(transition.nodeId)
          if (node) node.setAttribute("aria-pressed", "false")
          __uiIrSetEvidence("data-ui-ir-transition-", transition.id, "unresolved")
          return
        }
      }
      if (!transition.to) {
        const node = __uiIrResolveNode(transition.nodeId)
        if (node) node.setAttribute("aria-pressed", "false")
        __uiIrSetEvidence("data-ui-ir-transition-", transition.id, "unresolved")
        return
      }
      if (Object.prototype.hasOwnProperty.call(__uiIrState, transition.to)) {
        __uiIrState[transition.to] = true
        transition.status = "applied"
        const node = __uiIrResolveNode(transition.nodeId)
        if (node) {
          node.setAttribute("aria-pressed", "true")
          node.setAttribute("aria-busy", "false")
        }
        __uiIrSetEvidence("data-ui-ir-transition-", transition.id, "applied")
      } else {
        transition.status = "unresolved"
        const node = __uiIrResolveNode(transition.nodeId)
        if (node) node.setAttribute("aria-pressed", "false")
        __uiIrSetEvidence("data-ui-ir-transition-", transition.id, "unresolved")
      }
    }

    function __uiIrHandleEvent(nodeId, trigger) {
      const event = __uiIrEvents.find((item) => item.nodeId === nodeId && (item.trigger === trigger || !trigger))
      if (!event) return
      const last = __uiIrLog[__uiIrLog.length - 1]
      if (last && last.id === event.id && last.nodeId === nodeId && last.trigger === trigger && Date.now() - last.timestamp < 50) return
      __uiIrLog.push({ id: event.id, nodeId, trigger: event.trigger, timestamp: Date.now() })
      __uiIrSyncStateEvidence()
      __uiIrApplyTransition(event.id)
      Object.keys(__uiIrState).forEach((key) => __uiIrApplyBinding(key))
    }

    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("click", (event) => {
        const node = event.target && event.target.closest && event.target.closest("[data-ui-ir-id]")
        const nodeId = node ? node.getAttribute("data-ui-ir-id") : null
        if (!nodeId || !__uiIrEventNodes.has(nodeId)) return
        event.preventDefault()
        event.stopPropagation()
        __uiIrHandleEvent(nodeId, "tap")
      }, true)
    }

    window.__UI_IR_RUNTIME__ = {
      version: "1",
      target: "web",
      reset(initialState) {
        const payload = initialState && typeof initialState === "object" ? initialState : {}
        for (const key of Object.keys(__uiIrState)) {
          if (Object.prototype.hasOwnProperty.call(payload, key)) __uiIrState[key] = payload[key]
        }
        __uiIrLog.length = 0
        __uiIrSyncStateEvidence()
      },
      snapshot() {
        return Object.fromEntries(Object.entries(__uiIrState).map(([key, value]) => [key, value === undefined ? null : value]))
      },
      events() {
        return __uiIrLog.slice()
      },
      transitions() {
        return __uiIrTransitions.slice()
      },
      bindings() {
        return __uiIrBindings.slice()
      }
    }
    __uiIrSyncStateEvidence()
  })();`
}
