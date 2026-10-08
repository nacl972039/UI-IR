import { chromium } from "playwright"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import {
  buildWebRuntimeHook,
  buildWebRuntimeDescriptor,
} from "../src/web-runtime.js"
import { createWebVisualConfig } from "./visual-web.js"
import { fnv1a32 } from "./protocol.js"

export { buildWebRuntimeHook, buildWebRuntimeDescriptor, matchesExpected }

const ALLOWED_ACTIONS = new Set(["click", "fill", "select", "focus", "blur"])
const ALLOWED_CHANNELS = new Set(["structure", "content", "assets", "state", "events", "transitions", "bindings"])

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function actionFailure({ reason, path = "runtime", channelStatus = {} }) {
  const channels = {
    structure: channelStatus.structure || "fail",
    content: channelStatus.content || "fail",
    assets: channelStatus.assets || "fail",
    state: channelStatus.state || "fail",
    events: channelStatus.events || "fail",
    transitions: channelStatus.transitions || "fail",
    bindings: channelStatus.bindings || "fail",
  }
  return {
    version: "1",
    target: "web",
    mode: "browser-workflow",
    scope: "traceable-runtime",
    status: "fail",
    channels,
    scenarios: [],
    screenshots: [],
    losses: [{ path, field: "runtime", reason: reason || "workflow execution failed", severity: "critical", allowed: false }],
    evidence: {},
  }
}

function unavailableObservation(error) {
  return {
    version: "1",
    target: "web",
    mode: "browser-workflow",
    scope: "traceable-runtime",
    status: "unavailable",
    channels: {
      structure: "unavailable",
      content: "unavailable",
      assets: "unavailable",
      state: "unavailable",
      events: "unavailable",
      transitions: "unavailable",
      bindings: "unavailable",
    },
    scenarios: [],
    screenshots: [],
    losses: [{ path: "browser", field: "runtime", reason: error && error.message ? error.message : "browser toolchain is unavailable", severity: "warn", allowed: false }],
    evidence: { browserAvailable: false },
  }
}

function validateWorkflow(workflow) {
  if (!isRecord(workflow)) {
    return actionFailure({ reason: "workflow declaration is missing", path: "workflow" })
  }
  const steps = Array.isArray(workflow.steps) ? workflow.steps : []
  const assertions = Array.isArray(workflow.assertions) ? workflow.assertions : []
  const stepIds = new Set()
  for (const step of steps) {
    if (!isRecord(step)) return actionFailure({ reason: "workflow step is missing", path: "workflow.steps" })
    if (!step.id || stepIds.has(step.id)) return actionFailure({ reason: "workflow declaration contains duplicate step id", path: "workflow.steps" })
    if (!ALLOWED_ACTIONS.has(step.action)) return actionFailure({ reason: "workflow step action is invalid: " + step.action, path: "workflow.steps" })
    const target = step.target || {}
    if (!target.uiIrId && !target.selector) return actionFailure({ reason: "workflow step target is missing", path: "workflow.steps" })
    stepIds.add(step.id)
  }
  const assertionIds = new Set()
  for (const assertion of assertions) {
    if (!isRecord(assertion)) return actionFailure({ reason: "workflow assertion is missing", path: "workflow.assertions" })
    if (!assertion.id || assertionIds.has(assertion.id)) return actionFailure({ reason: "workflow declaration contains duplicate assertion id", path: "workflow.assertions" })
    if (!ALLOWED_CHANNELS.has(assertion.channel)) return actionFailure({ reason: "workflow assertion channel is invalid: " + assertion.channel, path: "workflow.assertions" })
    if (assertion.afterStep != null && !stepIds.has(assertion.afterStep)) return actionFailure({ reason: "workflow assertion afterStep references unknown step", path: "workflow.assertions" })
    assertionIds.add(assertion.id)
  }
  const screenshotIds = new Set()
  for (const screenshot of Array.isArray(workflow.screenshots) ? workflow.screenshots : []) {
    if (!isRecord(screenshot) || !screenshot.id || screenshotIds.has(screenshot.id)) {
      return actionFailure({ reason: "workflow declaration contains duplicate or missing screenshot id", path: "workflow.screenshots" })
    }
    if (screenshot.afterStep != null && !stepIds.has(screenshot.afterStep)) {
      return actionFailure({ reason: "workflow screenshot afterStep references unknown step", path: "workflow.screenshots" })
    }
    screenshotIds.add(screenshot.id)
  }
  return { valid: true }
}

function resolveLocator(page, target) {
  if (target.uiIrId) {
    return page.locator('[data-ui-ir-id="' + target.uiIrId.replace(/"/g, '\\"') + '"]')
  }
  return page.locator(target.selector)
}

async function executeStep(page, step, timeout) {
  const locator = resolveLocator(page, step.target)
  await locator.waitFor({ state: "visible", timeout })
  switch (step.action) {
    case "click":
      await locator.click()
      break
    case "fill":
      await locator.fill(step.value || "")
      break
    case "select":
      await locator.selectOption(step.value || "")
      break
    case "focus":
      await locator.focus()
      break
    case "blur":
      await locator.blur()
      break
    default:
      throw new Error("unsupported workflow action: " + step.action)
  }
}

async function evaluateSnapshotPath(page, path) {
  const segments = String(path || "").split(".").filter(Boolean)
  if (segments.length < 3) return {}
  const prefix = segments.slice(0, 2).join(".")
  if (!prefix.startsWith("window.__UI_IR_RUNTIME__")) return {}
  const remainder = segments.slice(2)
  if (!remainder.length) return {}
  if (remainder[0] === "snapshot") {
    const relative = remainder.slice(1).join(".")
    if (!relative) return {}
    return page.evaluate((path) => {
      const segments = String(path || "").split(".").filter(Boolean)
      let current = window.__UI_IR_RUNTIME__ && window.__UI_IR_RUNTIME__.snapshot ? window.__UI_IR_RUNTIME__.snapshot() : {}
      for (const segment of segments) current = current && current[segment]
      return current
    }, relative)
  }
  const method = remainder[0]
  if (!["events", "transitions", "bindings"].includes(method)) return {}
  return page.evaluate((methodName) => {
    const runtime = window.__UI_IR_RUNTIME__
    if (!runtime || typeof runtime[methodName] !== "function") return []
    return runtime[methodName]()
  }, method)
}

function matchesExpected(actual, expected) {
  if (Array.isArray(actual) || Array.isArray(expected)) {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false
    if (actual.length !== expected.length) return false
    return expected.every((value, index) => matchesExpected(actual[index], value))
  }

  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    return Object.keys(expected).every((key) => matchesExpected(actual[key], expected[key]))
  }

  return actual === expected
}

async function evaluateExternalObservable(page, observable) {
  const type = String(observable?.type || "")
  const selector = observable?.selector ? String(observable.selector) : null
  if (type === "event") {
    const events = await page.evaluate(() => Array.isArray(window.__UI_IR_EXTERNAL_EVENTS__) ? window.__UI_IR_EXTERNAL_EVENTS__ : [])
    return events.filter((event) => (!observable.event || event.type === observable.event) && (!selector || event.selector === selector))
  }
  if (!selector) return undefined
  const locator = page.locator(selector).first()
  if (type === "text") return (await locator.textContent())?.trim() || ""
  if (type === "value") return locator.inputValue()
  if (type === "visible") return locator.isVisible()
  if (type === "attribute") return locator.getAttribute(String(observable.name || ""))
  return undefined
}

async function pollAssertion(page, assertion, timeoutMs, options = {}) {
  const start = Date.now()
  let lastActual
  while (Date.now() - start < timeoutMs) {
    lastActual = options.oracle === "external" && assertion.observable
      ? await evaluateExternalObservable(page, assertion.observable)
      : await evaluateSnapshotPath(page, assertion.path)
    if (matchesExpected(lastActual, assertion.expected)) {
      return { actual: lastActual, passed: true }
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return { actual: lastActual, passed: false }
}

export async function runUiIrWebWorkflow(artifact, workflow, options = {}) {
  const validation = validateWorkflow(workflow)
  if (!validation.valid) {
    return validation
  }

  let browser
  try {
    browser = await chromium.launch({
      headless: options.headless !== false,
      ...(options.browserExecutablePath ? { executablePath: options.browserExecutablePath } : {}),
    })
  } catch (error) {
    return unavailableObservation(error)
  }

  const visualConfig = createWebVisualConfig(options)
  const page = await browser.newPage({ viewport: visualConfig.viewport, deviceScaleFactor: visualConfig.deviceScaleFactor })
  const runtimeErrors = []
  const runtimeResourceErrors = []
  page.on("console", (msg) => runtimeErrors.push({ message: msg.text(), type: msg.type() }))
  page.on("pageerror", (error) => runtimeErrors.push({ message: error && error.message, type: "pageerror" }))
  page.on("requestfailed", (request) => runtimeResourceErrors.push({ url: request.url(), failure: request.failure() && request.failure().errorText }))

  try {
    const browserVersion = typeof browser.version === "function" ? browser.version() : null
    await page.setContent(String(artifact || ""))
    await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }" })
    if (visualConfig.fontFamily) await page.addStyleTag({ content: "* { font-family: " + visualConfig.fontFamily + " !important; }" })
    const externalOracle = options.oracle === "external"
    const runtimeHook = externalOracle ? null : await page.evaluate("typeof window.__UI_IR_RUNTIME__ !== 'undefined' ? window.__UI_IR_RUNTIME__ : null")
    if (!externalOracle && !isRecord(runtimeHook)) {
      await page.close()
      return actionFailure({ reason: "runtime hook is missing", path: "runtime.hook" })
    }

    if (externalOracle) {
      await page.evaluate(() => {
        window.__UI_IR_EXTERNAL_EVENTS__ = []
        if (!window.__UI_IR_EXTERNAL_EVENTS_INSTALLED__) {
          document.addEventListener("click", (event) => {
            const target = event.target instanceof Element ? event.target : null
            window.__UI_IR_EXTERNAL_EVENTS__.push({
              type: event.type,
              selector: target?.getAttribute("data-ui-ir-id") ? "[data-ui-ir-id=\"" + target.getAttribute("data-ui-ir-id") + "\"]" : null,
              id: target?.getAttribute("data-ui-ir-id") || null,
              defaultPrevented: event.defaultPrevented === true,
            })
          }, true)
          window.__UI_IR_EXTERNAL_EVENTS_INSTALLED__ = true
        }
      })
    }

    await page.evaluate((initialState) => {
      if (window.__UI_IR_RUNTIME__ && typeof window.__UI_IR_RUNTIME__.reset === "function") {
        window.__UI_IR_RUNTIME__.reset(initialState)
      }
    }, (workflow && workflow.initialState) || {})

    const scenario = { status: "pass", steps: [], assertions: [], losses: [] }
    const screenshots = []
    const channelStatus = {
      structure: "unavailable",
      content: "unavailable",
      assets: "unavailable",
      state: "unavailable",
      events: "unavailable",
      transitions: "unavailable",
      bindings: "unavailable",
    }
    const actionTimeoutMs = Number.isFinite(options.actionTimeoutMs) ? options.actionTimeoutMs : 5000
    const assertionTimeoutMs = Number.isFinite(options.assertionTimeoutMs) ? options.assertionTimeoutMs : 5000

    const assertionGroups = new Map()
    for (const assertion of Array.isArray(workflow.assertions) ? workflow.assertions : []) {
      const key = assertion.afterStep || null
      if (!assertionGroups.has(key)) assertionGroups.set(key, [])
      assertionGroups.get(key).push(assertion)
    }

    async function runAssertions(assertions) {
      for (const assertion of assertions) {
        const { actual, passed } = await pollAssertion(page, assertion, assertionTimeoutMs, options)
        scenario.assertions.push({ id: assertion.id, channel: assertion.channel, path: assertion.path, expected: assertion.expected, actual, passed })
        if (!passed) {
          channelStatus[assertion.channel] = "fail"
          scenario.status = "fail"
          scenario.losses.push({ assertion: assertion.id, channel: assertion.channel, path: assertion.path, expected: assertion.expected, actual })
        } else if (Object.prototype.hasOwnProperty.call(channelStatus, assertion.channel) && channelStatus[assertion.channel] !== "fail") {
          channelStatus[assertion.channel] = "pass"
        }
      }
    }

    async function captureScreenshots(declarations) {
      for (const declaration of declarations) {
        try {
          const screenshot = await page.screenshot({ type: "png", fullPage: visualConfig.fullPage })
          const result = {
            id: declaration.id,
            afterStep: declaration.afterStep || null,
            status: "pass",
            digest: fnv1a32(screenshot.toString("base64")),
            byteLength: screenshot.length,
            config: visualConfig,
          }
          if (options.screenshotDir) {
            await mkdir(options.screenshotDir, { recursive: true })
            const filename = String(declaration.id).replace(/[^a-zA-Z0-9._-]+/g, "-") + ".png"
            const path = join(options.screenshotDir, filename)
            await writeFile(path, screenshot)
            result.path = path
          }
          screenshots.push(result)
        } catch (error) {
          screenshots.push({ id: declaration.id, afterStep: declaration.afterStep || null, status: "unavailable", reason: error?.message || "screenshot capture failed", config: visualConfig })
        }
      }
    }

    const screenshotGroups = new Map()
    for (const screenshot of Array.isArray(workflow.screenshots) ? workflow.screenshots : []) {
      const key = screenshot.afterStep || null
      if (!screenshotGroups.has(key)) screenshotGroups.set(key, [])
      screenshotGroups.get(key).push(screenshot)
    }
    await captureScreenshots(screenshotGroups.get(null) || [])

    for (const step of Array.isArray(workflow.steps) ? workflow.steps : []) {
      const stepTimeout = Number.isFinite(step.timeoutMs) ? step.timeoutMs : actionTimeoutMs
      try {
        await executeStep(page, step, stepTimeout)
        scenario.steps.push({ id: step.id, action: step.action, target: step.target, status: "executed" })
      } catch (error) {
        scenario.steps.push({ id: step.id, action: step.action, target: step.target, status: "failed", error: error && error.message })
        scenario.status = "fail"
        scenario.losses.push({ step: step.id, reason: error && error.message, severity: "critical", allowed: false })
      }
      await runAssertions(assertionGroups.get(step.id) || [])
      await captureScreenshots(screenshotGroups.get(step.id) || [])
    }

    await runAssertions(assertionGroups.get(null) || [])

    const observedStructure = scenario.assertions.some((item) => item.channel === "structure")
    const observedContent = scenario.assertions.some((item) => item.channel === "content")
    const observedAssets = scenario.assertions.some((item) => item.channel === "assets")
    if (!observedStructure) channelStatus.structure = "unavailable"
    if (!observedContent) channelStatus.content = "unavailable"
    if (!observedAssets) channelStatus.assets = "unavailable"

    const observation = {
      version: "1",
      target: "web",
      mode: "browser-workflow",
      scope: "traceable-runtime",
      status: scenario.status === "pass" ? "pass" : "fail",
      channels: channelStatus,
      scenarios: [scenario],
      screenshots,
      losses: [
        ...runtimeErrors.map((err) => ({ field: "runtimeErrors", message: err && err.message, severity: "warn", allowed: false })),
        ...runtimeResourceErrors.map((err) => ({ field: "runtimeResourceErrors", url: err && err.url, message: err && err.failure, severity: "warn", allowed: false })),
      ],
      evidence: {
        browserAvailable: true,
        runtimeHookAvailable: !externalOracle,
        oracle: externalOracle ? "external-observable" : "runtime-hook",
        browserVersion,
        console: runtimeErrors,
        network: runtimeResourceErrors,
      },
    }

    await page.close()
    await browser.close().catch(() => {})
    return observation
  } catch (error) {
    return actionFailure({ reason: error && error.message ? error.message : "workflow execution failed" })
  } finally {
    await page.close().catch(() => {})
    await browser.close().catch(() => {})
  }
}

export function adaptUiIrWebWorkflowObservation(observation) {
  if (!isRecord(observation)) {
    return { status: "unavailable", reason: "no workflow observation was supplied", channels: {}, mode: "browser-workflow", scope: "traceable-runtime", losses: [], evidence: {} }
  }
  const channels = {}
  const known = ["structure", "content", "assets", "state", "events", "transitions", "bindings"]
  for (const channel of known) {
    const value = observation.channels && observation.channels[channel]
    channels[channel] = value === "pass" ? "pass" : value === "fail" ? "fail" : "unavailable"
  }
  const statuses = Object.values(channels)
  const status = statuses.includes("fail") ? "fail" : statuses.some((value) => value === "unavailable") ? "unavailable" : "pass"
  return {
    status,
    reason: observation.status === "pass" ? null : observation.status === "fail" ? "workflow observation failed" : "workflow observation is incomplete",
    channels,
    mode: observation.mode || "browser-workflow",
    scope: observation.scope || "traceable-runtime",
    losses: Array.isArray(observation.losses) ? observation.losses : [],
    evidence: isRecord(observation.evidence) ? observation.evidence : {},
    scenarios: Array.isArray(observation.scenarios) ? observation.scenarios : [],
    screenshots: Array.isArray(observation.screenshots) ? observation.screenshots : [],
  }
}
