import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  aggregateLlmUiIrHarnessRuns,
  buildUiIrRepairPrompt,
  createOpenAiCompatibleProposalGenerator,
  createOpenAiCompatibleTextGenerator,
  createLlmUiIrExperimentManifest,
  runLlmUiIrHarness,
  toLlmUiIrProductSummary,
} from "../../packages/ui-ir/src/llm-harness.js"
import { roundTripUiIrV1 } from "../../packages/ui-ir/src/roundtrip-v1.js"
import { projectUiIrWithEvidence } from "../../packages/ui-ir/src/evidence.js"
import { adaptUiIrWebWorkflowObservation, runUiIrWebWorkflow } from "../../packages/ui-ir/src/workflow-web.js"

export const LLM_UI_IR_HARNESS_RUNNER_VERSION = "0.2"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const DEFAULT_MANIFEST_PATH = path.join(REPO_ROOT, "docs/research/datasets/ui-ir-v1/manifest.json")
const FIXED_VARIABLES = Object.freeze({
  target: "web",
  projector: "existing-ui-ir-projector",
  runtimeWorkflow: "existing-ui-ir-runtime-evidence",
  promptPolicy: "fixed-ui-ir-harness-v0.2-slots-content-a11y",
})

const DIRECT_CODE_VARIABLES = Object.freeze({
  target: "web",
  projector: "none-direct-code",
  runtimeWorkflow: "existing-ui-ir-runtime-evidence",
  promptPolicy: "fixed-ui-ir-harness-v0.2-direct-code-negative-control",
})

function clone(value) {
  if (value == null || typeof value !== "object") return value
  if (typeof structuredClone === "function") return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

const R2_RUNTIME_ID_DIAGNOSTIC_VERSION = "0.1"
const R2_PROJECTOR_COMPAT_VERSION = "0.1"

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function collectUiIrNodes(document) {
  const nodes = []
  const visit = (node) => {
    if (!isRecord(node)) return
    nodes.push(node)
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child)
    for (const values of Object.values(node.slots || {})) {
      for (const child of Array.isArray(values) ? values : []) visit(child)
    }
  }
  visit(document?.screen)
  return nodes
}

function nodeRole(node) {
  return String(node?.component || node?.legacyType || node?.type || node?.kind || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
}

function nodeText(node) {
  return String(node?.text ?? node?.props?.content ?? node?.props?.label ?? node?.content ?? "").trim()
}

function nodeAccessibilityName(node) {
  return String(node?.accessibility?.["aria-label"] ?? node?.accessibility?.label ?? node?.props?.["aria-label"] ?? "").trim()
}

function nodePlaceholder(node) {
  return String(node?.props?.placeholder ?? "").trim()
}

function findNodeById(document, id) {
  return collectUiIrNodes(document).find((node) => String(node.id || "") === String(id || "")) || null
}

function escapeCssAttribute(value) {
  return String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')
}

function semanticSelector(node) {
  const accessibilityName = nodeAccessibilityName(node)
  if (accessibilityName) return '[aria-label="' + escapeCssAttribute(accessibilityName) + '"]'
  const placeholder = nodePlaceholder(node)
  if (placeholder) return '[placeholder="' + escapeCssAttribute(placeholder) + '"]'
  const text = nodeText(node)
  if (text && ["button", "link", "submit"].some((role) => nodeRole(node).includes(role))) {
    return 'button:has-text("' + escapeCssAttribute(text) + '")'
  }
  const legacyType = String(node?.legacyType || node?.component || node?.type || "")
  if (legacyType) return '[data-ui-ir-kind="' + escapeCssAttribute(legacyType) + '"]'
  return '*[data-ui-ir-r2-missing="' + escapeCssAttribute(node?.id || "node") + '"]'
}

function semanticScore(referenceNode, candidate) {
  const referenceRole = nodeRole(referenceNode)
  const candidateRole = nodeRole(candidate)
  const referenceName = nodeAccessibilityName(referenceNode)
  const candidateName = nodeAccessibilityName(candidate)
  const referenceText = nodeText(referenceNode)
  const candidateText = nodeText(candidate)
  const referencePlaceholder = nodePlaceholder(referenceNode)
  const candidatePlaceholder = nodePlaceholder(candidate)
  let score = 0
  if (referenceRole && referenceRole === candidateRole) score += 4
  if (referenceName && referenceName === candidateName) score += 8
  if (referenceText && referenceText === candidateText) score += 6
  if (referencePlaceholder && referencePlaceholder === candidatePlaceholder) score += 5
  return score
}

function resolveSemanticNode(referenceNode, actualNodes) {
  if (!referenceNode) return { status: "missing", node: null, selector: '*[data-ui-ir-r2-missing="reference"]', candidates: [] }
  const ranked = actualNodes
    .filter((node) => node.id !== "root")
    .map((node) => ({ node, score: semanticScore(referenceNode, node) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
  if (!ranked.length) return { status: "missing", node: null, selector: '*[data-ui-ir-r2-missing="' + escapeCssAttribute(referenceNode.id || "node") + '"]', candidates: [] }
  const best = ranked[0]
  const tied = ranked.filter((entry) => entry.score === best.score)
  if (tied.length !== 1) return { status: "ambiguous", node: null, selector: semanticSelector(best.node), candidates: tied.map((entry) => String(entry.node.id || "")) }
  return { status: "resolved", node: best.node, selector: semanticSelector(best.node), candidates: [String(best.node.id || "")] }
}

function createNodeRenameMap(document, prefix) {
  const map = new Map()
  for (const node of collectUiIrNodes(document)) {
    const id = String(node.id || "")
    if (id && id !== "root") map.set(id, String(prefix) + "-" + id)
  }
  return map
}

function renameReferences(value, idMap, key = "") {
  if (Array.isArray(value)) return value.map((entry) => renameReferences(entry, idMap, key))
  if (!isRecord(value)) return value
  const result = {}
  for (const [name, entry] of Object.entries(value)) {
    if (["nodeId", "source", "target"].includes(name) && typeof entry === "string" && idMap.has(entry)) {
      result[name] = idMap.get(entry)
    } else {
      result[name] = renameReferences(entry, idMap, name)
    }
  }
  return result
}

function renameNodes(value, idMap) {
  if (Array.isArray(value)) return value.map((entry) => renameNodes(entry, idMap))
  if (!isRecord(value)) return value
  const result = {}
  for (const [key, entry] of Object.entries(value)) {
    if (key === "id" && typeof entry === "string" && idMap.has(entry)) result[key] = idMap.get(entry)
    else result[key] = renameNodes(entry, idMap)
  }
  return result
}

export function renameUiIrDocumentIds(document, prefix = "renamed") {
  const source = clone(document)
  const idMap = createNodeRenameMap(source, prefix)
  const renamedNodes = renameNodes(source, idMap)
  return renameReferences(renamedNodes, idMap)
}

function renameWorkflowReferences(workflow, idMap) {
  const result = clone(workflow || {})
  for (const step of Array.isArray(result.steps) ? result.steps : []) {
    if (step.target?.uiIrId && idMap.has(step.target.uiIrId)) step.target.uiIrId = idMap.get(step.target.uiIrId)
  }
  const renameExpected = (value, key = "") => {
    if (Array.isArray(value)) return value.map((entry) => renameExpected(entry, key))
    if (!isRecord(value)) return value
    const next = {}
    for (const [name, entry] of Object.entries(value)) {
      if (name === "nodeId" && typeof entry === "string" && idMap.has(entry)) next[name] = idMap.get(entry)
      else next[name] = renameExpected(entry, name)
    }
    return next
  }
  result.assertions = renameExpected(result.assertions, "assertions")
  return result
}

export function buildSemanticWorkflow(workflow, actualDocument, referenceDocument) {
  const result = clone(workflow || {})
  const actualNodes = collectUiIrNodes(actualDocument)
  const resolutions = []
  for (const step of Array.isArray(result.steps) ? result.steps : []) {
    const target = step.target || {}
    if (!target.uiIrId) continue
    const referenceNode = findNodeById(referenceDocument, target.uiIrId) || findNodeById(actualDocument, target.uiIrId)
    const resolution = resolveSemanticNode(referenceNode, actualNodes)
    step.target = {
      selector: resolution.selector,
      semantic: {
        referenceNodeId: target.uiIrId,
        candidateNodeId: resolution.node?.id || null,
      },
    }
    step.semanticResolution = {
        status: resolution.status,
        candidates: resolution.candidates,
    }
    resolutions.push({ stepId: step.id, ...step.semanticResolution })
  }
  result.semanticResolutions = resolutions
  return result
}

function hasUnavailableEvidence(observations) {
  return observations.some((observation) => observation?.status === "unavailable" || observation?.nodeResolution?.status === "unavailable")
}

function hasUnstableSemanticResolution(observations) {
  return observations.some((observation) => ["ambiguous", "inconclusive"].includes(observation?.nodeResolution?.status))
}

function behaviorPassed(observation) {
  if (observation?.status !== "pass") return false
  return ["state", "events", "transitions", "bindings"].every((channel) => observation.channels?.[channel] === "pass")
}

function diagnosticDetails(observation) {
  return {
    nodeResolution: observation?.nodeResolution?.status || "unknown",
    behavior: observation?.status === "unavailable"
      ? "unavailable"
      : behaviorPassed(observation) ? "pass" : "fail",
  }
}

function diagnosticEvidence({ fixed, semantic, renamedSemantic }) {
  return {
    fixed: diagnosticDetails(fixed),
    semantic: diagnosticDetails(semantic),
    renamedSemantic: diagnosticDetails(renamedSemantic),
  }
}

export function classifyRuntimeIdDiagnostic({ fixed, semantic, renamedSemantic } = {}) {
  const observations = [fixed, semantic, renamedSemantic]
  const evidence = diagnosticEvidence({ fixed, semantic, renamedSemantic })
  if (hasUnavailableEvidence(observations)) return { status: "unavailable", classification: "browser-unavailable", reason: "browser workflow evidence was unavailable", nodeResolution: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.nodeResolution])), behavior: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.behavior])) }
  if (hasUnstableSemanticResolution(observations)) return { status: "inconclusive", classification: "semantic-locator-inconclusive", reason: "semantic node resolution was ambiguous or unstable", nodeResolution: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.nodeResolution])), behavior: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.behavior])) }
  const semanticPass = behaviorPassed(semantic) && behaviorPassed(renamedSemantic)
  if (semanticPass && !behaviorPassed(fixed)) {
    return { status: "pass", classification: "fixed-id-induced-failure", reason: "semantic and renamed semantic workflows passed while fixed-id workflow did not", nodeResolution: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.nodeResolution])), behavior: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.behavior])) }
  }
  if (semanticPass && behaviorPassed(fixed)) {
    return { status: "pass", classification: "runtime-behavior-retained", reason: "all locator modes passed the same behavior assertions", nodeResolution: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.nodeResolution])), behavior: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.behavior])) }
  }
  return { status: "fail", classification: "proposal-or-projector-or-behavior-failure", reason: "semantic locator or renamed semantic workflow did not pass the behavior assertions", nodeResolution: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.nodeResolution])), behavior: Object.fromEntries(Object.entries(evidence).map(([key, value]) => [key, value.behavior])) }
}

function sanitizeCaseFileName(caseId) {
  return String(caseId || "case").replace(/[^a-zA-Z0-9._-]+/g, "-")
}

function artifactContainsSemanticEvidence(artifact, node) {
  if (!node || typeof artifact !== "string") return false
  const accessibilityName = nodeAccessibilityName(node)
  if (accessibilityName && artifact.includes('aria-label="' + accessibilityName + '"')) return true
  const placeholder = nodePlaceholder(node)
  if (placeholder && artifact.includes('placeholder="' + placeholder + '"')) return true
  const text = nodeText(node)
  if (text && artifact.includes(text)) return true
  const legacyType = String(node?.legacyType || node?.component || node?.type || "")
  return Boolean(legacyType && artifact.includes('data-ui-ir-kind="' + legacyType + '"'))
}

function workflowStepResults(observation) {
  return observation?.scenarios?.[0]?.steps || []
}

function modeNodeResolution({ mode, artifact, workflow, document, observation }) {
  const steps = Array.isArray(workflow?.steps) ? workflow.steps : []
  const runtimeSteps = workflowStepResults(observation)
  const details = []
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    const runtimeStep = runtimeSteps[index] || {}
    const target = step.target || {}
    let status = "resolved"
    let nodeId = null
    let locator = target.selector || null
    if (mode === "fixed-id") {
      nodeId = target.uiIrId || null
      locator = nodeId ? '[data-ui-ir-id="' + escapeCssAttribute(nodeId) + '"]' : locator
      if (!nodeId || runtimeStep.status === "failed") status = "missing"
    } else {
      const resolution = step.semanticResolution || {}
      nodeId = step.target?.semantic?.candidateNodeId || null
      if (resolution.status !== "resolved") status = resolution.status || "missing"
      if (status === "resolved" && runtimeStep.status === "failed") status = "missing"
    }
    if (status === "resolved" && runtimeStep.status === "failed" && observation?.evidence?.browserAvailable === false) status = "unavailable"
    details.push({
      stepId: step.id,
      action: step.action,
      nodeId,
      locator,
      status,
      runtimeStatus: runtimeStep.status || null,
      error: runtimeStep.error || null,
    })
  }
  const statuses = details.map((entry) => entry.status)
  const status = statuses.includes("unavailable")
    ? "unavailable"
    : statuses.includes("ambiguous") || statuses.includes("inconclusive")
      ? "ambiguous"
      : statuses.includes("missing")
        ? "missing"
        : "resolved"
  return { status, steps: details }
}

function createModeObservation({ mode, artifact, workflow, document, observation }) {
  const nodeResolution = modeNodeResolution({ mode, artifact, workflow, document, observation })
  return {
    mode,
    status: observation?.status || "unavailable",
    channels: clone(observation?.channels || {}),
    nodeResolution,
    behavior: {
      state: observation?.channels?.state || "unavailable",
      events: observation?.channels?.events || "unavailable",
      transitions: observation?.channels?.transitions || "unavailable",
      bindings: observation?.channels?.bindings || "unavailable",
    },
    observation: clone(observation),
  }
}

const DEFAULT_R2_SOURCE_PATHS = Object.freeze([
  path.join(REPO_ROOT, "outputs/research-llm-harness-v0.2/rtx4070-slots-content-a11y/experiment-c.json"),
  path.join(REPO_ROOT, "outputs/research-llm-harness-v0.2/rtx4070-slots-content-a11y/experiment-d.json"),
])

export async function loadR2AcceptedRuns({ sourcePaths = DEFAULT_R2_SOURCE_PATHS } = {}) {
  const acceptedRuns = []
  for (const sourcePath of sourcePaths) {
    const experiment = await readJson(path.resolve(sourcePath))
    for (const run of Array.isArray(experiment.runs) ? experiment.runs : []) {
      if (run.status === "accepted" && run.acceptedUiIr) acceptedRuns.push({
        sourcePath: path.resolve(sourcePath),
        sourceExperimentId: experiment.experimentManifest?.experimentId || null,
        ...clone(run),
      })
    }
  }
  return acceptedRuns
}

async function projectForR2(document) {
  const generated = projectUiIrWithEvidence(document, "web", { traceable: true, runtime: "workflow" })
  const roundTrip = await roundTripUiIrV1(document, "web", { traceable: true, projectedCode: generated.artifact })
  return { artifact: generated.artifact, roundTrip }
}

async function runR2Mode({ mode, artifact, workflow, document, workflowRunner, runtimeWorkflowOptions }) {
  let observation
  try {
    observation = await workflowRunner(artifact, workflow, runtimeWorkflowOptions)
  } catch (error) {
    observation = {
      status: "unavailable",
      channels: {},
      scenarios: [],
      losses: [{ path: "browser", reason: error?.message || "workflow runner failed", severity: "warn" }],
      evidence: { browserAvailable: false },
    }
  }
  return createModeObservation({ mode, artifact, workflow, document, observation })
}

export async function runR2RuntimeIdDiagnosticExperiment({
  acceptedRuns = [],
  entries = [],
  workflowRunner = runUiIrWebWorkflow,
  runtimeWorkflowOptions = {},
  outputDir = path.join(REPO_ROOT, "outputs/research-llm-harness-v0.2/r2-runtime-id-diagnostic"),
  experimentId = "llm-uiir-r2-runtime-id-diagnostic-v0.1",
  reprojectAcceptedUiIr = false,
  projectorVersion = FIXED_VARIABLES.projector,
  compatibilityVersion = null,
  sourceR2Archive = null,
} = {}) {
  const entriesByCase = new Map((Array.isArray(entries) ? entries : []).map((entry) => [String(entry.caseId), entry]))
  const cases = []
  for (const sourceRun of Array.isArray(acceptedRuns) ? acceptedRuns : []) {
    const entry = entriesByCase.get(String(sourceRun.caseId))
    if (!entry?.workflow || !sourceRun.acceptedUiIr) continue
    const acceptedUiIr = clone(sourceRun.acceptedUiIr)
    const referenceUiIr = clone(entry.sourceDoc)
    const originalWorkflow = clone(entry.workflow)
    const originalProjection = reprojectAcceptedUiIr ? await projectForR2(acceptedUiIr) : null
    const originalArtifact = originalProjection?.artifact || sourceRun.pipeline?.roundTrip?.artifact || (await projectForR2(acceptedUiIr)).artifact
    const semanticWorkflow = buildSemanticWorkflow(originalWorkflow, acceptedUiIr, referenceUiIr)
    const fixed = await runR2Mode({
      mode: "fixed-id",
      artifact: originalArtifact,
      workflow: originalWorkflow,
      document: acceptedUiIr,
      workflowRunner,
      runtimeWorkflowOptions,
    })
    const semantic = await runR2Mode({
      mode: "semantic-locator",
      artifact: originalArtifact,
      workflow: semanticWorkflow,
      document: acceptedUiIr,
      workflowRunner,
      runtimeWorkflowOptions,
    })

    const renamePrefix = "r2-renamed"
    const idMap = createNodeRenameMap(referenceUiIr, renamePrefix)
    const renamedUiIr = renameUiIrDocumentIds(acceptedUiIr, renamePrefix)
    const renamedReferenceUiIr = renameUiIrDocumentIds(referenceUiIr, renamePrefix)
    const renamedWorkflow = renameWorkflowReferences(originalWorkflow, idMap)
    const renamedSemanticWorkflow = buildSemanticWorkflow(renamedWorkflow, renamedUiIr, renamedReferenceUiIr)
    const renamedProjection = await projectForR2(renamedUiIr)
    const renamedSemantic = await runR2Mode({
      mode: "renamed-id-semantic-locator",
      artifact: renamedProjection.artifact,
      workflow: renamedSemanticWorkflow,
      document: renamedUiIr,
      workflowRunner,
      runtimeWorkflowOptions,
    })
    const diagnostic = classifyRuntimeIdDiagnostic({ fixed, semantic, renamedSemantic })
    cases.push({
      caseId: sourceRun.caseId,
      baseCaseId: sourceRun.baseCaseId || entry.provenance?.baseCaseId || sourceRun.caseId,
      family: sourceRun.family || entry.family,
      sourceGroup: sourceRun.group,
      sourcePath: sourceRun.sourcePath,
      sourceExperimentId: sourceRun.sourceExperimentId,
      acceptedUiIr,
      referenceUiIr,
      projectedArtifact: originalArtifact,
      fixedIdWorkflow: originalWorkflow,
      semanticLocatorWorkflow: semanticWorkflow,
      renamedUiIr,
      renamedProjectedArtifact: renamedProjection.artifact,
      renamedSemanticLocatorWorkflow: renamedSemanticWorkflow,
      observations: { fixed, semantic, renamedSemantic },
      diagnostic,
      limitations: [
        "R2 replays accepted R1 UI-IR and does not call a model.",
        "The fixed, semantic, and renamed modes reuse the same workflow actions and channel assertions.",
        "A missing projected semantic node is not attributed to ID alignment alone.",
      ],
    })
  }

  const classificationCounts = {}
  const statusCounts = {}
  const nodeResolutionCounts = {}
  const behaviorCounts = {}
  for (const item of cases) {
    classificationCounts[item.diagnostic.classification] = (classificationCounts[item.diagnostic.classification] || 0) + 1
    statusCounts[item.diagnostic.status] = (statusCounts[item.diagnostic.status] || 0) + 1
    for (const status of Object.values(item.diagnostic.nodeResolution || {})) nodeResolutionCounts[status] = (nodeResolutionCounts[status] || 0) + 1
    for (const status of Object.values(item.diagnostic.behavior || {})) behaviorCounts[status] = (behaviorCounts[status] || 0) + 1
  }
  const experimentManifest = {
    version: compatibilityVersion ? R2_PROJECTOR_COMPAT_VERSION : R2_RUNTIME_ID_DIAGNOSTIC_VERSION,
    kind: compatibilityVersion ? "ui-ir-r2-runtime-id-diagnostic-projector-compat-manifest" : "ui-ir-r2-runtime-id-diagnostic-manifest",
    experimentId,
    projectorVersion,
    projectorCompatibilityVersion: compatibilityVersion,
    createdAt: new Date().toISOString(),
    sourceExperimentPaths: [...new Set(cases.map((item) => item.sourcePath).filter(Boolean))],
    sourceR1Archives: [...new Set(cases.map((item) => item.sourcePath).filter(Boolean))],
    sourceR2Archive,
    caseIds: cases.map((item) => item.caseId),
    caseCount: cases.length,
    modelCalls: 0,
    target: "web",
    browser: clone(runtimeWorkflowOptions),
    locatorModes: ["fixed-id", "semantic-locator", "renamed-id-semantic-locator"],
    fixedVariables: {
      uiIr: "accepted R1 UI-IR",
      projector: projectorVersion,
      browser: "existing Web workflow runner",
      actions: "benchmark workflow actions",
      assertions: "benchmark state/event/transition/binding assertions",
      screenRootRule: "screen.id === root",
    },
    changedVariables: compatibilityVersion
      ? ["web projector compatibility"]
      : ["runtime locator strategy", "node ids plus node references in renamed control"],
    diagnosticControls: compatibilityVersion ? { locatorModes: ["fixed-id", "semantic-locator", "renamed-id-semantic-locator"], projectorOnlyChange: true } : undefined,
    oldR2ArchiveReadOnly: true,
    oldExperimentsReadOnly: true,
  }
  const runSummary = {
    version: compatibilityVersion ? R2_PROJECTOR_COMPAT_VERSION : R2_RUNTIME_ID_DIAGNOSTIC_VERSION,
    kind: compatibilityVersion ? "ui-ir-r2-runtime-id-diagnostic-projector-compat-summary" : "ui-ir-r2-runtime-id-diagnostic-summary",
    status: cases.length ? "completed" : "inconclusive",
    caseCount: cases.length,
    modelCalls: 0,
    classificationCounts,
    statusCounts,
    nodeResolutionCounts,
    behaviorCounts,
    cases: cases.map((item) => ({ caseId: item.caseId, sourceGroup: item.sourceGroup, status: item.diagnostic.status, classification: item.diagnostic.classification })),
    limitations: [
      "Only R1 accepted proposal cases are eligible; rejected proposals are not runtime-id evidence.",
      "Hosted, Native, visual equivalence, and fine-tuning are outside this experiment.",
      "The renamed control changes node ids and references but does not change semantic content or benchmark assertions.",
    ],
  }
  await mkdir(outputDir, { recursive: true })
  await writeFile(path.join(outputDir, "experiment-manifest.json"), JSON.stringify(experimentManifest, null, 2) + "\n", "utf8")
  await writeFile(path.join(outputDir, "run-summary.json"), JSON.stringify(runSummary, null, 2) + "\n", "utf8")
  for (const item of cases) {
    await writeFile(path.join(outputDir, "case-" + sanitizeCaseFileName(item.caseId) + ".json"), JSON.stringify(item, null, 2) + "\n", "utf8")
  }
  return { version: compatibilityVersion ? R2_PROJECTOR_COMPAT_VERSION : R2_RUNTIME_ID_DIAGNOSTIC_VERSION, kind: compatibilityVersion ? "ui-ir-r2-runtime-id-diagnostic-projector-compat-experiment" : "ui-ir-r2-runtime-id-diagnostic-experiment", experimentManifest, runSummary, cases }
}

function unwrapProposalResult(value) {
  if (value && typeof value === "object" && !Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, "proposal")) {
    return {
      proposal: value.proposal,
      usage: value.usage,
    }
  }
  return { proposal: value, usage: null }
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

function relativeSourcePath(manifestPath, sourcePath) {
  if (path.isAbsolute(sourcePath)) return sourcePath
  const manifestRoot = path.dirname(manifestPath)
  const candidate = path.resolve(manifestRoot, sourcePath)
  return path.resolve(REPO_ROOT, sourcePath) === candidate ? candidate : path.resolve(REPO_ROOT, sourcePath)
}

export async function loadWebHarnessEntries({
  manifestPath = DEFAULT_MANIFEST_PATH,
  includeCases,
} = {}) {
  const resolvedManifestPath = path.resolve(manifestPath)
  const manifest = await readJson(resolvedManifestPath)
  const selected = new Set(Array.isArray(includeCases) ? includeCases.map(String) : [])
  const cases = (Array.isArray(manifest.cases) ? manifest.cases : [])
    .filter((entry) => entry?.target === "web")
    .filter((entry) => !String(entry.caseId || "").includes(".ablation."))
    .filter((entry) => entry.eligibilityStatus === "eligible")
    .filter((entry) => selected.size === 0 || selected.has(String(entry.caseId)))

  const entries = []
  for (const entry of cases) {
    const sourcePath = relativeSourcePath(resolvedManifestPath, entry.sourcePath)
    const workflowPath = entry.expectedWorkflowPath
      ? relativeSourcePath(resolvedManifestPath, entry.expectedWorkflowPath)
      : null
    entries.push({
      ...clone(entry),
      sourceDoc: await readJson(sourcePath),
      workflow: workflowPath ? await readJson(workflowPath) : null,
      sourcePath,
      workflowPath,
    })
  }
  return { manifest, entries }
}

function defaultPrompt(entry) {
  const variant = entry.provenance?.researchVariant ? " (" + entry.provenance.researchVariant + ")" : ""
  return [
    "Reconstruct the " + String(entry.family || "UI") + " interface" + variant + ".",
    "Preserve the requested UI structure, content, assets, reusable slots, state, events, transitions, bindings, and accessibility semantics.",
    "Return a UI-IR JSON proposal rather than platform-specific code.",
  ].join(" ")
}

function harnessInput(entry) {
  return {
    prompt: entry.prompt || defaultPrompt(entry),
    expectedChannels: Array.isArray(entry.activeChannels) ? entry.activeChannels : [],
    benchmarkCaseId: entry.caseId,
    provenance: {
      sourceTool: "ui-ir-harness-runner",
      sourceFormat: "ui-ir-dataset-manifest",
      sourceId: entry.provenance?.sourceId || entry.caseId,
    },
  }
}

function caseMetadata(entry, group) {
  return {
    caseId: entry.caseId,
    baseCaseId: entry.provenance?.baseCaseId || entry.caseId,
    family: entry.family,
    target: entry.target || "web",
    split: entry.split,
    group,
    projector: FIXED_VARIABLES.projector,
    verifier: "existing-ui-ir-verifier",
  }
}

export function createExperimentManifest(input = {}) {
  return createLlmUiIrExperimentManifest(input)
}

function createBatchExperimentManifest({
  experimentId,
  group,
  entries,
  model,
  provider,
  target,
  projectorVersion,
  validatorVersion,
  runtimeWorkflowVersion,
  environment,
  seed,
  temperature,
  contextLength,
  fixedVariables,
} = {}) {
  const base = createExperimentManifest({
    experimentId,
    group,
    model,
    provider,
    target,
    projectorVersion,
    validatorVersion,
    runtimeWorkflowVersion,
    environment,
    seed,
    temperature,
    contextLength,
  })
  const caseIds = [...new Set((Array.isArray(entries) ? entries : []).map((entry) => String(entry?.caseId || "")).filter(Boolean))]
  return {
    ...base,
    kind: "ui-ir-llm-harness-batch-manifest",
    caseId: null,
    caseIds,
    caseCount: caseIds.length,
    fixedVariables: clone(fixedVariables || {}),
  }
}

export async function runLlmUiIrHarnessExperiment({
  entries = [],
  group = "C",
  proposalForCase,
  repairForCase,
  harness = runLlmUiIrHarness,
  maxRepairAttempts = group === "D" ? 2 : 0,
  target = "web",
  model = {},
  provider = {},
  experimentId = "llm-uiir-harness-v0.2",
  seed = 7,
  temperature = 0,
  contextLength = null,
  environment = {},
  workflowRunner = runUiIrWebWorkflow,
  runtimeWorkflowOptions = {},
} = {}) {
  const normalizedGroup = String(group).toUpperCase()
  if (!["C", "D"].includes(normalizedGroup)) {
    throw new Error("LLM-UIIR harness runner supports groups C and D; direct code baseline A is a separate experiment")
  }
  const runs = []
  for (const entry of Array.isArray(entries) ? entries : []) {
    const input = harnessInput(entry)
    const proposalResult = typeof proposalForCase === "function"
      ? await proposalForCase(entry, input)
      : entry.sourceDoc
    const unwrappedProposal = unwrapProposalResult(proposalResult)
    const repair = normalizedGroup === "D" && typeof repairForCase === "function"
      ? async (context) => repairForCase(entry, context)
      : undefined
    const result = await harness({
      input,
      proposal: unwrappedProposal.proposal,
      usage: unwrappedProposal.usage,
      model,
      repair,
      maxRepairAttempts,
      target,
      workflow: entry.workflow,
      workflowRunner,
      runtimeWorkflowOptions,
      requiredRuntimeChannels: Array.isArray(entry.requiredRuntimeChannels) ? entry.requiredRuntimeChannels : [],
      traceable: true,
      runRoundTrip: true,
    })
    runs.push({
      ...result,
      ...caseMetadata(entry, normalizedGroup),
      experimentManifest: createExperimentManifest({
        experimentId,
        caseId: entry.caseId,
        group: normalizedGroup,
        model: { ...model, temperature, seed, contextLength },
        provider,
        prompt: input.prompt,
        input,
        target,
        projectorVersion: FIXED_VARIABLES.projector,
        validatorVersion: "existing-ui-ir-validator",
        runtimeWorkflowVersion: FIXED_VARIABLES.runtimeWorkflow,
        environment,
        seed,
        temperature,
        contextLength,
        proposal: result.proposal?.raw,
        finalProposal: result.finalProposal?.raw,
      }),
    })
  }
  return {
    version: LLM_UI_IR_HARNESS_RUNNER_VERSION,
    kind: "ui-ir-llm-harness-experiment",
    experimentManifest: createBatchExperimentManifest({
      experimentId,
      group: normalizedGroup,
      entries,
      model: { ...model, temperature, seed, contextLength },
      provider,
      target,
      projectorVersion: FIXED_VARIABLES.projector,
      validatorVersion: "existing-ui-ir-validator",
      runtimeWorkflowVersion: FIXED_VARIABLES.runtimeWorkflow,
      environment,
      seed,
      temperature,
      contextLength,
      fixedVariables: FIXED_VARIABLES,
    }),
    protocol: {
      version: LLM_UI_IR_HARNESS_RUNNER_VERSION,
      group: normalizedGroup,
      fixedVariables: clone(FIXED_VARIABLES),
      repairLoop: normalizedGroup === "D",
      benchmark: "ui-ir-web-research-v1",
      caseCount: runs.length,
    },
    runs,
    productSummaries: runs.map(toLlmUiIrProductSummary),
    summary: aggregateLlmUiIrHarnessRuns(runs),
  }
}

function directCodeLossReport(roundTrip) {
  const lossReport = {
    generation: [],
    irCompleteness: [],
    projection: [],
    runtime: [],
    verifier: [],
  }
  for (const [channel, delta] of Object.entries(roundTrip?.channelDelta || {})) {
    if (!delta || !["lost", "unknown", "unobserved"].includes(delta.status)) continue
    const target = delta.status === "lost" ? lossReport.generation : lossReport.verifier
    target.push({
      stage: delta.status === "lost" ? "generation" : "verifier",
      path: "directCode." + channel,
      field: channel,
      reason: delta.reason || "direct code baseline channel is " + delta.status,
      severity: delta.status === "lost" ? "critical" : "warn",
    })
  }
  for (const loss of roundTrip?.verification?.losses || []) {
    const target = loss.field === "runtime" ? lossReport.runtime : lossReport.verifier
    target.push({
      stage: loss.field === "runtime" ? "runtime" : "verifier",
      path: loss.path || "verification",
      field: loss.field || "unknown",
      reason: loss.reason || "direct code verification reported a loss",
      severity: loss.severity || "warn",
    })
  }
  return lossReport
}

function directCodeMetrics(roundTrip, directCode) {
  const runtimeStatus = roundTrip?.verification?.runtimeVerdict?.status
  return {
    schemaValidity: null,
    semanticCompleteness: null,
    clarificationRate: 0,
    repairSuccess: 0,
    acceptedProposal: null,
    acceptedUiIrProposal: null,
    directCodeGenerated: directCode ? 1 : 0,
    projectorChannelRetention: null,
    runtimeWorkflowPassRate: runtimeStatus === "pass" ? 1 : runtimeStatus === "fail" ? 0 : null,
    criticalLossCount: Number(roundTrip?.verification?.criticalLossCount || 0),
    falsePassRate: null,
    falseFailRate: null,
    tokenCost: null,
    latencyMs: null,
    retryCount: 0,
  }
}

export async function runDirectCodeBaselineExperiment({
  entries = [],
  codeForCase,
  target = "web",
  model = {},
  provider = {},
  experimentId = "llm-uiir-harness-v0.2",
  seed = 7,
  temperature = 0,
  contextLength = null,
  environment = {},
  workflowRunner = runUiIrWebWorkflow,
  runtimeWorkflowOptions = {},
} = {}) {
  if (typeof codeForCase !== "function") throw new Error("codeForCase is required for direct code baseline A")
  const runs = []
  for (const entry of Array.isArray(entries) ? entries : []) {
    const startedAt = Date.now()
    const generatedCode = await codeForCase(entry, {
      input: harnessInput(entry),
      target,
    })
    const unwrappedCode = unwrapProposalResult(generatedCode)
    const directCode = unwrappedCode.proposal
    let workflowObservation = null
    let runtimeObservation = null
    if (target === "web" && entry.workflow) {
      workflowObservation = await workflowRunner(
        String(directCode || ""),
        clone(entry.workflow),
        runtimeWorkflowOptions,
      )
      runtimeObservation = adaptUiIrWebWorkflowObservation(workflowObservation)
    }
    const roundTrip = await roundTripUiIrV1(entry.sourceDoc, target, {
      projectedCode: String(directCode || ""),
      traceable: false,
      runRoundTrip: true,
      observation: runtimeObservation,
      requiredRuntimeChannels: Array.isArray(entry.requiredRuntimeChannels) ? entry.requiredRuntimeChannels : [],
    })
    const lossReport = directCodeLossReport(roundTrip)
    runs.push({
      version: LLM_UI_IR_HARNESS_RUNNER_VERSION,
      kind: "ui-ir-direct-code-baseline-run",
      baseline: "direct-code",
      status: roundTrip.equivalence === "failed" ? "rejected" : roundTrip.equivalence === "inconclusive" ? "inconclusive" : "accepted",
      ...caseMetadata(entry, "A"),
      projector: DIRECT_CODE_VARIABLES.projector,
      verifier: "existing-ui-ir-verifier",
      directCode: String(directCode || ""),
      workflow: workflowObservation,
      runtimeObservation,
      roundTrip,
      lossReport,
      experimentManifest: createExperimentManifest({
        experimentId,
        caseId: entry.caseId,
        group: "A",
        model: { ...model, temperature, seed, contextLength },
        provider,
        prompt: harnessInput(entry).prompt,
        input: harnessInput(entry),
        target,
        projectorVersion: DIRECT_CODE_VARIABLES.projector,
        validatorVersion: "existing-ui-ir-verifier",
        runtimeWorkflowVersion: DIRECT_CODE_VARIABLES.runtimeWorkflow,
        environment,
        seed,
        temperature,
        contextLength,
      }),
      metrics: {
        ...directCodeMetrics(roundTrip, directCode),
        latencyMs: Date.now() - startedAt,
        tokenCost: unwrappedCode.usage?.totalTokens ?? null,
      },
      usage: unwrappedCode.usage,
    })
  }
  return {
    version: LLM_UI_IR_HARNESS_RUNNER_VERSION,
    kind: "ui-ir-direct-code-baseline-experiment",
    experimentManifest: createBatchExperimentManifest({
      experimentId,
      group: "A",
      entries,
      model: { ...model, temperature, seed, contextLength },
      provider,
      target,
      projectorVersion: DIRECT_CODE_VARIABLES.projector,
      validatorVersion: "existing-ui-ir-verifier",
      runtimeWorkflowVersion: DIRECT_CODE_VARIABLES.runtimeWorkflow,
      environment,
      seed,
      temperature,
      contextLength,
      fixedVariables: DIRECT_CODE_VARIABLES,
    }),
    protocol: {
      version: LLM_UI_IR_HARNESS_RUNNER_VERSION,
      group: "A",
      fixedVariables: clone(DIRECT_CODE_VARIABLES),
      projector: DIRECT_CODE_VARIABLES.projector,
      benchmark: "ui-ir-web-research-v1",
      caseCount: runs.length,
    },
    runs,
    productSummaries: runs.map(toLlmUiIrProductSummary),
    summary: aggregateLlmUiIrHarnessRuns(runs),
  }
}

export function resolveProviderConfig(args = {}, env = process.env) {
  const baseURL = args["base-url"] || env.LLM_BASE_URL || env.OPENAI_BASE_URL || "https://api.openai.com/v1"
  const apiKey = args["api-key"] || env.LLM_API_KEY || env.OPENAI_API_KEY || undefined
  const model = args.model || env.LLM_MODEL || env.AI_MODEL
  const isLocal = /^(https?:\/\/)?(127\.0\.0\.1|localhost|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(baseURL))
  if (!model) throw new Error("provider mode requires --model/LLM_MODEL")
  if (!apiKey && !isLocal) throw new Error("remote provider mode requires LLM_API_KEY/OPENAI_API_KEY")
  const numberOption = (name, fallback) => {
    const value = args[name] ?? env["LLM_" + name.replace(/-/g, "_").toUpperCase()]
    if (value == null || value === "") return fallback
    const number = Number(value)
    return Number.isFinite(number) ? number : fallback
  }
  return {
    apiKey,
    baseURL,
    model,
    provider: args.provider || env.LLM_PROVIDER || "openai-compatible",
    backend: args.backend || env.LLM_BACKEND || null,
    quantization: args.quantization || env.LLM_QUANTIZATION || null,
    isLocal,
    contextLength: numberOption("context-length", null),
    temperature: numberOption("temperature", 0),
    seed: numberOption("seed", 7),
  }
}

async function runCli(argv) {
  const args = parseArgs(argv)
  const group = String(args.group || "C").toUpperCase()
  const manifestPath = path.resolve(String(args.manifest || DEFAULT_MANIFEST_PATH))
  const includeCases = typeof args.cases === "string" ? String(args.cases).split(",").filter(Boolean) : undefined
  const { entries } = await loadWebHarnessEntries({ manifestPath, includeCases })
  const mode = String(args.mode || "fixture").toLowerCase()
  let proposalForCase
  let repairForCase
  let providerOptions = null
  let modelMetadata = {}
  let providerMetadata = {}
  let environment = {}

  if (mode === "r2" || mode === "r2-projector-compat") {
    const projectorCompatibility = mode === "r2-projector-compat"
    const sourceDir = path.resolve(String(args["source-dir"] || path.join(REPO_ROOT, "outputs/research-llm-harness-v0.2/rtx4070-slots-content-a11y")))
    const sourcePaths = [
      path.resolve(String(args["source-c"] || path.join(sourceDir, "experiment-c.json"))),
      path.resolve(String(args["source-d"] || path.join(sourceDir, "experiment-d.json"))),
    ]
    const acceptedRuns = await loadR2AcceptedRuns({ sourcePaths })
    const { entries } = await loadWebHarnessEntries({ manifestPath, includeCases: acceptedRuns.map((run) => run.caseId) })
    const outputPath = path.resolve(String(args.output || path.join(REPO_ROOT, projectorCompatibility ? "outputs/research-llm-harness-v0.2/r2-runtime-id-diagnostic-projector-compat" : "outputs/research-llm-harness-v0.2/r2-runtime-id-diagnostic")))
    const experiment = await runR2RuntimeIdDiagnosticExperiment({
      acceptedRuns,
      entries,
      outputDir: outputPath,
      experimentId: projectorCompatibility ? "llm-uiir-r2-runtime-id-diagnostic-projector-compat-v0.1" : "llm-uiir-r2-runtime-id-diagnostic-v0.1",
      reprojectAcceptedUiIr: projectorCompatibility,
      projectorVersion: projectorCompatibility ? "web-projector-compat-v0.1" : FIXED_VARIABLES.projector,
      compatibilityVersion: projectorCompatibility ? "web-projector-compat-v0.1" : null,
      sourceR2Archive: projectorCompatibility ? path.join(REPO_ROOT, "outputs/research-llm-harness-v0.2/r2-runtime-id-diagnostic") : null,
      runtimeWorkflowOptions: {
        headless: args.headless !== "false",
        actionTimeoutMs: args["action-timeout-ms"] ? Number(args["action-timeout-ms"]) : undefined,
        assertionTimeoutMs: args["assertion-timeout-ms"] ? Number(args["assertion-timeout-ms"]) : undefined,
      },
    })
    process.stdout.write(JSON.stringify({
      outputPath,
      caseCount: experiment.runSummary.caseCount,
      statusCounts: experiment.runSummary.statusCounts,
      classificationCounts: experiment.runSummary.classificationCounts,
      modelCalls: experiment.runSummary.modelCalls,
    }) + "\\n")
    return
  }

  if (mode === "fixture") {
    if (group === "A") throw new Error("fixture mode cannot claim an LLM direct-code baseline; use --mode provider or pass codeForCase programmatically")
    proposalForCase = (entry) => entry.sourceDoc
    repairForCase = (entry) => entry.sourceDoc
  } else if (mode === "provider") {
    providerOptions = resolveProviderConfig(args)
    modelMetadata = {
      name: providerOptions.model,
      backend: providerOptions.backend,
      quantization: providerOptions.quantization,
      contextLength: providerOptions.contextLength,
      temperature: providerOptions.temperature,
      seed: providerOptions.seed,
    }
    providerMetadata = {
      name: providerOptions.provider,
      baseURL: providerOptions.baseURL,
      backend: providerOptions.backend,
    }
    environment = {
      hostRole: args["host-role"] || process.env.LLM_HOST_ROLE || "controller-and-inference",
      hostId: args["host-id"] || process.env.LLM_HOST_ID || "local",
      os: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      inferenceEndpoint: providerOptions.baseURL,
      inferenceBackend: providerOptions.backend || providerOptions.provider,
      hardwareProfile: {
        cpu: args.cpu || process.env.LLM_CPU,
        ramGb: args["ram-gb"] || process.env.LLM_RAM_GB,
        gpu: args.gpu || process.env.LLM_GPU,
        vramGb: args["vram-gb"] || process.env.LLM_VRAM_GB,
      },
    }
    if (group === "A") {
      const provider = createOpenAiCompatibleTextGenerator({
        ...providerOptions,
        systemPrompt: [
          "You are a front-end code generator.",
          "Generate a complete standalone HTML artifact for the requested UI.",
          "Return only HTML, CSS, and JavaScript without markdown fences.",
          "Do not embed a UI-IR manifest or claim runtime verification.",
        ].join(" "),
      })
      const experiment = await runDirectCodeBaselineExperiment({
        entries,
        target: "web",
        model: modelMetadata,
        provider: providerMetadata,
        environment,
        seed: providerOptions.seed,
        temperature: providerOptions.temperature,
        contextLength: providerOptions.contextLength,
        workflowRunner: runUiIrWebWorkflow,
        codeForCase: async (entry, context) => provider({
          input: context.input,
          attempt: 0,
          model: providerOptions,
        }),
      })
      const outputPath = path.resolve(String(args.output || path.join(REPO_ROOT, "outputs/research-llm-harness-v0.2", "experiment-a.json")))
      await mkdir(path.dirname(outputPath), { recursive: true })
      await writeFile(outputPath, JSON.stringify(experiment, null, 2) + "\n", "utf8")
      process.stdout.write(JSON.stringify({
        outputPath,
        group: experiment.protocol.group,
        runCount: experiment.summary.runCount,
        acceptedProposalRate: experiment.summary.acceptedProposalRate,
        semanticCompletenessRate: experiment.summary.semanticCompletenessRate,
      }) + "\n")
      return
    }
    const provider = createOpenAiCompatibleProposalGenerator(providerOptions)
    proposalForCase = async (entry, input) => provider({ input, attempt: 0, model: providerOptions })
    repairForCase = async (entry, context) => provider({
      input: {
        prompt: buildUiIrRepairPrompt(context),
        expectedChannels: context.input.expectedChannels,
      },
      attempt: context.attempt,
      model: providerOptions,
    })
  } else {
    throw new Error("unsupported --mode: " + mode)
  }

  const experiment = await runLlmUiIrHarnessExperiment({
    entries,
    group,
    model: modelMetadata,
    provider: providerMetadata,
    environment,
    seed: providerOptions?.seed ?? 7,
    temperature: providerOptions?.temperature ?? 0,
    contextLength: providerOptions?.contextLength ?? null,
    workflowRunner: runUiIrWebWorkflow,
    proposalForCase,
    repairForCase,
  })
  const outputPath = path.resolve(String(args.output || path.join(REPO_ROOT, "outputs/research-llm-harness-v0.2", "experiment-" + group.toLowerCase() + ".json")))
  await mkdir(path.dirname(outputPath), { recursive: true })
  await writeFile(outputPath, JSON.stringify(experiment, null, 2) + "\n", "utf8")
  process.stdout.write(JSON.stringify({
    outputPath,
    group: experiment.protocol.group,
    runCount: experiment.summary.runCount,
    acceptedProposalRate: experiment.summary.acceptedProposalRate,
    semanticCompletenessRate: experiment.summary.semanticCompletenessRate,
  }) + "\n")
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).catch((error) => {
    process.stderr.write("llm-uiir-harness-runner error: " + error.message + "\n")
    process.exitCode = 1
  })
}
