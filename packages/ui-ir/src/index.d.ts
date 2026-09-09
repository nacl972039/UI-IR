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
export function renderWebHtml(doc: UiIrDocument, options?: { traceable?: boolean }): string
export function renderTraceableWebHtml(doc: UiIrDocument): string

export type UiIrProjectionTarget = 'compose' | 'swiftui' | 'flutter' | 'web'

export interface UiIrRuntimeCheck {
  status: 'unavailable' | 'available'
  reason?: string
}

export interface UiIrProjectionReport extends UiIrValidationReport {
  runtime: UiIrRuntimeCheck
}

export function normalizeUiInput(input: UiIrImportInput): UiIrDocument
export function projectUiIr(document: UiIrDocument, target: UiIrProjectionTarget): string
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
