export interface UiIrWebWorkflowStep {
  id: string
  action: "click" | "fill" | "select" | "focus" | "blur"
  target: {
    uiIrId?: string
    selector?: string
  }
  value?: string
  timeoutMs?: number
}

export interface UiIrWebWorkflowAssertion {
  id: string
  afterStep?: string
  channel: "structure" | "content" | "assets" | "state" | "events" | "transitions" | "bindings"
  path: string
  expected: unknown
}

export interface UiIrWebWorkflowSpec {
  initialState?: Record<string, unknown>
  steps: UiIrWebWorkflowStep[]
  assertions: UiIrWebWorkflowAssertion[]
  screenshots?: Array<{
    id: string
    afterStep?: string
  }>
}

export interface UiIrWebWorkflowObservation {
  version: "1"
  target: "web"
  mode: "browser-workflow"
  scope: "traceable-runtime"
  status: "pass" | "fail" | "unavailable"
  channels: Record<"structure" | "content" | "assets" | "state" | "events" | "transitions" | "bindings", "pass" | "fail" | "unavailable">
  scenarios: Array<{
    status: "pass" | "fail" | "unavailable"
    steps: Array<Record<string, unknown>>
    assertions: Array<Record<string, unknown>>
    losses: Array<Record<string, unknown>>
  }>
  screenshots: Array<Record<string, unknown>>
  losses: Array<Record<string, unknown>>
  evidence: Record<string, unknown>
}

export interface UiIrWorkflowRunOptions {
  headless?: boolean
  browserExecutablePath?: string
  actionTimeoutMs?: number
  assertionTimeoutMs?: number
  screenshotDir?: string
  viewport?: { width?: number; height?: number }
  deviceScaleFactor?: number
  fullPage?: boolean
  fontFamily?: string
}

export function buildWebRuntimeDescriptor(document?: Record<string, unknown>): {
  version: string
  target: string
  supportedActions: string[]
  behaviorChannels: string[]
  behaviorDigest: string
}

export function buildWebRuntimeHook(document?: Record<string, unknown>): string

export function runUiIrWebWorkflow(
  artifact: string,
  workflow: UiIrWebWorkflowSpec,
  options?: UiIrWorkflowRunOptions
): Promise<UiIrWebWorkflowObservation>

export function adaptUiIrWebWorkflowObservation(
  observation: UiIrWebWorkflowObservation
): {
  status: "pass" | "fail" | "unavailable"
  reason: string | null
  channels: Record<"structure" | "content" | "assets" | "state" | "events" | "transitions" | "bindings", "pass" | "fail" | "unavailable">
  mode: string
  scope: string
  losses: Array<Record<string, unknown>>
  evidence: Record<string, unknown>
  scenarios: Array<Record<string, unknown>>
  screenshots: Array<Record<string, unknown>>
}
