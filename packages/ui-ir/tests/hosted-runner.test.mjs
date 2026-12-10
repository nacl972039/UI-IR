import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import {
  HOSTED_PROMPT_POLICY,
  HOSTED_RUNNER_VERSION,
  checkHostedRuntime,
  createHostedExperimentMetadata,
  createHostedProviderHeaders,
  redactSensitiveText,
  runHostedPreflight,
  trackHostedProviderUsage,
  validateHostedBenchmarkCaseCount,
  validateHostedSmokeGate,
  normalizeHostedConfig,
  resolveHostedConfig,
  resolveHostedOutputDirectory,
  sanitizeModelSlug,
} from "../../../scripts/research/run-llm-uiir-harness-hosted.mjs"
import { runLlmUiIrHarness } from "../../../packages/ui-ir/src/llm-harness.js"

function response(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body
    },
  }
}

function validEnv() {
  return {
    LLM_BASE_URL: "https://api.example.test/v1",
    LLM_MODEL: "closed/model:latest",
    LLM_API_KEY: "secret-test-key",
  }
}

test("normalizeHostedConfig preserves the hosted provider contract", () => {
  const config = normalizeHostedConfig({
    provider: "openai-compatible-hosted",
    baseURLEnv: "LLM_BASE_URL",
    modelEnv: "LLM_MODEL",
    apiKeyEnv: "LLM_API_KEY",
  })

  assert.equal(HOSTED_RUNNER_VERSION, "0.3")
  assert.equal(HOSTED_PROMPT_POLICY, "fixed-ui-ir-harness-v0.2-slots-content-a11y")
  assert.equal(config.provider, "openai-compatible-hosted")
  assert.equal(config.baseURLEnv, "LLM_BASE_URL")
  assert.equal(config.modelEnv, "LLM_MODEL")
  assert.equal(config.apiKeyEnv, "LLM_API_KEY")
  assert.deepEqual(config.groups, ["A", "C", "D"])
  assert.equal(config.remoteInference, true)
})

test("hosted runtime preflight requires Node.js 20 and npm", () => {
  assert.equal(checkHostedRuntime({ nodeVersion: "v20.10.0", npmVersion: "10.2.0" }).status, "pass")
  assert.equal(checkHostedRuntime({ nodeVersion: "v18.20.0", npmVersion: "10.2.0" }).status, "unavailable")
  assert.equal(checkHostedRuntime({ nodeVersion: "v20.10.0", npmVersion: "" }).status, "unavailable")
})

test("resolveHostedConfig reads base URL, model, and API key from environment variables", () => {
  const resolved = resolveHostedConfig({}, validEnv())

  assert.equal(resolved.baseURL, "https://api.example.test/v1")
  assert.equal(resolved.model, "closed/model:latest")
  assert.equal(resolved.apiKey, "secret-test-key")
  assert.deepEqual(resolved.missingEnvironment, [])
})

test("resolveHostedConfig reports every missing required environment variable", () => {
  const resolved = resolveHostedConfig({}, {})

  assert.deepEqual(resolved.missingEnvironment, [
    "LLM_BASE_URL",
    "LLM_MODEL",
    "LLM_API_KEY",
  ])
  assert.equal(resolved.baseURL, null)
  assert.equal(resolved.model, null)
  assert.equal(resolved.apiKey, null)
})

test("provider headers carry the API key only in the authorization header", () => {
  const headers = createHostedProviderHeaders({
    apiKey: "secret-test-key",
  })

  assert.equal(headers.authorization, "Bearer secret-test-key")
  assert.equal(headers["content-type"], "application/json")
  assert.deepEqual(Object.keys(headers).sort(), ["authorization", "content-type"])
})

test("hosted experiment metadata excludes the API key and marks remote inference", () => {
  const metadata = createHostedExperimentMetadata({
    provider: "openai-compatible-hosted",
    baseURL: "https://api.example.test/v1",
    model: "closed/model:latest",
    apiKey: "secret-test-key",
    seed: 7,
    temperature: 0,
    contextLength: 8192,
  })

  const serialized = JSON.stringify(metadata)
  assert.equal(metadata.remoteInference, true)
  assert.equal(metadata.provider.name, "openai-compatible-hosted")
  assert.equal(metadata.model.name, "closed/model:latest")
  assert.equal(metadata.capabilities.responseFormatRequested, "json_object")
  assert.equal(metadata.capabilities.seedRequested, 7)
  assert.equal(metadata.capabilities.seedSupport, "unknown")
  assert.equal(serialized.includes("secret-test-key"), false)
})

test("sanitizeModelSlug prevents path traversal and unsafe separators", () => {
  assert.equal(sanitizeModelSlug("../closed/model:latest"), "closed-model-latest")
  assert.equal(sanitizeModelSlug("  model / v1  "), "model-v1")
  assert.equal(sanitizeModelSlug(""), "model")
  assert.equal(sanitizeModelSlug(".."), "model")
})

test("runHostedPreflight returns unavailable without calling provider when env is missing", async () => {
  let fetchCalls = 0
  const result = await runHostedPreflight({
    config: resolveHostedConfig({}, {}),
    fetchImpl: async () => {
      fetchCalls += 1
      return response({})
    },
    launchChromium: async () => ({ status: "pass", version: "test" }),
  })

  assert.equal(result.status, "unavailable")
  assert.match(result.reason, /missing required environment variables/)
  assert.equal(fetchCalls, 0)
})

test("runHostedPreflight passes when the configured model and Chromium are available", async () => {
  const config = resolveHostedConfig({}, validEnv())
  const result = await runHostedPreflight({
    config,
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://api.example.test/v1/models")
      assert.equal(options.headers.authorization, "Bearer secret-test-key")
      return response({
        data: [{ id: "closed/model:latest" }],
      })
    },
    launchChromium: async () => ({ status: "pass", browser: "chromium", version: "test" }),
  })

  assert.equal(result.status, "pass")
  assert.equal(result.provider.status, "pass")
  assert.equal(result.provider.modelAvailable, true)
  assert.equal(result.chromium.status, "pass")
})

test("runHostedPreflight returns unavailable when the configured model is not listed", async () => {
  const result = await runHostedPreflight({
    config: resolveHostedConfig({}, validEnv()),
    fetchImpl: async () => response({ data: [{ id: "different-model" }] }),
    launchChromium: async () => ({ status: "pass", version: "test" }),
  })

  assert.equal(result.status, "unavailable")
  assert.equal(result.provider.status, "unavailable")
  assert.equal(result.provider.modelAvailable, false)
  assert.equal(result.chromium, null)
})

test("runHostedPreflight preserves provider authentication failures as unavailable", async () => {
  const result = await runHostedPreflight({
    config: resolveHostedConfig({}, validEnv()),
    fetchImpl: async () => response({ error: "unauthorized" }, { status: 401 }),
    launchChromium: async () => ({ status: "pass", version: "test" }),
  })

  assert.equal(result.status, "unavailable")
  assert.equal(result.provider.status, "unavailable")
  assert.match(result.provider.reason, /HTTP 401/)
  assert.equal(result.chromium, null)
})

test("runHostedPreflight preserves provider server failures as unavailable", async () => {
  const result = await runHostedPreflight({
    config: resolveHostedConfig({}, validEnv()),
    fetchImpl: async () => response({ error: "server error" }, { status: 500 }),
    launchChromium: async () => ({ status: "pass", version: "test" }),
  })

  assert.equal(result.status, "unavailable")
  assert.equal(result.provider.status, "unavailable")
  assert.match(result.provider.reason, /HTTP 500/)
  assert.equal(result.chromium, null)
})

test("hosted provider errors redact the API key", async () => {
  const secret = validEnv().LLM_API_KEY
  const result = await runHostedPreflight({
    config: resolveHostedConfig({}, validEnv()),
    fetchImpl: async () => {
      throw new Error("request failed for " + secret)
    },
    launchChromium: async () => ({ status: "pass", version: "test" }),
  })

  assert.equal(result.status, "unavailable")
  assert.equal(result.provider.reason.includes(secret), false)
  assert.match(result.provider.reason, /\[REDACTED\]/)
})

test("hosted error log redaction removes the API key from arbitrary error text", () => {
  const secret = validEnv().LLM_API_KEY
  const redacted = redactSensitiveText("provider error: " + secret, { apiKey: secret })

  assert.equal(redacted.includes(secret), false)
  assert.equal(redacted, "provider error: [REDACTED]")
})

test("runHostedPreflight does not run Chromium after provider failure", async () => {
  let chromiumCalls = 0
  await runHostedPreflight({
    config: resolveHostedConfig({}, validEnv()),
    fetchImpl: async () => response({ data: [] }),
    launchChromium: async () => {
      chromiumCalls += 1
      return { status: "pass", version: "test" }
    },
  })

  assert.equal(chromiumCalls, 0)
})

test("runHostedPreflight preserves Chromium unavailability", async () => {
  const result = await runHostedPreflight({
    config: resolveHostedConfig({}, validEnv()),
    fetchImpl: async () => response({ data: [{ id: "closed/model:latest" }] }),
    launchChromium: async () => ({
      status: "unavailable",
      reason: "Chromium unavailable",
    }),
  })

  assert.equal(result.status, "unavailable")
  assert.equal(result.provider.status, "pass")
  assert.equal(result.chromium.status, "unavailable")
})

test("hosted configuration keeps smoke and formal outputs separate", () => {
  const smoke = normalizeHostedConfig({
    outputDirectory: "outputs/research-llm-harness-v0.3/hosted-openai-compatible/model/smoke",
    cases: ["interactive-form.web.baseline"],
  })
  const formal = normalizeHostedConfig({
    outputDirectory: "outputs/research-llm-harness-v0.3/hosted-openai-compatible/model/formal",
  })

  assert.notEqual(smoke.outputDirectory, formal.outputDirectory)
  assert.deepEqual(smoke.cases, ["interactive-form.web.baseline"])
  assert.equal(formal.cases, undefined)
})

test("formal hosted run requires a completed matching smoke gate", () => {
  const config = resolveHostedConfig({}, validEnv())
  const completedSmoke = {
    status: "completed",
    caseCount: 1,
    preflight: { status: "pass" },
    model: { name: config.model },
    provider: { baseURL: config.baseURL },
    groups: ["A", "C", "D"].map((group) => ({ group, status: "completed" })),
  }

  assert.equal(validateHostedSmokeGate(null, config).status, "unavailable")
  assert.equal(validateHostedSmokeGate({
    ...completedSmoke,
    status: "unavailable",
  }, config).status, "unavailable")
  assert.equal(validateHostedSmokeGate(completedSmoke, config).status, "pass")
})

test("hosted benchmark gate fixes smoke to one case and formal to twelve cases", () => {
  assert.equal(validateHostedBenchmarkCaseCount(1, "smoke").status, "pass")
  assert.equal(validateHostedBenchmarkCaseCount(12, "formal").status, "pass")
  assert.equal(validateHostedBenchmarkCaseCount(12, "smoke").status, "unavailable")
  assert.equal(validateHostedBenchmarkCaseCount(1, "formal").status, "unavailable")
})

test("hosted output resolution never targets RTX 4070 or an external path", () => {
  const config = normalizeHostedConfig({
    model: "provider/model:latest",
    runKind: "formal",
  })
  const safe = resolveHostedOutputDirectory(
    config,
    "outputs/research-llm-harness-v0.2/rtx4070-slots-content-a11y",
  )
  const external = resolveHostedOutputDirectory(config, "D:/outside-hosted-results")

  assert.match(safe, /research-llm-harness-v0\.3[\\/]+hosted-openai-compatible/)
  assert.match(external, /research-llm-harness-v0\.3[\\/]+hosted-openai-compatible/)
  assert.doesNotMatch(safe, /rtx4070/i)
  assert.doesNotMatch(external, /outside-hosted-results/)
})

test("hosted runner does not contain local Ollama or nvidia-smi execution", async () => {
  const runner = await readFile(
    new URL("../../../scripts/research/run-llm-uiir-harness-hosted.mjs", import.meta.url),
    "utf8",
  )
  const wrapper = await readFile(
    new URL("../../../scripts/research/run-llm-uiir-harness-hosted.ps1", import.meta.url),
    "utf8",
  )

  assert.doesNotMatch(runner, /ollama/i)
  assert.doesNotMatch(runner, /nvidia-smi/i)
  assert.doesNotMatch(wrapper, /ollama/i)
  assert.doesNotMatch(wrapper, /nvidia-smi/i)
})

test("hosted capability metadata preserves unknown seed support and absent usage", () => {
  const withoutUsage = createHostedExperimentMetadata({
    provider: "openai-compatible-hosted",
    model: "closed/model",
    seed: 7,
  })
  const withUsage = createHostedExperimentMetadata({
    provider: "openai-compatible-hosted",
    model: "closed/model",
    seed: 7,
  }, {
    usageObserved: true,
  })

  assert.equal(withoutUsage.capabilities.seedRequested, 7)
  assert.equal(withoutUsage.capabilities.seedSupport, "unknown")
  assert.equal(withoutUsage.capabilities.usageObserved, false)
  assert.equal(withUsage.capabilities.usageObserved, true)
})

test("hosted usage capability follows observed provider usage metadata", async () => {
  const state = { observed: false }
  const withoutUsage = trackHostedProviderUsage(async () => ({
    proposal: "{}",
    usage: null,
  }), state)
  const withUsage = trackHostedProviderUsage(async () => ({
    proposal: "{}",
    usage: { promptTokens: 4, completionTokens: null, totalTokens: null },
  }), state)

  await withoutUsage()
  assert.equal(state.observed, false)
  await withUsage()
  assert.equal(state.observed, true)
})

test("missing provider usage keeps harness token cost null", async () => {
  const result = await runLlmUiIrHarness({
    input: {
      prompt: "Return a minimal UI-IR screen.",
      expectedChannels: [],
    },
    generate: async () => ({
      proposal: {
        screen: {
          id: "root",
          type: "screen",
          children: [],
        },
      },
      usage: null,
    }),
  })

  assert.equal(result.metrics.tokenCost, null)
})

test("hosted groups use the fixed benchmark and UI-IR prompt policy", async () => {
  const runner = await readFile(
    new URL("../../../scripts/research/run-llm-uiir-harness-hosted.mjs", import.meta.url),
    "utf8",
  )

  assert.deepEqual(normalizeHostedConfig({}).groups, ["A", "C", "D"])
  assert.equal(HOSTED_PROMPT_POLICY, "fixed-ui-ir-harness-v0.2-slots-content-a11y")
  assert.match(runner, /runDirectCodeBaselineExperiment/)
  assert.match(runner, /runLlmUiIrHarnessExperiment/)
  assert.match(runner, /repairForCase: group === "D"/)
  assert.match(runner, /benchmark: "ui-ir-web-research-v1"/)
})
