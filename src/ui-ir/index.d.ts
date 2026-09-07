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
  extensions?: Record<string, any>
}): UiIrDocument

export function serializeUiJson(doc: UiIrDocument): string
export function renderUiMd(doc: UiIrDocument): string
export function validateUiIrDocument(doc: unknown): UiIrValidationResult
export function toLegacyScreen(screen: UiIrNode): any
export function renderComposeKt(doc: UiIrDocument): string
export function renderSwiftUi(doc: UiIrDocument): string
export function renderFlutterDart(doc: UiIrDocument): string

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
  extensions?: Record<string, any>
  [key: string]: any
}

export function normalizeDesignTokens(tokens: Record<string, any>): Record<string, any>
export function normalizeDesignMd(input: string | { text?: string; content?: string }): UiIrDesignMd
export function importUiIrDocument(input: UiIrImportInput): UiIrDocument
