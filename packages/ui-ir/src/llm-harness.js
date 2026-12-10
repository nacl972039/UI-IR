import { projectUiIrWithEvidence } from "./evidence.js"
import { roundTripUiIrV1 } from "./roundtrip-v1.js"
import { verifyUiIrProjectionV1 } from "./validation-v1.js"
import { adaptUiIrWebWorkflowObservation, runUiIrWebWorkflow } from "./workflow-web.js"
import {
  HARNESS_STATUSES,
  LOSS_STAGES,
  addPipelineLosses,
  aggregateLossMetrics,
  analyzeProposal,
  buildMetrics,
  clone,
  collectProposalLosses,
  isRecord,
  normalizeExpectedChannels,
  proposalStatus,
} from "./llm-harness-validation.js"
import { canonicalJson, fnv1a32 } from "./protocol.js"

export const LLM_UI_IR_HARNESS_VERSION = "0.2"
export { HARNESS_STATUSES, LOSS_STAGES }

export const UI_IR_PROPOSAL_CONTRACT = [
  "Return one complete JSON object accepted by the current UI-IR importer.",
  "Use exactly one top-level `screen` entry; the screen itself is the Screen entry.",
  "screen.id must be exactly `root`.",
  "Put child nodes in `screen.children` or `screen.slots`; do not use `screen.root`.",
  "Do not use `screen.nodes`.",
  "Do not use a top-level `root` or `nodes` entry.",
  "Do not use a top-level `structure` or `component` entry as the proposal root.",
  "Keep `tokens` as a top-level object; put top-level `assets`, `states`, `events`, `transitions`, and `bindings` as arrays; reusable slots are arrays on nodes; accessibility belongs on relevant nodes.",
  "If `states`, `events`, `transitions`, or `bindings` are nested under `screen`, they will be promoted to the document and recorded.",
  "Nested object bindings on child nodes are not declared channels.",
  "Put reusable slots on nodes as `node.slots` named arrays of child nodes with ids; a child with type `slot` is not a slots channel.",
  "Put visible copy in `text` or `props.content`.",
  "Put accessibility in `node.accessibility` as an object; `aria-label` in props is not an accessibility channel.",
  "Do not wrap the document in a `response` field or any explanation object; return the complete UI-IR JSON with a top-level `screen`.",
  "Put text in node text or props.content and preserve unknown semantics under extensions when needed.",
  "All node ids are required; every node, including slot children, needs a stable non-empty id, and all behavior references must resolve to declared nodes, states, and events.",
  "Do not return platform-specific code, markdown fences, explanations, patches, or diffs.",
].join(" ")

const DEFAULT_SYSTEM_PROMPT = [
  "You are a UI-IR proposal generator.",
  UI_IR_PROPOSAL_CONTRACT,
  "Preserve explicit structure, content, assets, state, events, transitions, bindings, slots, and accessibility semantics.",
  "If the input is ambiguous, do not invent requirements; return the best proposal and let the harness request clarification.",
].join(" ")

function unwrapRepairResult(value) {
  if (isRecord(value) && Object.prototype.hasOwnProperty.call(value, "proposal")) {
    return {
      proposal: value.proposal,
      clarificationRecords: Array.isArray(value.clarificationRecords) ? value.clarificationRecords : [],
      usage: value.usage,
    }
  }
  return { proposal: value, clarificationRecords: [], usage: null }
}

function normalizeBaseUrl(baseURL) {
  const value = String(baseURL || "").replace(/\/+$/, "")
  return value.endsWith("/v1") ? value : value + "/v1"
}

function proposalPrompt(input) {
  if (typeof input?.prompt === "string") return input.prompt
  return JSON.stringify(input || {})
}

export function buildUiIrRepairPrompt({
  input = {},
  proposal,
  validation,
} = {}) {
  return [
    "Repair the UI-IR proposal while preserving all unrelated valid semantics.",
    "Return one complete replacement JSON object, not a patch or a partial update.",
    UI_IR_PROPOSAL_CONTRACT,
    "Move any valid content from unsupported wrappers into the canonical screen entry and screen.children/screen.slots.",
    "Repair every listed structural and semantic issue; do not merely describe the problem.",
    "Expected channels: " + normalizeExpectedChannels(input).join(", "),
    "Input:",
    JSON.stringify(input),
    "Original proposal:",
    JSON.stringify(proposal),
    "Validation:",
    JSON.stringify(validation),
  ].join("\n")
}

function usageFromResponse(usage) {
  if (!isRecord(usage)) return null
  const promptTokens = Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens : null
  const completionTokens = Number.isFinite(usage.completion_tokens) ? usage.completion_tokens : null
  const totalTokens = Number.isFinite(usage.total_tokens)
    ? usage.total_tokens
    : promptTokens != null && completionTokens != null
      ? promptTokens + completionTokens
      : null
  return { promptTokens, completionTokens, totalTokens }
}

function mergeUsage(total, next) {
  const left = usageFromResponse(total) || { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
  const right = usageFromResponse(next) || { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
  if (total == null && next == null) return null
  return {
    promptTokens: left.promptTokens == null || right.promptTokens == null ? null : left.promptTokens + right.promptTokens,
    completionTokens: left.completionTokens == null || right.completionTokens == null ? null : left.completionTokens + right.completionTokens,
    totalTokens: left.totalTokens == null || right.totalTokens == null ? null : left.totalTokens + right.totalTokens,
  }
}

function digest(value) {
  return value == null ? null : fnv1a32(canonicalJson(value))
}

function safeModelMetadata(model) {
  if (!isRecord(model)) return {}
  return {
    name: model.name == null ? null : String(model.name),
    quantization: model.quantization == null ? null : String(model.quantization),
    backend: model.backend == null ? null : String(model.backend),
    contextLength: Number.isFinite(model.contextLength) ? model.contextLength : null,
    temperature: Number.isFinite(model.temperature) ? model.temperature : null,
    seed: model.seed == null ? null : model.seed,
  }
}

function safeProviderMetadata(provider) {
  if (!isRecord(provider)) return {}
  return {
    name: provider.name == null ? null : String(provider.name),
    baseURL: provider.baseURL == null ? null : String(provider.baseURL),
  }
}

function safeEnvironmentMetadata(environment) {
  if (!isRecord(environment)) return {}
  const safe = {}
  for (const key of [
    "hostRole",
    "hostId",
    "os",
    "arch",
    "nodeVersion",
    "inferenceEndpoint",
    "inferenceBackend",
  ]) {
    if (environment[key] != null) safe[key] = String(environment[key])
  }
  if (isRecord(environment.hardwareProfile)) {
    const hardware = {}
    for (const key of ["cpu", "ramGb", "gpu", "vramGb"]) {
      if (environment.hardwareProfile[key] != null) hardware[key] = environment.hardwareProfile[key]
    }
    if (Object.keys(hardware).length) safe.hardwareProfile = hardware
  }
  return safe
}

export function createLlmUiIrExperimentManifest({
  experimentId,
  caseId,
  group,
  model,
  provider,
  prompt,
  input,
  target,
  projectorVersion,
  validatorVersion,
  runtimeWorkflowVersion,
  environment,
  seed,
  temperature,
  contextLength,
  proposal,
  finalProposal,
} = {}) {
  return {
    version: LLM_UI_IR_HARNESS_VERSION,
    kind: "ui-ir-llm-harness-experiment-manifest",
    experimentId: experimentId == null ? null : String(experimentId),
    caseId: caseId == null ? null : String(caseId),
    group: group == null ? null : String(group),
    model: safeModelMetadata(model),
    provider: safeProviderMetadata(provider),
    promptDigest: digest(prompt),
    inputDigest: digest(input),
    proposalDigest: digest(proposal),
    finalProposalDigest: digest(finalProposal),
    target: target == null ? null : String(target),
    projectorVersion: projectorVersion == null ? null : String(projectorVersion),
    validatorVersion: validatorVersion == null ? null : String(validatorVersion),
    runtimeWorkflowVersion: runtimeWorkflowVersion == null ? null : String(runtimeWorkflowVersion),
    environment: safeEnvironmentMetadata(environment),
    seed: seed == null ? null : seed,
    temperature: Number.isFinite(temperature) ? temperature : null,
    contextLength: Number.isFinite(contextLength) ? contextLength : null,
  }
}

function proposalCandidateRank(candidate) {
  const validation = candidate.validation
  const status = proposalStatus(validation)
  const statusRank = status === "accepted" ? 4 : status === "needs-clarification" ? 3 : validation.structural.valid ? 2 : 1
  return [
    statusRank,
    validation.normalized ? 1 : 0,
    -validation.semantic.missingChannels.length,
    -validation.semantic.conflicts.length,
    -validation.structural.issues.length,
  ]
}

function compareProposalCandidates(left, right) {
  const leftRank = proposalCandidateRank(left)
  const rightRank = proposalCandidateRank(right)
  for (let index = 0; index < leftRank.length; index += 1) {
    if (leftRank[index] !== rightRank[index]) return leftRank[index] > rightRank[index] ? -1 : 1
  }
  return left.attempt - right.attempt
}

export function toLlmUiIrProductSummary(run = {}) {
  const validation = run.finalProposal || run.proposal || {}
  const semantic = validation.semantic || {}
  const clarificationRecords = Array.isArray(run.clarificationRecords) ? run.clarificationRecords : []
  return {
    status: run.status || "inconclusive",
    missingChannels: Array.isArray(semantic.missingChannels) ? clone(semantic.missingChannels) : [],
    clarificationRequired: run.status === "needs-clarification" || clarificationRecords.some((record) => record?.status === "open"),
    repairAttemptCount: Array.isArray(run.repairAttempts) ? run.repairAttempts.length : 0,
    projectionLosses: clone(Array.isArray(run.lossReport?.projection) ? run.lossReport.projection : []),
    runtimeEvidenceStatus: run.pipeline?.runtime?.status || "unavailable",
  }
}

async function runProjectionPipeline(document, target, options) {
  const platform = String(target || "")
  const runtimeMode = platform === "web" && (options.workflow || options.runtimeObservation)
    ? "workflow"
    : options.runtime
  const projection = projectUiIrWithEvidence(document, platform, {
    ...(options.projectorOptions || {}),
    capabilityContract: options.capabilityContract,
    traceable: options.traceable,
    runtime: runtimeMode,
  })
  let workflowObservation = null
  let runtimeObservation = options.runtimeObservation
  if (runtimeObservation == null && platform === "web" && options.workflow) {
    const workflowRunner = typeof options.workflowRunner === "function" ? options.workflowRunner : runUiIrWebWorkflow
    workflowObservation = await workflowRunner(
      projection.artifact,
      clone(options.workflow),
      options.runtimeWorkflowOptions || {},
    )
    runtimeObservation = adaptUiIrWebWorkflowObservation(workflowObservation)
  }
  if (workflowObservation == null && options.runtimeObservation != null) {
    workflowObservation = clone(options.runtimeObservation)
  }
  const verification = await verifyUiIrProjectionV1({
    document,
    target: platform,
    projection: {
      artifact: projection.artifact,
      capabilityContract: projection.capabilityContract,
      evidenceMap: projection.evidenceMap,
    },
    observation: runtimeObservation,
  }, {
    requiredRuntimeChannels: options.requiredRuntimeChannels || [],
  })
  let roundTrip = null
  let roundTripError = null
  if (options.runRoundTrip !== false) {
    try {
      roundTrip = await roundTripUiIrV1(document, platform, {
        capabilityContract: projection.capabilityContract,
        traceable: options.traceable,
        projectedCode: projection.artifact,
        observation: runtimeObservation,
        requiredRuntimeChannels: options.requiredRuntimeChannels || [],
      })
    } catch (error) {
      roundTripError = error.message
    }
  }
  return {
    target: platform,
    projection,
    verification,
    roundTrip,
    roundTripError,
    workflow: workflowObservation,
    runtime: clone(verification.runtimeVerdict),
  }
}

export function createOpenAiCompatibleProposalGenerator({
  apiKey,
  baseURL = "https://api.openai.com/v1",
  model,
  systemPrompt = DEFAULT_SYSTEM_PROMPT,
  responseFormat = { type: "json_object" },
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("fetch implementation is required")
  if (!model) throw new Error("model is required")
  return async function generate({ input = {}, model: modelOptions = {}, attempt = 0 } = {}) {
    const requestBody = {
      model: modelOptions.name || model,
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: [
            proposalPrompt(input),
            "Harness attempt: " + String(attempt),
            "Expected channels: " + normalizeExpectedChannels(input).join(", "),
          ].join("\n\n"),
        },
      ],
      temperature: Number.isFinite(modelOptions.temperature) ? modelOptions.temperature : 0,
    }
    if (Number.isFinite(modelOptions.seed)) requestBody.seed = modelOptions.seed
    if (responseFormat) requestBody.response_format = responseFormat
    const response = await fetchImpl(normalizeBaseUrl(baseURL) + "/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: "Bearer " + String(apiKey) } : {}),
      },
      body: JSON.stringify(requestBody),
    })
    let payload = null
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
    if (!response.ok) {
      const status = response.status == null ? "unknown" : String(response.status)
      const message = isRecord(payload) && typeof payload.error?.message === "string" ? payload.error.message : "provider request failed"
      throw new Error("LLM provider request failed (" + status + "): " + message)
    }
    const content = payload?.choices?.[0]?.message?.content
    if (typeof content !== "string" || !content.trim()) throw new Error("LLM provider returned an empty proposal")
    return {
      proposal: content,
      usage: usageFromResponse(payload.usage),
    }
  }
}

export function createOpenAiCompatibleTextGenerator(options = {}) {
  return createOpenAiCompatibleProposalGenerator({
    ...options,
    responseFormat: null,
    systemPrompt: options.systemPrompt || [
      "You are a front-end code generator.",
      "Return only the requested target artifact without markdown fences.",
      "Do not claim runtime verification or semantic equivalence.",
    ].join(" "),
  })
}

export async function runLlmUiIrHarness({
  input = {},
  proposal,
  generate,
  repair,
  model = {},
  target,
  projectorOptions = {},
  capabilityContract,
  runtime,
  runtimeObservation,
  workflow,
  workflowRunner,
  runtimeWorkflowOptions,
  requiredRuntimeChannels = [],
  traceable = true,
  runRoundTrip = true,
  maxRepairAttempts = 0,
  usage,
} = {}) {
  const startedAt = Date.now()
  const request = clone(input || {})
  const repairAttempts = []
  const clarificationRecords = []
  const candidates = []
  let currentInput = request
  let rawProposal = proposal
  let currentUsage = usage || null

  if (rawProposal === undefined) {
    if (typeof generate !== "function") throw new Error("proposal or generate function is required")
    const generated = await generate({ input: clone(currentInput), model: clone(model), attempt: 0 })
    const unwrapped = unwrapRepairResult(generated)
    rawProposal = unwrapped.proposal
    currentUsage = mergeUsage(currentUsage, unwrapped.usage)
    if (unwrapped.clarificationRecords.length) clarificationRecords.push(...clone(unwrapped.clarificationRecords))
  }

  let validation = analyzeProposal(rawProposal, currentInput)
  const initialValidation = clone(validation)
  candidates.push({ attempt: 0, raw: clone(rawProposal), validation: clone(validation), kind: "initial" })
  clarificationRecords.push(...validation.semantic.clarificationRecords)
  let status = proposalStatus(validation)

  for (let attempt = 1; attempt <= Math.max(0, Math.floor(maxRepairAttempts)); attempt += 1) {
    if (status === "accepted" || status === "needs-clarification" || typeof repair !== "function") break
    const repaired = await repair({
      attempt,
      input: clone(currentInput),
      proposal: clone(rawProposal),
      validation: clone(validation),
      model: clone(model),
    })
    const unwrapped = unwrapRepairResult(repaired)
    if (unwrapped.clarificationRecords.length) clarificationRecords.push(...clone(unwrapped.clarificationRecords))
    if (unwrapped.proposal == null) break
    const candidateProposal = unwrapped.proposal
    currentUsage = mergeUsage(currentUsage, unwrapped.usage)
    const candidateValidation = analyzeProposal(candidateProposal, currentInput)
    const repairedStatus = proposalStatus(candidateValidation)
    const candidate = {
      attempt,
      raw: clone(candidateProposal),
      validation: clone(candidateValidation),
      kind: "repair",
    }
    candidates.push(candidate)
    repairAttempts.push({
      attempt,
      raw: clone(candidateProposal),
      validation: clone(candidateValidation),
      success: repairedStatus === "accepted",
      selected: false,
    })
    clarificationRecords.push(...candidateValidation.semantic.clarificationRecords)
    rawProposal = candidateProposal
    validation = candidateValidation
    status = repairedStatus
    if (status === "accepted" || status === "needs-clarification") break
  }

  const bestCandidate = [...candidates].sort(compareProposalCandidates)[0]
  rawProposal = bestCandidate.raw
  validation = bestCandidate.validation
  status = proposalStatus(validation)
  for (const attempt of repairAttempts) {
    attempt.selected = attempt.attempt === bestCandidate.attempt
  }

  let pipeline = null
  if ((status === "accepted" || status === "inconclusive") && target) {
    try {
      pipeline = await runProjectionPipeline(validation.normalized, target, {
        projectorOptions,
        capabilityContract,
        runtime,
        runtimeObservation,
        workflow,
        workflowRunner,
        runtimeWorkflowOptions,
        requiredRuntimeChannels,
        traceable,
        runRoundTrip,
      })
      if (pipeline.verification.verdict === "inconclusive" || pipeline.runtime.status === "unavailable") {
        status = "inconclusive"
      }
    } catch (error) {
      pipeline = {
        target: String(target),
        projection: null,
        verification: null,
        roundTrip: null,
        roundTripError: error.message,
        runtime: { status: "unavailable", reason: "projection pipeline failed: " + error.message },
      }
      status = "inconclusive"
    }
  }

  const initialLossReport = collectProposalLosses(initialValidation)
  const finalLossReport = collectProposalLosses(validation)
  const lossReport = {
    ...finalLossReport,
    initial: initialLossReport,
    repairs: repairAttempts.map((attempt) => collectProposalLosses(attempt.validation)),
    final: finalLossReport,
  }
  addPipelineLosses(lossReport, pipeline)
  if (clarificationRecords.length) {
    for (const record of clarificationRecords) {
      if (!lossReport.generation.some((item) => item.path === record.path && item.field === "clarification")) {
        lossReport.generation.push({
          stage: "generation",
          path: record.path,
          field: "clarification",
          reason: record.reason,
          severity: "warn",
        })
      }
    }
  }

  const metrics = buildMetrics({
    validation,
    status,
    repairAttempts,
    clarificationRecords,
    pipeline,
    startedAt,
    usage: currentUsage,
  })

  return {
    version: LLM_UI_IR_HARNESS_VERSION,
    kind: "ui-ir-llm-harness-run",
    status,
    input: clone(currentInput),
    model: safeModelMetadata(model),
    proposal: initialValidation,
    finalProposal: validation,
    clarificationRecords: clone(clarificationRecords),
    repairAttempts: clone(repairAttempts),
    acceptedUiIr: status === "accepted" || status === "inconclusive" ? clone(validation.normalized) : null,
    pipeline,
    lossReport,
    metrics,
  }
}

export function aggregateLlmUiIrHarnessRuns(runs = []) {
  const entries = Array.isArray(runs) ? runs : []
  const statuses = Object.fromEntries(HARNESS_STATUSES.map((status) => [status, entries.filter((run) => run?.status === status).length]))
  return {
    version: LLM_UI_IR_HARNESS_VERSION,
    kind: "ui-ir-llm-harness-summary",
    runCount: entries.length,
    statuses,
    ...aggregateLossMetrics(entries),
  }
}
