import { chromium } from "playwright"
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

export const RTX4070_RUNNER_VERSION = "0.1"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const DEFAULT_CONFIG_PATH = path.join(REPO_ROOT, "config/llm-uiir-rtx4070.json")
const DEFAULT_OUTPUT_DIRECTORY = path.join(REPO_ROOT, "outputs/research-llm-harness-v0.2/rtx4070-slots-content-a11y")
const GROUPS = ["A", "C", "D"]
const PROMPT_POLICY = "fixed-ui-ir-harness-v0.2-slots-content-a11y"

function relativeArtifactPath(filePath) {
  const resolved = path.resolve(String(filePath))
  const relative = path.relative(REPO_ROOT, resolved)
  if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
    return relative.split(path.sep).join("/")
  }
  return path.basename(resolved)
}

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
  const baseURL = String(value || "").replace(/\/+$/, "")
  return baseURL.endsWith("/v1") ? baseURL : baseURL + "/v1"
}

export function normalizeRtx4070Config(input = {}) {
  const groups = (Array.isArray(input.groups) ? input.groups : GROUPS)
    .map((group) => String(group).toUpperCase())
    .filter((group, index, values) => GROUPS.includes(group) && values.indexOf(group) === index)
  const hardwareInput = input.hardwareProfile || {}
  const hardwareProfile = {
    cpu: hardwareInput.cpu || "AMD Ryzen 5 5600XT",
    ramGb: Object.prototype.hasOwnProperty.call(hardwareInput, "ramGb") ? hardwareInput.ramGb : 32,
    gpu: hardwareInput.gpu || "RTX 4070",
    vramGb: Object.prototype.hasOwnProperty.call(hardwareInput, "vramGb") ? hardwareInput.vramGb : 12,
    inferenceMode: hardwareInput.inferenceMode || (input.backend === "ollama-cpu" ? "cpu" : "cuda"),
  }
  const inferenceBackend = input.inferenceBackend
    || (hardwareProfile.inferenceMode === "cpu" ? "ollama-cpu" : "ollama-cuda")
  return {
    provider: input.provider || "ollama",
    baseURL: normalizeBaseUrl(input.baseURL || "http://127.0.0.1:11434/v1"),
    model: input.model || "qwen2.5-coder:7b",
    fallbackModel: input.fallbackModel || null,
    apiKey: input.apiKey,
    apiKeyEnv: input.apiKeyEnv || "LLM_API_KEY",
    backend: input.backend || "ollama",
    inferenceBackend,
    quantization: input.quantization || "Q4",
    contextLength: Number.isFinite(input.contextLength) ? input.contextLength : 8192,
    temperature: Number.isFinite(input.temperature) ? input.temperature : 0,
    seed: Number.isFinite(input.seed) ? input.seed : 7,
    target: input.target || "web",
    hostRole: input.hostRole || "controller-and-inference",
    hostId: input.hostId || "rtx-4070-local",
    hardwareProfile,
    manifestPath: input.manifestPath || "docs/research/datasets/ui-ir-v1/manifest.json",
    cases: Array.isArray(input.cases) ? input.cases.map(String) : undefined,
    groups: groups.length ? groups : [...GROUPS],
    captureScreenshots: input.captureScreenshots === true,
    runtimeWorkflowOptions: clone(input.runtimeWorkflowOptions || {}),
    outputDirectory: input.outputDirectory || DEFAULT_OUTPUT_DIRECTORY,
  }
}

export function createUnavailableGroupResult({ group, reason } = {}) {
  const normalizedGroup = String(group || "").toUpperCase()
  return {
    version: RTX4070_RUNNER_VERSION,
    kind: "ui-ir-llm-harness-unavailable-experiment",
    status: "unavailable",
    reason: String(reason || "experiment group is unavailable"),
    protocol: {
      version: "0.2",
      group: normalizedGroup,
      benchmark: "ui-ir-web-research-v1",
      caseCount: 0,
    },
    runs: [],
    productSummaries: [],
    summary: {
      version: "0.2",
      kind: "ui-ir-llm-harness-summary",
      runCount: 0,
      statuses: { accepted: 0, "needs-clarification": 0, rejected: 0, inconclusive: 0 },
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
    inferenceBackend: config.inferenceBackend || config.provider,
    hardwareProfile: clone(config.hardwareProfile),
  }
}

function providerOptions(config) {
  const apiKey = config.apiKey || process.env[config.apiKeyEnv]
  return {
    apiKey,
    baseURL: config.baseURL,
    model: config.model,
    provider: config.provider,
    backend: config.backend,
    quantization: config.quantization,
    contextLength: config.contextLength,
    temperature: config.temperature,
    seed: config.seed,
  }
}

export function createRtx4070ExperimentMetadata(config = {}) {
  const inferenceBackend = config.inferenceBackend || config.backend || null
  return {
    model: {
      name: config.model == null ? null : String(config.model),
      quantization: config.quantization == null ? null : String(config.quantization),
      backend: inferenceBackend == null ? null : String(inferenceBackend),
      contextLength: Number.isFinite(config.contextLength) ? config.contextLength : null,
      temperature: Number.isFinite(config.temperature) ? config.temperature : null,
      seed: config.seed == null ? null : config.seed,
    },
    provider: {
      name: config.provider == null ? null : String(config.provider),
      baseURL: config.baseURL == null ? null : String(config.baseURL),
    },
    inferenceBackend: inferenceBackend == null ? null : String(inferenceBackend),
  }
}

function providerHeaders(config) {
  const apiKey = config.apiKey || process.env[config.apiKeyEnv]
  return {
    "content-type": "application/json",
    ...(apiKey ? { authorization: "Bearer " + String(apiKey) } : {}),
  }
}

async function checkProvider(config) {
  const url = normalizeBaseUrl(config.baseURL) + "/models"
  try {
    const response = await fetch(url, { headers: providerHeaders(config) })
    let payload = null
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
    if (!response.ok) {
      return { status: "unavailable", endpoint: config.baseURL, reason: "provider returned HTTP " + response.status }
    }
    const models = Array.isArray(payload?.data) ? payload.data : []
    const modelIds = models.map((entry) => String(entry?.id || entry?.name || "")).filter(Boolean)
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
    return {
      status: "unavailable",
      endpoint: config.baseURL,
      reason: error?.message || "provider endpoint could not be reached",
    }
  }
}

async function checkChromium() {
  let browser
  try {
    browser = await chromium.launch({ headless: true })
    const version = typeof browser.version === "function" ? browser.version() : null
    return { status: "pass", browser: "chromium", version }
  } catch (error) {
    return { status: "unavailable", browser: "chromium", reason: error?.message || "Chromium is unavailable" }
  } finally {
    await browser?.close().catch(() => {})
  }
}

function groupRuntimeOptions(config, outputDirectory, group) {
  const configured = clone(config.runtimeWorkflowOptions || {})
  if (config.captureScreenshots) {
    configured.screenshotDir = path.join(outputDirectory, "screenshots", group.toLowerCase())
  }
  return configured
}

async function runGroup({ group, entries, config, outputDirectory, environment, preflight }) {
  const outputPath = path.join(outputDirectory, "experiment-" + group.toLowerCase() + ".json")
  if (preflight.provider.status !== "pass" || preflight.chromium.status !== "pass") {
    const unavailable = createUnavailableGroupResult({
      group,
      reason: preflight.provider.status !== "pass"
        ? "provider unavailable: " + preflight.provider.reason
        : "Chromium unavailable: " + preflight.chromium.reason,
    })
    await writeJson(outputPath, unavailable)
    return { group, status: unavailable.status, outputPath: relativeArtifactPath(outputPath), reason: unavailable.reason }
  }

  const options = providerOptions(config)
  const experimentMetadata = createRtx4070ExperimentMetadata(config)
  try {
    let experiment
    if (group === "A") {
      const generateCode = createOpenAiCompatibleTextGenerator({
        ...options,
        systemPrompt: [
          "You are a front-end code generator.",
          "Generate a complete standalone HTML artifact for the requested UI.",
          "Return only HTML, CSS, and JavaScript without markdown fences.",
          "Do not embed a UI-IR manifest or claim runtime verification.",
        ].join(" "),
      })
      experiment = await runDirectCodeBaselineExperiment({
        entries,
        target: config.target,
        model: experimentMetadata.model,
        provider: experimentMetadata.provider,
        environment,
        seed: config.seed,
        temperature: config.temperature,
        contextLength: config.contextLength,
        runtimeWorkflowOptions: groupRuntimeOptions(config, outputDirectory, group),
      codeForCase: async (entry, context) => {
          const result = await generateCode({ input: context.input, attempt: 0, model: options })
          return result
        },
      })
    } else {
      const generateProposal = createOpenAiCompatibleProposalGenerator(options)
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
        model: experimentMetadata.model,
        provider: experimentMetadata.provider,
        environment,
        seed: config.seed,
        temperature: config.temperature,
        contextLength: config.contextLength,
        runtimeWorkflowOptions: groupRuntimeOptions(config, outputDirectory, group),
        proposalForCase: async (entry, input) => generateProposal({ input, attempt: 0, model: options }),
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
    }
  } catch (error) {
    const unavailable = createUnavailableGroupResult({
      group,
      reason: error?.message || "experiment group failed before producing a result",
    })
    await writeJson(outputPath, unavailable)
    return { group, status: unavailable.status, outputPath: relativeArtifactPath(outputPath), reason: unavailable.reason }
  }
}

async function runCli(argv) {
  const args = parseArgs(argv)
  const configPath = path.resolve(String(args.config || process.env.LLM_UIIR_RTX4070_CONFIG || DEFAULT_CONFIG_PATH))
  const rawConfig = await readJson(configPath)
  const config = normalizeRtx4070Config(rawConfig)
  if (args.output) config.outputDirectory = String(args.output)
  const outputDirectory = path.resolve(REPO_ROOT, config.outputDirectory)
  const environment = buildEnvironment(config)
  const entriesResult = await loadWebHarnessEntries({
    manifestPath: path.resolve(REPO_ROOT, config.manifestPath),
    includeCases: config.cases,
  })
  const entries = entriesResult.entries
  const preflight = {
    provider: await checkProvider(config),
    chromium: await checkChromium(),
  }
  await mkdir(path.join(outputDirectory, "logs"), { recursive: true })
  await writeJson(path.join(outputDirectory, "experiment-manifest.json"), {
    version: RTX4070_RUNNER_VERSION,
    kind: "ui-ir-llm-harness-host-manifest",
    experimentId: "llm-uiir-harness-v0.2-" + config.hostId,
    target: config.target,
    groups: config.groups,
    caseIds: entries.map((entry) => entry.caseId),
    model: {
      name: config.model,
      fallbackName: config.fallbackModel,
      backend: config.inferenceBackend,
      quantization: config.quantization,
      contextLength: config.contextLength,
      temperature: config.temperature,
      seed: config.seed,
    },
    provider: {
      name: config.provider,
      baseURL: config.baseURL,
    },
    inferenceBackend: config.inferenceBackend,
    environment,
    fixedVariables: {
      sameInput: true,
      sameModel: true,
      sameTarget: true,
      sameBenchmark: true,
      sameProjector: true,
      sameRuntimeWorkflow: true,
      promptPolicy: PROMPT_POLICY,
    },
  })
  await writeJson(path.join(outputDirectory, "logs", "preflight.json"), preflight)

  const groupResults = []
  for (const group of config.groups) {
    process.stdout.write("Running UI-IR Harness group " + group + "...\n")
    groupResults.push(await runGroup({
      group,
      entries,
      config,
      outputDirectory,
      environment,
      preflight,
    }))
  }
  const unavailableCount = groupResults.filter((result) => result.status === "unavailable").length
  const runSummary = {
    version: RTX4070_RUNNER_VERSION,
    kind: "ui-ir-llm-harness-host-run-summary",
    status: unavailableCount ? "completed-with-unavailable" : "completed",
    outputDirectory: relativeArtifactPath(outputDirectory),
    configFile: relativeArtifactPath(configPath),
    benchmark: "ui-ir-web-research-v1",
    caseCount: entries.length,
    preflight,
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
    caseCount: entries.length,
    groups: groupResults.map((result) => ({ group: result.group, status: result.status })),
  }) + "\n")
  if (unavailableCount) process.exitCode = 2
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).catch((error) => {
    process.stderr.write("rtx4070 harness runner error: " + (error?.message || String(error)) + "\n")
    process.exitCode = 1
  })
}
