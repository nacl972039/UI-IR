import test from "node:test"
import assert from "node:assert/strict"
import {
  RTX4070_RUNNER_VERSION,
  createRtx4070ExperimentMetadata,
  createUnavailableGroupResult,
  normalizeRtx4070Config,
} from "../../../scripts/research/run-llm-uiir-harness-rtx4070.mjs"

test("normalizeRtx4070Config provides a local Ollama default without credentials", () => {
  const config = normalizeRtx4070Config({})

  assert.equal(RTX4070_RUNNER_VERSION, "0.1")
  assert.equal(config.baseURL, "http://127.0.0.1:11434/v1")
  assert.equal(config.provider, "ollama")
  assert.equal(config.model, "qwen2.5-coder:7b")
  assert.equal(config.fallbackModel, null)
  assert.equal(config.apiKey, undefined)
  assert.deepEqual(config.groups, ["A", "C", "D"])
  assert.equal(config.hardwareProfile.gpu, "RTX 4070")
  assert.equal(config.hardwareProfile.vramGb, 12)
  assert.equal(config.hardwareProfile.inferenceMode, "cuda")
  assert.match(
    String(config.outputDirectory).replaceAll("\\", "/"),
    /outputs\/research-llm-harness-v0.2\/rtx4070-slots-content-a11y$/,
  )
})

test("normalizeRtx4070Config preserves an explicit CPU fallback hardware profile", () => {
  const config = normalizeRtx4070Config({
    backend: "ollama-cpu",
    hostId: "cpu-local",
    hardwareProfile: {
      cpu: "CPU fallback",
      ramGb: null,
      gpu: "unavailable",
      vramGb: null,
      inferenceMode: "cpu",
    },
  })

  assert.equal(config.backend, "ollama-cpu")
  assert.equal(config.hardwareProfile.ramGb, null)
  assert.equal(config.hardwareProfile.gpu, "unavailable")
  assert.equal(config.hardwareProfile.vramGb, null)
  assert.equal(config.hardwareProfile.inferenceMode, "cpu")
})

test("createUnavailableGroupResult preserves unavailable state without claiming a pass", () => {
  const result = createUnavailableGroupResult({
    group: "C",
    reason: "provider endpoint is unavailable",
  })

  assert.equal(result.status, "unavailable")
  assert.equal(result.protocol.group, "C")
  assert.equal(result.summary.runCount, 0)
  assert.equal(result.productSummaries.length, 0)
  assert.match(result.reason, /endpoint is unavailable/)
  assert.notEqual(result.status, "accepted")
})

test("createRtx4070ExperimentMetadata separates safe provenance from provider request options", () => {
  const metadata = createRtx4070ExperimentMetadata({
    model: "qwen2.5-coder:7b",
    provider: "ollama",
    backend: "ollama-cuda",
    quantization: "Q4_K_M",
    contextLength: 8192,
    temperature: 0,
    seed: 7,
    baseURL: "http://127.0.0.1:11434/v1",
  })

  assert.equal(metadata.model.name, "qwen2.5-coder:7b")
  assert.equal(metadata.provider.name, "ollama")
  assert.equal(metadata.model.backend, "ollama-cuda")
  assert.equal(metadata.provider.baseURL, "http://127.0.0.1:11434/v1")
  assert.equal(metadata.provider.apiKey, undefined)
  assert.equal(metadata.provider.backend, undefined)
})
