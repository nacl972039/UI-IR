export const UI_IR_VERSION: string
export const CORE_PRIMITIVES: readonly string[]
export const UI_IR_ABLATION_CHANNELS: readonly string[]
export const UI_IR_RESEARCH_PROTOCOL_VERSION: string
export const UI_IR_SEMANTIC_CHANNELS: readonly string[]
export function canonicalJson(value: unknown): string
export function fnv1a32(value: unknown): string
export function createBenchmarkManifest(input: Record<string, any>): Record<string, any>
export function validateBenchmarkManifest(manifest: unknown): { valid: boolean; issues: string[] }
export function createEvidenceRun(input: Record<string, any>): Record<string, any>
export function createMetricVector(input: Record<string, any>): Record<string, any>
export function projectUiIrWithEvidence(document: Record<string, any>, target: string, options?: { capabilityContract?: Record<string, any>; traceable?: boolean; runtime?: 'none' | 'workflow' }): Record<string, any>
export interface UiIrIndependentReference { kind: 'ui-ir-independent-web-reference'; version: string; caseId: string; family: string; target: 'web'; referenceSource: string; oracleMethod: string; generatorVersion: string; screenshotDigest: string; expectedSemanticObservations: Record<string, any>; provenance: Record<string, any>; license: Record<string, any>; privacyStatus: 'approved' | 'redacted'; [key: string]: any }
export function createIndependentReference(input: Record<string, any>): UiIrIndependentReference
export function validateIndependentReference(reference: unknown): { valid: boolean; issues: string[] }
export const WEB_MUTATION_KINDS: readonly string[]
export function applyWebMutation(artifact: string, mutation: Record<string, any>): { artifact: string; mutation: Record<string, any> }
export function evaluateMutationDetection(input: { mutation: Record<string, any>; result: Record<string, any> }): { detected: boolean; falsePass: boolean; falseFail: boolean; notApplicable?: boolean; expectedChannel: string }
export function runMutationBattery(input: { cases: Array<Record<string, any>>; mutations: Array<Record<string, any>>; runCase: (input: Record<string, any>) => Promise<Record<string, any>> | Record<string, any>; bootstrapSamples?: number; seed?: string; confidence?: number }): Promise<Record<string, any>>
export function bootstrapMeanConfidenceInterval(values: number[], options?: Record<string, any>): Record<string, any> | null
export function aggregateEvidenceRuns(runs: Array<Record<string, any>>, options?: Record<string, any>): Record<string, any>
export function aggregatePairedEvidenceRuns(runs: Array<Record<string, any>>, options?: { bootstrapSamples?: number; seed?: string; confidence?: number; ablationChannels?: string[] }): Record<string, any>
export const UI_IR_DATASET_VERSION: string
export const UI_IR_DATASET_SPLITS: readonly string[]
export const UI_IR_DATASET_PRIVACY_STATUSES: readonly string[]
export const UI_IR_DATASET_ELIGIBILITY_STATUSES: readonly string[]
export const UI_IR_FAILURE_CATEGORIES: readonly string[]
export function createDatasetManifest(entries?: Array<Record<string, any>>, metadata?: Record<string, any>): Record<string, any>
export function validateDatasetManifest(manifest: unknown): { valid: boolean; issues: string[] }
export function summarizeDatasetEvidence(manifest: Record<string, any>, runs?: Array<Record<string, any>>, options?: Record<string, any>): Record<string, any>
export function renderDatasetSummaryMarkdown(summary: Record<string, any>): string
export function runDatasetExperiment(manifest: Record<string, any>, options: { runCase: (entry: Record<string, any>) => Promise<Record<string, any>> | Record<string, any>; [key: string]: any }): Promise<Record<string, any>>

export interface UiIrWebResearchCase {
  caseId: string
  baseCaseId: string
  family: string
  platform: 'web'
  variant: string
  split: 'development' | 'regression' | 'held-out' | string
  sourceDoc: Record<string, any>
  projectedCode: string
  activeChannels: string[]
  sourcePath: string
  expectedArtifactPath: string
  expectedWorkflowPath: string
  expectedScreenshotPath: string
  provenance: Record<string, any>
  license: Record<string, any>
  privacyStatus: string
  eligibilityStatus: 'eligible' | 'blocked' | string
}
export function createWebResearchCases(tokens?: Record<string, any>): UiIrWebResearchCase[]
export function createWebResearchAblationCases(tokens?: Record<string, any>): Array<UiIrWebResearchCase & { ablationChannel: string }>
export function createWebResearchDatasetManifest(options?: Record<string, any>): Record<string, any>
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

export interface UiIrDocument {
  version: string
  kind: 'ui-ir'
  name: string
  sourceUiMdPath: string
  primitives: readonly string[]
  tokens: Record<string, any>
  screen: UiIrNode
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
}): UiIrDocument

export function serializeUiJson(doc: UiIrDocument): string
export function renderUiMd(doc: UiIrDocument): string
export function validateUiIrDocument(doc: unknown): UiIrValidationResult
export function toLegacyScreen(screen: UiIrNode): any
export function renderComposeKt(doc: UiIrDocument): string
export function renderSwiftUi(doc: UiIrDocument): string
export function renderFlutterDart(doc: UiIrDocument): string
export function renderWebHtml(doc: UiIrDocument): string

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

export function createStandardUiIrBenchmarkCases(tokens?: Record<string, any>): UiIrStandardBenchmarkCase[]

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
  manifests?: Array<Record<string, any>>
  ablationCases?: Array<Record<string, any>>
  ablationManifests?: Array<Record<string, any>>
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
