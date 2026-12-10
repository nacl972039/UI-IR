import { chromium } from "playwright"
import { execFileSync } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  buildUiIrRepairPrompt,
  createOpenAiCompatibleProposalGenerator,
  createOpenAiCompatibleTextGenerator,
} from "../../packages/ui-ir/src/llm-harness.js"
import {
  loadWebHarnessEntries,
  runDirectCodeBaselineExperiment,
  runLlmUiIrHarnessExperiment,
} from "./llm-uiir-harness-runner.mjs"

export const HOSTED_RUNNER_VERSION = "0.3"
export const HOSTED_PROMPT_POLICY = "fixed-ui-ir-harness-v0.2-slots-content-a11y"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const DEFAULT_CONFIG_PATH = path.join(REPO_ROOT, "config/llm-uiir-hosted.example.json")
const DEFAULT_OUTPUT_ROOT = path.join(REPO_ROOT, "outputs/research-llm-harness-v0.3/hosted-openai-compatible")
const GROUPS = ["A", "C", "D"]
const SMOKE_CASE_ID = "interactive-form.web.baseline"

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    if (!value.startsWith("--")) continue
    const key = value.slice(2)
    args[key] = argv[index + 1]?.startsWith("--") || argv[index + 1] == null ? true : argv[++index]
  }
  return args
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"))
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, JSON.stringify(value, null, 2) + "\n", "utf8")
}

function normalizeBaseUrl(value) {
  const text = String(value || "").trim().replace(/\/+$/, "")
  if (!text) return null
  return text.endsWith("/v1") ? text : text + "/v1"
}

export function normalizeHostedConfig(input = {}) {
  const groups = (Array.isArray(input.groups) ? input.groups : GROUPS)
    .map((group) => String(group).toUpperCase())
    .filter((group, index, values) => GROUPS.includes(group) && values.indexOf(group) === index)
  const normalizedGroups = groups.length ? groups : [...GROUPS]
  const runKind = String(input.runKind || (Array.isArray(input.cases) ? "smoke" : "formal")).toLowerCase() === "smoke"
    ? "smoke"
    : "formal"
  return {
    provider: input.provider || "openai-compatible-hosted",
    baseURLEnv: input.baseURLEnv || "LLM_BASE_URL",
    modelEnv: input.modelEnv || "LLM_MODEL",
    apiKeyEnv: input.apiKeyEnv || "LLM_API_KEY",
    baseURL: input.baseURL || null,
    model: input.model || null,
    apiKey: null,
    backend: input.backend || "hosted-api",
    remoteInference: true,
    contextLength: Number.isFinite(input.contextLength) ? input.contextLength : 8192,
    temperature: Number.isFinite(input.temperature) ? input.temperature : 0,
    seed: Number.isFinite(input.seed) ? input.seed : 7,
    target: input.target || "web",
    hostRole: input.hostRole || "controller-and-remote-inference",
    hostId: input.hostId || "hosted-openai-compatible",
    manifestPath: input.manifestPath || "docs/research/datasets/ui-ir-v1/manifest.json",
    cases: Array.isArray(input.cases) ? input.cases.map(String) : undefined,
    groups: normalizedGroups,
    runKind,
    captureScreenshots: input.captureScreenshots === true,
    outputDirectory: input.outputDirectory || null,
  }
}

export function resolveHostedConfig(input = {}, env = process.env) {
  const normalized = normalizeHostedConfig(input)
  const baseURL = normalizeBaseUrl(normalized.baseURL || env[normalized.baseURLEnv])
  const model = String(normalized.model || env[normalized.modelEnv] || "").trim() || null
  const apiKey = String(normalized.apiKey || env[normalized.apiKeyEnv] || "").trim() || null
  const missingEnvironment = []
  if (!baseURL) missingEnvironment.push(normalized.baseURLEnv)
  if (!model) missingEnvironment.push(normalized.modelEnv)
  if (!apiKey) missingEnvironment.push(normalized.apiKeyEnv)
  return {
    ...normalized,
    baseURL,
    model,
    apiKey,
    missingEnvironment,
  }
}

export function createHostedProviderHeaders(config = {}) {
  const apiKey = config.apiKey || null
  return {
    "content-type": "application/json",
    ...(apiKey ? { authorization: "Bearer " + String(apiKey) } : {}),
  }
}

export function trackHostedProviderUsage(generator, state = {}) {
  if (typeof generator !== "function") throw new Error("hosted provider generator is required")
  return async (...args) => {
    const result = await generator(...args)
    if (result && typeof result === "object" && result.usage != null) {
      state.observed = true
    }
    return result
  }
}

export function createHostedExperimentMetadata(config = {}, capabilities = {}) {
  return {
    remoteInference: true,
    provider: {
      name: config.provider == null ? null : String(config.provider),
      baseURL: config.baseURL == null ? null : String(config.baseURL),
    },
    model: {
      name: config.model == null ? null : String(config.model),
      backend: config.backend == null ? null : String(config.backend),
      contextLength: Number.isFinite(config.contextLength) ? config.contextLength : null,
      temperature: Number.isFinite(config.temperature) ? config.temperature : null,
      seed: config.seed == null ? null : config.seed,
    },
    capabilities: {
      responseFormatRequested: "json_object",
      seedRequested: config.seed == null ? null : config.seed,
      seedSupport: capabilities.seedSupport || "unknown",
      usageObserved: capabilities.usageObserved == null ? false : Boolean(capabilities.usageObserved),
      modelListPreflight: capabilities.modelListPreflight || "unknown",
    },
  }
}

export function sanitizeModelSlug(value) {
  const slug = String(value || "")
    .trim()
    .replace(/\.\.+/g, "-")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/[\u0000-\u001f\u007f]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
  return slug || "model"
}

function relativeArtifactPath(filePath) {
  const resolved = path.resolve(String(filePath))
  const relative = path.relative(REPO_ROOT, resolved)
  if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
    return relative.split(path.sep).join("/")
  }
  return resolved
}

function defaultOutputDirectory(config) {
  const modelSlug = sanitizeModelSlug(config.model)
  const runKind = config.runKind === "smoke" ? "smoke" : "formal"
  return path.join(DEFAULT_OUTPUT_ROOT, modelSlug, runKind)
}

export function resolveHostedOutputDirectory(config = {}, requestedOutput = null) {
  const derived = defaultOutputDirectory(config)
  const requested = requestedOutput == null ? "" : String(requestedOutput).trim()
  const candidate = requested ? path.resolve(REPO_ROOT, requested) : derived
  const hostedRoot = path.resolve(DEFAULT_OUTPUT_ROOT)
  const relative = path.relative(hostedRoot, candidate)
  const insideHostedRoot = relative === "" || (
    relative &&
    !relative.startsWith("..") &&
    !path.isAbsolute(relative)
  )
  const hasRtx4070Segment = candidate
    .split(path.sep)
    .some((segment) => /^rtx4070/i.test(segment))
  if (!insideHostedRoot || hasRtx4070Segment) return derived
  return candidate
}

export function validateHostedSmokeGate(summary, config = {}) {
  if (!summary || summary.status !== "completed") {
    return {
      status: "unavailable",
      reason: "a completed hosted smoke run is required before formal execution",
    }
  }
  if (summary.preflight?.status !== "pass") {
    return {
      status: "unavailable",
      reason: "hosted smoke preflight did not pass",
    }
  }
  if (summary.caseCount !== 1 || summary.model?.name !== config.model) {
    return {
      status: "unavailable",
      reason: "hosted smoke model or case count does not match the formal configuration",
    }
  }
  if (summary.provider?.baseURL !== config.baseURL) {
    return {
      status: "unavailable",
      reason: "hosted smoke provider endpoint does not match the formal configuration",
    }
  }
  const completedGroups = new Set(
    (Array.isArray(summary.groups) ? summary.groups : [])
      .filter((group) => group?.status === "completed")
      .map((group) => String(group.group || "").toUpperCase()),
  )
  if (!GROUPS.every((group) => completedGroups.has(group))) {
    return {
      status: "unavailable",
      reason: "hosted smoke did not complete every A/C/D group",
    }
  }
  return { status: "pass", reason: null }
}

export function validateHostedBenchmarkCaseCount(caseCount, runKind) {
  const expectedCaseCount = runKind === "smoke" ? 1 : 12
  return caseCount === expectedCaseCount
    ? { status: "pass", expectedCaseCount, reason: null }
    : {
      status: "unavailable",
      expectedCaseCount,
      reason: "hosted " + runKind + " benchmark requires " + expectedCaseCount + " eligible Web cases",
    }
}

export function redactSensitiveText(value, config = {}) {
  let text = String(value || "")
  const secret = String(config.apiKey || "")
  if (secret) text = text.split(secret).join("[REDACTED]")
  return text
}

function experimentUsageObserved(experiment) {
  return Array.isArray(experiment?.runs)
    && experiment.runs.some((run) => Number.isFinite(run?.metrics?.tokenCost))
}

function providerUnavailable(reason) {
  return {
    status: "unavailable",
    modelAvailable: false,
    reason: String(reason || "hosted provider is unavailable"),
  }
}

export function checkHostedRuntime({
  nodeVersion = process.version,
  npmVersion = undefined,
} = {}) {
  const nodeMajor = Number.parseInt(String(nodeVersion).replace(/^v/, "").split(".")[0], 10)
  if (!Number.isFinite(nodeMajor) || nodeMajor < 20) {
    return {
      status: "unavailable",
      node: { status: "unavailable", version: nodeVersion },
      npm: { status: "unknown", version: npmVersion || null },
      reason: "Node.js 20 or newer is required",
    }
  }
  const hasProvidedNpmVersion = npmVersion !== undefined
  let resolvedNpmVersion = npmVersion
  if (!hasProvidedNpmVersion) {
    try {
      const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm"
      resolvedNpmVersion = execFileSync(npmCommand, ["--version"], {
        encoding: "utf8",
        shell: process.platform === "win32",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
    } catch {
      resolvedNpmVersion = null
    }
  }
  if (!resolvedNpmVersion) {
    return {
      status: "unavailable",
      node: { status: "pass", version: nodeVersion },
      npm: { status: "unavailable", version: null },
      reason: "npm is unavailable",
    }
  }
  return {
    status: "pass",
    node: { status: "pass", version: nodeVersion },
    npm: { status: "pass", version: resolvedNpmVersion },
    reason: null,
  }
}

async function checkHostedProvider(config, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") {
    return providerUnavailable("fetch implementation is unavailable")
  }
  if (!config.baseURL || !config.model || !config.apiKey) {
    return providerUnavailable("missing required hosted provider configuration")
  }
  const url = normalizeBaseUrl(config.baseURL) + "/models"
  try {
    const response = await fetchImpl(url, {
      headers: createHostedProviderHeaders(config),
    })
    let payload = null
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
    if (!response.ok) {
      return providerUnavailable("provider returned HTTP " + response.status)
    }
    const models = Array.isArray(payload?.data) ? payload.data : []
    const modelIds = models
      .map((entry) => String(entry?.id || entry?.name || ""))
      .filter(Boolean)
    const modelAvailable = modelIds.includes(String(config.model))
    return {
      status: modelAvailable ? "pass" : "unavailable",
      endpoint: config.baseURL,
      model: config.model,
      modelAvailable,
      availableModels: modelIds,
      reason: modelAvailable ? null : "configured model is not listed by the provider",
    }
  } catch (error) {
    return providerUnavailable(redactSensitiveText(
      error?.message || "provider endpoint could not be reached",
      config,
    ))
  }
}

async function launchHostedChromium() {
  let browser
  try {
    browser = await chromium.launch({ headless: true })
    return {
      status: "pass",
      browser: "chromium",
      version: typeof browser.version === "function" ? browser.version() : null,
    }
  } catch (error) {
    return {
      status: "unavailable",
      browser: "chromium",
      reason: error?.message || "Chromium is unavailable",
    }
  } finally {
    await browser?.close().catch(() => {})
  }
}

export async function runHostedPreflight({
  config,
  fetchImpl = globalThis.fetch,
  launchChromium = launchHostedChromium,
  runtimePreflight = checkHostedRuntime,
} = {}) {
  const runtime = await runtimePreflight()
  if (runtime.status !== "pass") {
    return {
      status: "unavailable",
      reason: runtime.reason || "Node.js/npm runtime is unavailable",
      runtime,
      provider: providerUnavailable(runtime.reason),
      chromium: null,
    }
  }
  if (!config || !Array.isArray(config.missingEnvironment)) {
    return {
      status: "unavailable",
      reason: "hosted configuration was not resolved",
      runtime,
      provider: providerUnavailable("hosted configuration was not resolved"),
      chromium: null,
    }
  }
  if (config.missingEnvironment.length > 0) {
    const reason = "missing required environment variables: " + config.missingEnvironment.join(", ")
    return {
      status: "unavailable",
      reason,
      runtime,
      provider: providerUnavailable(reason),
      chromium: null,
    }
  }
  const provider = await checkHostedProvider(config, fetchImpl)
  if (provider.status !== "pass") {
    return {
      status: "unavailable",
      reason: provider.reason,
      runtime,
      provider,
      chromium: null,
    }
  }
  let chromiumResult
  try {
    chromiumResult = await launchChromium()
  } catch (error) {
    chromiumResult = {
      status: "unavailable",
      browser: "chromium",
      reason: error?.message || "Chromium is unavailable",
    }
  }
  return {
    status: chromiumResult.status === "pass" ? "pass" : "unavailable",
    reason: chromiumResult.status === "pass" ? null : chromiumResult.reason,
    runtime,
    provider,
    chromium: chromiumResult,
  }
}

export function createUnavailableHostedGroupResult({ group, reason } = {}) {
  return {
    version: HOSTED_RUNNER_VERSION,
    kind: "ui-ir-llm-harness-unavailable-experiment",
    status: "unavailable",
    reason: String(reason || "hosted experiment group is unavailable"),
    protocol: {
      version: "0.2",
      group: String(group || "").toUpperCase(),
      benchmark: "ui-ir-web-research-v1",
      caseCount: 0,
    },
    runs: [],
    productSummaries: [],
    summary: {
      version: "0.2",
      kind: "ui-ir-llm-harness-summary",
      runCount: 0,
      statuses: {
        accepted: 0,
        "needs-clarification": 0,
        rejected: 0,
        inconclusive: 0,
      },
    },
  }
}

function buildEnvironment(config) {
  return {
    hostRole: config.hostRole,
    hostId: config.hostId,
    os: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    inferenceEndpoint: config.baseURL,
    inferenceBackend: config.backend,
    hardwareProfile: {
      gpu: "remote",
      inferenceMode: "hosted",
    },
    remoteInference: true,
  }
}

function providerOptions(config) {
  return {
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    model: config.model,
    provider: config.provider,
    backend: config.backend,
    contextLength: config.contextLength,
    temperature: config.temperature,
    seed: config.seed,
  }
}

function groupRuntimeOptions(config, outputDirectory, group) {
  const options = clone(config.runtimeWorkflowOptions || {})
  if (config.captureScreenshots) {
    options.screenshotDir = path.join(outputDirectory, "screenshots", group.toLowerCase())
  }
  return options
}

async function runGroup({
  group,
  entries,
  config,
  outputDirectory,
  environment,
  preflight,
}) {
  const outputPath = path.join(outputDirectory, "experiment-" + group.toLowerCase() + ".json")
  if (preflight.status !== "pass") {
    const unavailable = createUnavailableHostedGroupResult({
      group,
      reason: preflight.reason || "hosted preflight is unavailable",
    })
    await writeJson(outputPath, unavailable)
    return {
      group,
      status: unavailable.status,
      outputPath: relativeArtifactPath(outputPath),
      reason: unavailable.reason,
      usageObserved: false,
    }
  }

  const options = providerOptions(config)
  const usageState = { observed: false }
  const modelMetadata = {
    name: config.model,
    backend: config.backend,
    contextLength: config.contextLength,
    temperature: config.temperature,
    seed: config.seed,
  }
  const providerMetadata = {
    name: config.provider,
    baseURL: config.baseURL,
    remoteInference: true,
  }
  try {
    let experiment
    const runtimeWorkflowOptions = groupRuntimeOptions(config, outputDirectory, group)
    if (group === "A") {
      const generateCode = trackHostedProviderUsage(createOpenAiCompatibleTextGenerator({
        ...options,
        systemPrompt: [
          "You are a front-end code generator.",
          "Generate a complete standalone HTML artifact for the requested UI.",
          "Return only HTML, CSS, and JavaScript without markdown fences.",
          "Do not embed a UI-IR manifest or claim runtime verification.",
        ].join(" "),
      }), usageState)
      experiment = await runDirectCodeBaselineExperiment({
        entries,
        target: config.target,
        model: modelMetadata,
        provider: providerMetadata,
        environment,
        seed: config.seed,
        temperature: config.temperature,
        contextLength: config.contextLength,
        runtimeWorkflowOptions,
        codeForCase: async (entry, context) => generateCode({
          input: context.input,
          attempt: 0,
          model: options,
        }),
      })
    } else {
      const generateProposal = trackHostedProviderUsage(
        createOpenAiCompatibleProposalGenerator(options),
        usageState,
      )
      const repairProposal = async (entry, context) => generateProposal({
        input: {
          prompt: buildUiIrRepairPrompt(context),
          expectedChannels: context.input.expectedChannels,
        },
        attempt: context.attempt,
        model: options,
      })
      experiment = await runLlmUiIrHarnessExperiment({
        entries,
        group,
        target: config.target,
        model: modelMetadata,
        provider: providerMetadata,
        environment,
        seed: config.seed,
        temperature: config.temperature,
        contextLength: config.contextLength,
        runtimeWorkflowOptions,
        proposalForCase: async (entry, input) => generateProposal({
          input,
          attempt: 0,
          model: options,
        }),
        repairForCase: group === "D" ? repairProposal : undefined,
      })
    }
    await writeJson(outputPath, experiment)
    return {
      group,
      status: "completed",
      outputPath: relativeArtifactPath(outputPath),
      runCount: experiment.summary?.runCount || 0,
      statuses: clone(experiment.summary?.statuses || {}),
      usageObserved: usageState.observed || experimentUsageObserved(experiment),
    }
  } catch (error) {
    const unavailable = createUnavailableHostedGroupResult({
      group,
      reason: redactSensitiveText(
        error?.message || "hosted experiment group failed before producing a result",
        config,
      ),
    })
    await writeJson(outputPath, unavailable)
    return {
      group,
      status: unavailable.status,
      outputPath: relativeArtifactPath(outputPath),
      reason: unavailable.reason,
      usageObserved: false,
    }
  }
}

function parseConfigPath(args) {
  return path.resolve(String(
    args.config
      || process.env.LLM_UIIR_HOSTED_CONFIG
      || DEFAULT_CONFIG_PATH,
  ))
}

async function runCli(argv) {
  const args = parseArgs(argv)
  const configPath = parseConfigPath(args)
  const rawConfig = await readJson(configPath)
  const config = resolveHostedConfig(rawConfig, process.env)
  const outputDirectory = resolveHostedOutputDirectory(
    config,
    args.output || config.outputDirectory,
  )
  const environment = buildEnvironment(config)
  const entriesResult = await loadWebHarnessEntries({
    manifestPath: path.resolve(REPO_ROOT, config.manifestPath),
    includeCases: config.runKind === "smoke" ? [SMOKE_CASE_ID] : undefined,
  })
  const benchmarkGate = validateHostedBenchmarkCaseCount(entriesResult.entries.length, config.runKind)
  let smokeGate = null
  if (config.runKind === "formal") {
    let smokeSummary = null
    try {
      smokeSummary = await readJson(path.join(path.dirname(outputDirectory), "smoke", "run-summary.json"))
    } catch {
      smokeSummary = null
    }
    smokeGate = validateHostedSmokeGate(smokeSummary, config)
  }
  const preflight = benchmarkGate.status === "unavailable"
    ? {
      status: "unavailable",
      reason: benchmarkGate.reason,
      runtime: checkHostedRuntime(),
      provider: providerUnavailable(benchmarkGate.reason),
      chromium: null,
    }
    : smokeGate?.status === "unavailable"
    ? {
      status: "unavailable",
      reason: smokeGate.reason,
      runtime: checkHostedRuntime(),
      provider: providerUnavailable(smokeGate.reason),
      chromium: null,
    }
    : await runHostedPreflight({ config })
  const experimentMetadata = createHostedExperimentMetadata(config, {
    modelListPreflight: preflight.provider?.status || "unavailable",
  })

  await mkdir(path.join(outputDirectory, "logs"), { recursive: true })
  const manifestPath = path.join(outputDirectory, "experiment-manifest.json")
  await writeJson(manifestPath, {
    version: HOSTED_RUNNER_VERSION,
    kind: "ui-ir-llm-harness-hosted-manifest",
    experimentId: "llm-uiir-harness-v0.3-" + sanitizeModelSlug(config.model) + "-" + config.runKind,
    runKind: config.runKind,
    target: config.target,
    groups: config.groups,
    caseIds: entriesResult.entries.map((entry) => entry.caseId),
    benchmarkGate,
    model: experimentMetadata.model,
    provider: experimentMetadata.provider,
    inferenceBackend: config.backend,
    remoteInference: true,
    providerCapabilities: experimentMetadata.capabilities,
    environment,
    fixedVariables: {
      sameInput: true,
      sameModel: true,
      sameTarget: true,
      sameBenchmark: true,
      sameProjector: true,
      sameRuntimeWorkflow: true,
      promptPolicy: HOSTED_PROMPT_POLICY,
    },
  })
  await writeJson(path.join(outputDirectory, "logs", "preflight.json"), {
    ...preflight,
    providerCapabilities: experimentMetadata.capabilities,
  })

  const groupResults = []
  for (const group of config.groups) {
    process.stdout.write("Running hosted UI-IR Harness group " + group + "...\n")
    groupResults.push(await runGroup({
      group,
      entries: entriesResult.entries,
      config,
      outputDirectory,
      environment,
      preflight,
    }))
  }

  const unavailableCount = groupResults.filter((result) => result.status === "unavailable").length
  const usageObserved = groupResults.some((result) => result.usageObserved === true)
  const finalCapabilities = createHostedExperimentMetadata(config, {
    modelListPreflight: preflight.provider?.status || "unavailable",
    usageObserved,
  }).capabilities
  await writeJson(manifestPath, {
    version: HOSTED_RUNNER_VERSION,
    kind: "ui-ir-llm-harness-hosted-manifest",
    experimentId: "llm-uiir-harness-v0.3-" + sanitizeModelSlug(config.model) + "-" + config.runKind,
    runKind: config.runKind,
    target: config.target,
    groups: config.groups,
    caseIds: entriesResult.entries.map((entry) => entry.caseId),
    model: experimentMetadata.model,
    provider: experimentMetadata.provider,
    inferenceBackend: config.backend,
    remoteInference: true,
    providerCapabilities: finalCapabilities,
    environment,
    fixedVariables: {
      sameInput: true,
      sameModel: true,
      sameTarget: true,
      sameBenchmark: true,
      sameProjector: true,
      sameRuntimeWorkflow: true,
      promptPolicy: HOSTED_PROMPT_POLICY,
    },
  })
  const runSummary = {
    version: HOSTED_RUNNER_VERSION,
    kind: "ui-ir-llm-harness-hosted-run-summary",
    status: preflight.status !== "pass"
      ? "unavailable"
      : unavailableCount
        ? "completed-with-unavailable"
        : "completed",
    runKind: config.runKind,
    outputDirectory: relativeArtifactPath(outputDirectory),
    configFile: relativeArtifactPath(configPath),
    benchmark: "ui-ir-web-research-v1",
    caseCount: entriesResult.entries.length,
    benchmarkGate,
    smokeGate,
    preflight,
    provider: experimentMetadata.provider,
    model: experimentMetadata.model,
    remoteInference: true,
    providerCapabilities: finalCapabilities,
    groups: groupResults,
    returnedArtifacts: [
      "experiment-manifest.json",
      "experiment-a.json",
      "experiment-c.json",
      "experiment-d.json",
      "logs/preflight.json",
      "run-summary.json",
    ],
  }
  await writeJson(path.join(outputDirectory, "run-summary.json"), runSummary)
  process.stdout.write(JSON.stringify({
    status: runSummary.status,
    outputDirectory: runSummary.outputDirectory,
    caseCount: entriesResult.entries.length,
    groups: groupResults.map((result) => ({
      group: result.group,
      status: result.status,
    })),
  }) + "\n")
  if (unavailableCount) process.exitCode = 2
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).catch((error) => {
    process.stderr.write("hosted UI-IR harness runner error: " + (error?.message || String(error)) + "\n")
    process.exitCode = 1
  })
}
