export const UI_IR_VERSION: string
export const CORE_PRIMITIVES: readonly string[]

export interface UiIrNode {
  id: string
  kind: string
  legacyType?: string
  containerKind?: string
  component?: string
  contentKind?: string
  assetKind?: string
  source?: string
  text?: string
  slots?: Record<string, UiIrNode[]>
  accessibility?: Record<string, any>
  provenance?: Record<string, any>
  props?: Record<string, any>
  layout?: Record<string, any>
  typography?: Record<string, any>
  children?: UiIrNode[]
  role?: string
  subRole?: string
  themeMark?: 'cat' | 'rabbit' | 'neutral'
  tokens?: Record<string, string>
  deleted?: boolean
}

export interface UiIrIntentConstraint {
  id: string
  kind: string
  value?: unknown
  severity?: 'required' | 'preferred'
}

export interface UiIrIntent {
  goal: string | null
  constraints: UiIrIntentConstraint[]
}

export interface UiIrDocument {
  version: string
  kind: 'ui-ir'
  name: string
  sourceUiMdPath: string
  primitives: readonly string[]
  tokens: Record<string, any>
  screen: UiIrNode
  intent: UiIrIntent
  assets: any[]
  states: any[]
  events: any[]
  transitions: any[]
  bindings: any[]
  provenance: Record<string, any>
  lossBudget: Record<string, any>
  capabilities: Record<string, any>
  extensions: Record<string, any>
}

export interface UiIrValidationResult {
  valid: boolean
  issues: string[]
}

export function createUiIrDocument(args: {
  name?: string
  screen: any
  tokens?: Record<string, any>
  sourceUiMdPath?: string
  provenance?: Record<string, any>
  lossBudget?: Record<string, any>
  capabilities?: Record<string, any>
  states?: any[]
  events?: any[]
  transitions?: any[]
  bindings?: any[]
  extensions?: Record<string, any>
  intent?: UiIrIntent | Record<string, any>
}): UiIrDocument

export function serializeUiJson(doc: UiIrDocument): string
export function renderUiMd(doc: UiIrDocument): string
export function validateUiIrDocument(doc: unknown): UiIrValidationResult
export function toLegacyScreen(screen: UiIrNode): any
export function renderComposeKt(doc: UiIrDocument): string
export function renderSwiftUi(doc: UiIrDocument): string
export function renderFlutterDart(doc: UiIrDocument): string
export function renderWebHtml(doc: UiIrDocument, options?: { traceable?: boolean; runtime?: "none" | "workflow" }): string
export function renderTraceableWebHtml(doc: UiIrDocument, options?: { runtime?: "none" | "workflow" }): string
export interface UiIrTraceManifest {
  version: string
  kind: 'ui-ir-trace-manifest'
  target: UiIrProjectionTarget | string
  document: UiIrDocument
  evidenceDigest?: { algorithm: 'fnv1a32' | string; value: string }
}
export interface UiIrTraceableProjection {
  version: string
  target: UiIrProjectionTarget | string
  artifact: string
  evidenceMode: 'inline-visible' | 'sidecar-source'
  manifest: UiIrTraceManifest
  manifestText: string
  manifestFilename?: string
}
export interface UiIrTraceVerification {
  version: string
  target: UiIrProjectionTarget | string
  evidenceValid: boolean
  manifest: UiIrTraceManifest | null
  document: UiIrDocument | null
  lossRecords: UiIrTraceLossRecord[]
}
export interface UiIrTraceLossRecord {
  path: string
  field: string
  reason: string
  severity: 'error' | 'warn' | 'info'
  allowed: boolean
  source?: string
}
export function createUiIrTraceManifest(document: UiIrDocument, target?: UiIrProjectionTarget | string): UiIrTraceManifest
export function createTraceableProjection(document: UiIrDocument, target: UiIrProjectionTarget): UiIrTraceableProjection
export function verifyTraceableProjection(artifact: string, manifest: string | UiIrTraceManifest, target: UiIrProjectionTarget): UiIrTraceVerification

export type UiIrProjectionTarget = 'compose' | 'swiftui' | 'flutter' | 'web'

export interface UiIrWebRuntimeResult {
  version: string
  target: 'web'
  status: 'pass' | 'fail' | 'unavailable'
  mode: 'dom-simulation'
  scope: 'traceable-visible-dom'
  channels: {
    structure: 'pass' | 'fail' | 'unknown' | 'unobserved'
    content: 'pass' | 'fail' | 'unknown' | 'unobserved'
    assets: 'pass' | 'fail' | 'unknown' | 'unobserved'
    runtimeErrors: 'pass' | 'fail' | 'unknown' | 'unobserved' | 'unavailable'
    runtimeResourceErrors: 'pass' | 'fail' | 'unknown' | 'unobserved' | 'unavailable'
  }
  losses: Array<{ path: string; field: string; reason: string; severity: string; allowed: boolean; source?: string }>
  evidence: Record<string, any>
  verdict?: 'pass' | 'fail'
  runtimeValid?: boolean
}

export interface UiIrRuntimeObservation {
  source?: string
  version?: string
  target?: string
  status?: 'pass' | 'fail' | 'unavailable'
  reason?: string
  channels?: Record<string, 'pass' | 'fail' | 'unavailable' | { status: string; reason?: string }>
  mode?: string
  scope?: string
  losses?: Array<{ path: string; field: string; reason?: string }>
  evidence?: Record<string, any>
  errors?: Record<string, any>
}

export function verifyUiIrWebRuntime(
  artifact: string,
  traceManifest: UiIrTraceManifest | string,
  options?: { executeScripts?: boolean }
): UiIrWebRuntimeResult

export function adaptUiIrWebRuntimeObservation(raw: UiIrWebRuntimeResult | null | undefined): UiIrRuntimeObservation

export interface UiIrRuntimeCheck {
  status: 'unavailable' | 'available'
  reason?: string
}

export interface UiIrProjectionReport extends UiIrValidationReport {
  runtime: UiIrRuntimeCheck
}

export function normalizeUiInput(input: UiIrImportInput): UiIrDocument
export function projectUiIr(document: UiIrDocument, target: UiIrProjectionTarget): string
export interface UiIrCapabilityChannel {
  support: 'full' | 'partial' | 'none'
  evidence: Array<'declaration' | 'artifact' | 'runtime'>
  maxVerification: 'declaration' | 'artifact' | 'runtime'
}
export interface UiIrCapabilityContract {
  version: string
  target: string
  channels: Record<string, UiIrCapabilityChannel>
}
export interface UiIrEvidenceEntry {
  channel: string
  source: { path: string; id?: string }
  artifact?: { locator: string; kind: string }
  evidence: { declaration?: string | null; artifact?: string | null; runtime?: string | null }
  status: 'retained' | 'lost' | 'unknown' | 'unobserved'
}
export interface UiIrEvidenceMap {
  version: string
  target: string
  entries: UiIrEvidenceEntry[]
}
export interface UiIrEvidenceProjection {
  target: string
  artifact: string
  capabilityContract: UiIrCapabilityContract
  evidenceMap: UiIrEvidenceMap
}
export const UI_IR_EVIDENCE_CHANNELS: readonly string[]
export function inspectUiIrArtifact(
  document: UiIrDocument,
  artifact: string,
  target: UiIrProjectionTarget,
  contract?: UiIrCapabilityContract,
): { entries: UiIrEvidenceEntry[]; traceDocument: UiIrDocument | null; traceValid: boolean; integrityLosses: Array<{ path: string; field: string; reason: string }> }

export function normalizeIntent(intent?: unknown, extensions?: Record<string, any>): UiIrIntent
export function normalizeCapabilityContract(value: unknown, target?: string): UiIrCapabilityContract
export function collectUiIrNodes(node: UiIrNode, callback?: (node: UiIrNode, path: string) => void): Array<{ node: UiIrNode; path: string; parentId?: string; slot?: string; index?: number }>
export function summarizeUiIrBehavior(document: UiIrDocument): { states: any[]; events: any[]; transitions: any[]; bindings: any[]; dangling: Array<{ path: string; reference: unknown }>; valid: boolean }
export function summarizeUiIrChannelsV1(document: UiIrDocument): Record<string, boolean>
export function projectUiIrWithEvidence(
  document: UiIrDocument,
  target: UiIrProjectionTarget,
  options?: { capabilityContract?: UiIrCapabilityContract | Record<string, any>; traceable?: boolean; runtime?: "none" | "workflow" },
): UiIrEvidenceProjection

export const UI_IR_RESEARCH_PROTOCOL_VERSION: string
export const UI_IR_SEMANTIC_CHANNELS: readonly string[]
export function canonicalJson(value: unknown): string
export function fnv1a32(value: unknown): string
export interface UiIrBenchmarkManifest {
  version: string
  kind: "ui-ir-benchmark-manifest"
  caseId: string
  family: string
  target: string
  activeChannels: string[]
  source: { kind: "ui-ir"; digest: { algorithm: "fnv1a32"; value: string } }
  artifact: { kind: "projected-artifact"; digest: { algorithm: "fnv1a32"; value: string } | null }
  workflow: { steps: any[]; assertions: any[] }
  viewport: { width: number; height: number; deviceScaleFactor: number }
  environment: { browser: string; browserVersion?: string | null; nodeVersion?: string | null; os?: string | null; arch?: string | null; network: string; resources: string; animations: string; fontFamily: string | null; viewport?: { width: number; height: number }; deviceScaleFactor?: number; screenshotWait?: string }
  requiredRuntimeChannels: string[]
  lossBudget: Record<string, any>
  provenance: Record<string, any>
  generatedAt?: string
}
export function createBenchmarkManifest(input: Record<string, any>): UiIrBenchmarkManifest
export function validateBenchmarkManifest(manifest: unknown): { valid: boolean; issues: string[] }
export interface UiIrEvidenceRun {
  version: string
  kind: "ui-ir-evidence-run"
  caseId: string
  family: string
  target: string
  status: "pass" | "fail" | "inconclusive"
  declarationVerdict: "pass" | "fail" | "unavailable" | "unknown"
  artifactVerdict: "pass" | "fail" | "unavailable" | "unknown"
  runtimeVerdict: Record<string, any>
  channels: Record<string, "retained" | "lost" | "unknown" | "unobserved" | "unavailable">
  losses: any[]
  criticalLossCount: number
  evidence: {
    source: Record<string, any>
    artifact: Record<string, any>
    runtime: Record<string, any> | null
    workflow?: Record<string, any> | null
    visual?: Record<string, any> | null
    verification?: Record<string, any> | null
    environment?: Record<string, any> | null
  }
  metrics: Record<string, any>
}
export function createEvidenceRun(input: Record<string, any>): UiIrEvidenceRun
export function createMetricVector(input: Record<string, any>): Record<string, any>
export function bootstrapMeanConfidenceInterval(values: number[], options?: { samples?: number; seed?: string; confidence?: number }): { lower: number; upper: number; confidence: number; samples: number } | null
export function aggregateEvidenceRuns(runs: UiIrEvidenceRun[], options?: { bootstrapSamples?: number; seed?: string }): Record<string, any>
export function aggregatePairedEvidenceRuns(runs: UiIrEvidenceRun[], options?: { bootstrapSamples?: number; seed?: string; confidence?: number; ablationChannels?: string[] }): Record<string, any>
export const UI_IR_DATASET_VERSION: string
export const UI_IR_DATASET_SPLITS: readonly string[]
export const UI_IR_DATASET_PRIVACY_STATUSES: readonly string[]
export const UI_IR_DATASET_ELIGIBILITY_STATUSES: readonly string[]
export const UI_IR_FAILURE_CATEGORIES: readonly string[]
export interface UiIrDatasetCase {
  datasetVersion: string
  caseId: string
  family: string
  target: string
  split: 'development' | 'regression' | 'held-out' | string
  sourcePath: string
  expectedArtifactPath: string | null
  expectedWorkflowPath: string | null
  expectedScreenshotPath: string | null
  independentReferencePath?: string | null
  referenceProvenance?: Record<string, any> | null
  activeChannels: string[]
  provenance: Record<string, any>
  license: Record<string, any>
  privacyStatus: 'approved' | 'redacted' | string
  eligibilityStatus: 'eligible' | 'blocked' | string
  baseCaseId?: string | null
  ablationChannel?: string | null
}
export interface UiIrDatasetManifest {
  version: string
  protocolVersion: string
  kind: 'ui-ir-dataset-manifest'
  name: string
  generatedAt: string | null
  cases: UiIrDatasetCase[]
}
export function createDatasetManifest(entries?: Array<Partial<UiIrDatasetCase>>, metadata?: { name?: string; generatedAt?: string }): UiIrDatasetManifest
export function validateDatasetManifest(manifest: unknown): { valid: boolean; issues: string[] }
export function summarizeDatasetEvidence(manifest: UiIrDatasetManifest, runs?: Array<Record<string, any>>, options?: { bootstrapSamples?: number; seed?: string }): Record<string, any>
export function renderDatasetSummaryMarkdown(summary: Record<string, any>): string
export function runDatasetExperiment(manifest: UiIrDatasetManifest, options: { runCase: (entry: UiIrDatasetCase) => Promise<Record<string, any>> | Record<string, any>; bootstrapSamples?: number; seed?: string }): Promise<{ version: string; manifest: UiIrDatasetManifest; runs: Array<Record<string, any>>; excludedCases: string[]; notApplicableCases: string[]; summary: Record<string, any>; markdown: string }>
export interface UiIrIndependentReference {
  kind: 'ui-ir-independent-web-reference'
  version: string
  caseId: string
  family: string
  target: 'web'
  referenceSource: string
  oracleMethod: string
  generatorVersion: string
  screenshotDigest: string
  expectedSemanticObservations: Record<string, any>
  provenance: Record<string, any>
  license: Record<string, any>
  privacyStatus: 'approved' | 'redacted'
  [key: string]: any
}
export function createIndependentReference(input: Record<string, any>): UiIrIndependentReference
export function validateIndependentReference(reference: unknown): { valid: boolean; issues: string[] }
export const WEB_MUTATION_KINDS: readonly string[]
export function applyWebMutation(artifact: string, mutation: Record<string, any>): { artifact: string; mutation: Record<string, any> }
export function evaluateMutationDetection(input: { mutation: Record<string, any>; result: Record<string, any> }): { detected: boolean; falsePass: boolean; falseFail: boolean; notApplicable?: boolean; expectedChannel: string }
export function runMutationBattery(input: { cases: Array<Record<string, any>>; mutations: Array<Record<string, any>>; runCase: (input: Record<string, any>) => Promise<Record<string, any>> | Record<string, any>; bootstrapSamples?: number; seed?: string; confidence?: number }): Promise<Record<string, any>>
export const UI_IR_NATIVE_EVIDENCE_VERSION: string
export const NATIVE_UI_IR_TARGETS: readonly string[]
export function compareNativeSemanticTree(actual: unknown, expected: unknown): Record<string, any>
export function compareNativeScreenshot(actual: Uint8Array | Buffer | null, expected: Uint8Array | Buffer | null, options?: { threshold?: number; regions?: Array<Record<string, any>> }): Record<string, any>
export type NativeEvidenceStatus = "pass" | "fail" | "unavailable"
export type NativeEvidenceChannel = "compile" | "runtime" | "semanticTree" | "screenshot"
export interface NativeEvidenceObservation {
  version: string
  target: string
  mode: "native-runtime"
  status: NativeEvidenceStatus
  targetSpecificRuntimeRetained: boolean
  channels: Record<NativeEvidenceChannel, NativeEvidenceStatus>
  losses: Array<Record<string, any>>
  evidence: Record<string, any>
  [key: string]: any
}
export function createNativeEvidenceObservation(target: string, channels?: Record<string, string>, options?: { strict?: boolean; semanticComparison?: Record<string, any>; visualComparison?: Record<string, any>; behaviorFixture?: Record<string, any> }): {
  version: string
  target: string
  mode: "native-runtime"
  status: "pass" | "fail" | "unavailable"
  targetSpecificRuntimeRetained: boolean
  channels: Record<string, "pass" | "fail" | "unavailable">
  losses: Array<Record<string, any>>
  evidence: Record<string, any>
}
export function createNativeEvidenceRun(
  manifest: Record<string, any>,
  observation: NativeEvidenceObservation,
  options?: { declarationVerdict?: string; artifactVerdict?: string },
): Record<string, any>
export function createNativeMetricVector(
  evidenceRun: Record<string, any>,
  observation: NativeEvidenceObservation,
): Record<string, any>
export function verifyUiIrProjection(
  document: UiIrDocument,
  artifact: string,
  target: UiIrProjectionTarget,
  options?: {
    caseId?: string
    capabilityMatrix?: Record<string, string[]>
    semanticScorer?: (args: any) => Promise<{ score: number; observation?: string }> | { score: number; observation?: string }
  },
): Promise<UiIrProjectionReport>

export interface UiIrRuntimeObservation {
  status?: 'pass' | 'fail' | 'unavailable'
  reason?: string
  channels?: Record<string, 'pass' | 'fail' | 'unavailable' | { status: string; reason?: string }>
  [key: string]: any
}

export interface UiIrVerificationReportV1 {
  version: string
  target: string
  declarationVerdict: 'pass' | 'fail'
  artifactVerdict: 'pass' | 'fail'
  runtimeVerdict: { status: 'pass' | 'fail' | 'unavailable'; reason?: string; channels: Record<string, any> }
  evidenceStatus: 'complete' | 'partial' | 'invalid'
  channels: Record<string, { status: 'retained' | 'lost' | 'unknown' | 'unobserved'; evidence: UiIrEvidenceEntry[] }>
  losses: Array<UiIrLossRecord & { allowed?: boolean }>
  criticalLossCount: number
  verdict: 'pass' | 'fail' | 'inconclusive'
}

export function verifyUiIrProjectionV1(
  spec: {
    document: UiIrDocument
    target: string
    projection: UiIrEvidenceProjection
    observation?: UiIrRuntimeObservation
  },
  options?: { requiredRuntimeChannels?: string[] },
): Promise<UiIrVerificationReportV1>

export interface UiIrChannelSummary {
  intent: any
  structure: { rootId: string | null; nodeCount: number; relationships: Array<{ parentId: string; childIds: string[] }> }
  tokens: string[]
  content: string[]
  assets: Array<{ assetKind?: string; source?: string }>
  behavior: { states: any[]; events: any[]; transitions: any[]; bindings: any[] }
  provenance: Record<string, any> | null
  lossBudget: Record<string, any>
}

export type UiIrChannelName =
  | 'structure'
  | 'tokens'
  | 'content'
  | 'assets'
  | 'state'
  | 'events'
  | 'transitions'
  | 'bindings'
  | 'provenance'
  | 'lossBudget'

export function extractUiIrFromCode(artifact: string, target: UiIrProjectionTarget, options?: { name?: string }): UiIrDocument
export function summarizeUiIrChannels(document: UiIrDocument): UiIrChannelSummary
export function roundTripUiIr(document: UiIrDocument, target: UiIrProjectionTarget, options?: { name?: string; projectedCode?: string }): Promise<{
  target: string
  artifact: string
  extractedDocument: UiIrDocument
  sourceChannels: UiIrChannelSummary
  extractedChannels: UiIrChannelSummary
  delta: { missingChannels: UiIrChannelName[] }
  lossless: boolean
}>

export interface UiIrRoundTripChannelDelta {
  status: 'retained' | 'lost' | 'unknown' | 'unobserved'
  active: boolean
  source: any
  extracted: any
  allowed: boolean
  reason: string | null
}

export interface UiIrRoundTripResultV1 {
  target: string
  artifact: string
  evidenceMap: UiIrEvidenceMap
  extractedDocument: UiIrDocument
  sourceChannels: Record<string, any>
  extractedChannels: Record<string, any>
  channelDelta: Record<string, UiIrRoundTripChannelDelta> & { missingChannels: string[]; changedChannels: string[] }
  verification: UiIrVerificationReportV1
  equivalence: 'lossless' | 'partial' | 'inconclusive' | 'failed'
}

export function roundTripUiIrV1(
  document: UiIrDocument,
  target: UiIrProjectionTarget,
  options?: {
    name?: string
    projectedCode?: string
    capabilityContract?: UiIrCapabilityContract | Record<string, any>
    observation?: UiIrRuntimeObservation
    requiredRuntimeChannels?: string[]
    traceable?: boolean
  },
): Promise<UiIrRoundTripResultV1>

export const UI_IR_VALIDATION_VERSION: string
export const DEFAULT_CAPABILITY_MATRIX: Record<string, string[]>

export interface UiIrLossRecord {
  path: string
  field: string
  reason: string
  fallback: string
  severity: 'critical' | 'warn' | 'info'
  target?: string
}

export interface UiIrTheoryDelta {
  category: string
  occurrences: number
  status: 'needs-revision' | 'theory-gap'
  revisionRequired: boolean
  assumption: string
  prediction: string
  observation: string
  rootCause: string
  nextRevision: string
  caseIds?: string[]
}

export interface UiIrResearchEvidence {
  reportVersion: string | null
  verdict: 'pass' | 'fail' | null
  caseId: string | null
  target: string | null
  overallScore: number | null
  structuralScore: number | null
  semanticScore: number | null
  semanticMethod: 'model' | 'deterministic-fallback' | null
  criticalLossCount: number | null
  losses: Array<{ field: string; path: string; reason: string; severity: string }>
  capabilitySnapshot?: {
    source: Record<string, boolean>
    target: Record<string, boolean>
    retained: Record<string, boolean | null>
    missing: string[]
  } | null
  metrics: Record<string, any>
}

export interface UiIrResearchNote {
  version: string
  date: string
  caseId: string
  target: string
  category: string
  claim: string
  problem: string
  hypothesis: string
  experiment: string
  observation: string
  conclusion: string
  evidence: UiIrResearchEvidence
  counterexample: string
  revision: string
  paperHint: string
  patentHint: string
  copyrightHint: string
  theoryDelta: UiIrTheoryDelta | null
}

export interface UiIrResearchBundle {
  version: string
  generatedAt: string
  notes: UiIrResearchNote[]
  gaps: UiIrTheoryDelta[]
  capabilityBoundary?: Array<{ field: string; count: number }>
  baselineComparisons?: Array<{ family: string; comparison: UiIrBaselineComparison }>
  publication?: UiIrPublicationDrafts
  markdown: string
}

export interface UiIrPublicationDraft {
  kind: 'paper-draft' | 'patent-draft' | 'copyright-draft'
  title: string
  filename: string
  markdown: string
}

export interface UiIrPublicationDrafts {
  paper: UiIrPublicationDraft
  patent: UiIrPublicationDraft
  copyright: UiIrPublicationDraft
}

export function createPublicationDraftsFromBundle(bundle: UiIrResearchBundle): UiIrPublicationDrafts

export interface UiIrValidationReport {
  version: string
  caseId: string
  platform: string
  verdict: 'pass' | 'fail'
  overallScore: number
  structuralScore: number
  semanticScore: number
  semanticMethod: 'model' | 'deterministic-fallback'
  criticalLossCount: number
  losses: UiIrLossRecord[]
  capabilitySnapshot?: {
    source: Record<string, boolean>
    target: Record<string, boolean>
    retained: Record<string, boolean | null>
    missing: string[]
  }
  metrics: Record<string, any>
  semanticObservation: string | null
  theoryDelta: UiIrTheoryDelta | null
  researchNote?: UiIrResearchNote | null
}

export function validateUiIrCase(
  caseSpec: {
    caseId?: string
    platform?: string
    sourceDoc: UiIrDocument
    projectedCode: string
    capabilityMatrix?: Record<string, string[]>
  },
  options?: {
    semanticScorer?: (args: {
      caseId?: string
      platform?: string
      sourceDoc: UiIrDocument
      projectedCode: string
    }) => Promise<{ score: number; observation?: string }> | { score: number; observation?: string }
    capabilityMatrix?: Record<string, string[]>
  }
): Promise<UiIrValidationReport>

export function runUiIrBenchmark(
  cases: Array<{
    caseId?: string
    platform?: string
    sourceDoc: UiIrDocument
    projectedCode: string
    capabilityMatrix?: Record<string, string[]>
  }>,
  options?: {
    semanticScorer?: (args: {
      caseId?: string
      platform?: string
      sourceDoc: UiIrDocument
      projectedCode: string
    }) => Promise<{ score: number; observation?: string }> | { score: number; observation?: string }
    capabilityMatrix?: Record<string, string[]>
  }
): Promise<{
  version: string
  averageScore: number
  passCount: number
  failCount: number
  revisionRequired: boolean
  reports: UiIrValidationReport[]
  theoryDeltas: UiIrTheoryDelta[]
  research: UiIrResearchBundle
}>

export function buildTheoryDelta(report: UiIrValidationReport): UiIrTheoryDelta | null

export function createResearchNoteFromReport(
  report: UiIrValidationReport,
  options?: { date?: string; generatedAt?: string; now?: string | number | Date }
): UiIrResearchNote | null

export function renderResearchNoteMarkdown(note: UiIrResearchNote | null | undefined): string

export function createResearchBundleFromBenchmark(
  summary: { reports: UiIrValidationReport[]; theoryDeltas: UiIrTheoryDelta[] },
  options?: {
    date?: string
    generatedAt?: string
    now?: string | number | Date
    baselineComparisons?: Array<{ family: string; comparison: UiIrBaselineComparison }>
  }
): UiIrResearchBundle

export function renderResearchBundleMarkdown(bundle: UiIrResearchBundle | null | undefined): string

export const UI_IR_RESEARCH_EXPORT_VERSION: string
export const UI_IR_RESEARCH_VERSION: string

export interface UiIrResearchExportFile {
  kind: 'validation-report' | 'research-note' | 'research-bundle' | 'paper-draft' | 'patent-draft' | 'copyright-draft'
  filename: string
  mime: string
  text: string
}

export interface UiIrResearchExportPack {
  version: string
  caseId: string
  platform: string
  projectedCode: string
  report: UiIrValidationReport
  researchNote: UiIrResearchNote | null
  researchBundle: UiIrResearchBundle
  files: UiIrResearchExportFile[]
}

export function buildResearchExportPack(
  screen: any,
  tokens: Record<string, any>,
  options?: {
    platform?: 'compose' | 'swiftui' | 'flutter' | 'web' | string
    caseId?: string
    sourceUiMdPath?: string
    provenance?: Record<string, any>
    lossBudget?: Record<string, any>
    capabilityMatrix?: Record<string, string[]>
    states?: any[]
    events?: any[]
    transitions?: any[]
    bindings?: any[]
    extensions?: Record<string, any>
    projectedCode?: string
    semanticScorer?: (args: {
      caseId?: string
      platform?: string
      sourceDoc: UiIrDocument
      projectedCode: string
    }) => Promise<{ score: number; observation?: string }> | { score: number; observation?: string }
  }
): Promise<UiIrResearchExportPack>

export function cloneResearchExportPack(pack: UiIrResearchExportPack): UiIrResearchExportPack

export const UI_IR_STANDARD_BENCHMARK_VERSION: string
export const UI_IR_STANDARD_BENCHMARK_FAMILIES: readonly string[]
export const UI_IR_STANDARD_BENCHMARK_PLATFORMS: readonly string[]
export const UI_IR_ABLATION_CHANNELS: readonly string[]

export interface UiIrBaselineVariant {
  id: 'screenshot-only' | 'structure-only-ir' | 'token-only-export' | 'ui-ir-full-channel' | string
  supportedChannels: string[]
  activeChannels: string[]
  retainedChannels: string[]
  missingChannels: string[]
  coverage: number
  limitations: string
}

export interface UiIrBaselineComparison {
  version: string
  scope: 'schema-level semantic channel coverage'
  activeChannels: string[]
  variants: UiIrBaselineVariant[]
}

export interface UiIrStandardBenchmarkCase {
  caseId: string
  family: 'static-page' | 'reusable-card' | 'interactive-form'
  platform: 'compose' | 'swiftui' | 'flutter' | 'web'
  sourceDoc: UiIrDocument
  projectedCode: string
}

export interface UiIrWebResearchCase extends UiIrStandardBenchmarkCase {
  baseCaseId: string
  variant: 'baseline' | 'long-copy' | 'asset-density' | 'accessibility' | string
  split: 'development' | 'regression' | 'held-out' | string
  activeChannels: string[]
  sourcePath: string
  expectedArtifactPath: string
  expectedWorkflowPath: string
  expectedScreenshotPath: string
  provenance: Record<string, any>
  license: Record<string, any>
  privacyStatus: 'approved' | 'redacted' | string
  eligibilityStatus: 'eligible' | 'blocked' | string
}

export function createWebResearchCases(tokens?: Record<string, any>): UiIrWebResearchCase[]
export function createWebResearchAblationCases(tokens?: Record<string, any>): Array<UiIrWebResearchCase & { ablationChannel: string }>
export function createWebResearchDatasetManifest(options?: { tokens?: Record<string, any>; stitchEntries?: Array<Partial<UiIrDatasetCase>>; generatedAt?: string }): UiIrDatasetManifest

export function createStandardUiIrBenchmarkCases(tokens?: Record<string, any>): UiIrStandardBenchmarkCase[]
export function createStandardUiIrAblationCases(tokens?: Record<string, any>): Array<UiIrStandardBenchmarkCase & { baseCaseId: string; ablationChannel: string; activeChannels: string[] }>

export function createUiIrBaselineComparison(document: UiIrDocument): UiIrBaselineComparison

export function runStandardUiIrBenchmark(
  tokens?: Record<string, any>,
  options?: {
    semanticScorer?: (args: {
      caseId?: string
      platform?: string
      sourceDoc: UiIrDocument
      projectedCode: string
    }) => Promise<{ score: number; observation?: string }> | { score: number; observation?: string }
    capabilityMatrix?: Record<string, string[]>
    date?: string
    generatedAt?: string
    now?: string | number | Date
    workflows?: Record<string, any>
    requiredRuntimeChannels?: Record<string, string[]>
  }
): Promise<{
  version: string
  averageScore: number
  passCount: number
  failCount: number
  revisionRequired: boolean
  reports: UiIrValidationReport[]
  theoryDeltas: UiIrTheoryDelta[]
  research: UiIrResearchBundle
  cases: UiIrStandardBenchmarkCase[]
  benchmark: {
    version: string
    familyCount: number
    platformCount: number
    caseCount: number
    families: string[]
    platforms: string[]
  }
  baselineComparisons: Array<{ family: string; comparison: UiIrBaselineComparison }>
  datasetManifest: UiIrDatasetManifest
  manifests: UiIrBenchmarkManifest[]
  ablationCases: Array<UiIrStandardBenchmarkCase & { baseCaseId: string; ablationChannel: string; activeChannels: string[] }>
  ablationManifests: UiIrBenchmarkManifest[]
}>

export interface UiIrResearchArchiveFile {
  kind: string
  filename: string
  mime: string
  path: string
}

export interface UiIrResearchArchiveResult {
  directory: string
  manifestPath: string
  manifest: {
    version: string
    caseId: string
    platform: string
    generatedAt: string | null
    researchVersion: string | null
    reportVersion: string | null
    files: UiIrResearchArchiveFile[]
  }
}

export interface UiIrDesignSection {
  title: string
  text?: string
  do?: string[]
  dont?: string[]
}

export interface UiIrDesignMd {
  kind: 'design-md'
  title: string
  sections: UiIrDesignSection[]
  raw: string
}

export interface UiIrImportInput {
  source?: string
  kind?: string
  version?: string
  name?: string
  sourceUiMdPath?: string
  primitives?: readonly string[]
  tokens?: Record<string, any>
  designTokens?: Record<string, any>
  screen?: any
  root?: any
  nodes?: Record<string, any>
  rootId?: string
  canvas?: any
  designMd?: string | { text?: string; content?: string }
  provenance?: Record<string, any>
  lossBudget?: Record<string, any>
  capabilities?: Record<string, any>
  states?: any[]
  events?: any[]
  transitions?: any[]
  bindings?: any[]
  extensions?: Record<string, any>
  [key: string]: any
}

export function normalizeDesignTokens(tokens: Record<string, any>): Record<string, any>
export function normalizeDesignMd(input: string | { text?: string; content?: string }): UiIrDesignMd
export function importUiIrDocument(input: UiIrImportInput): UiIrDocument
