import type { UiIrRuntimeObservation, UiIrTraceManifest } from "./index.js"

export type UiIrWebRuntimeStatus = "pass" | "fail" | "unavailable"
export type UiIrWebRuntimeChannel = "structure" | "content" | "assets"

export interface UiIrWebRuntimeLoss {
  path: string
  field: string
  reason: string
  status: "lost" | "unknown" | "unobserved"
  severity: "error" | "warn" | "info"
  allowed: boolean
  source: "ui-ir-web-runtime"
}

export interface UiIrWebRuntimeResult {
  version: "0.2"
  target: "web"
  mode: "dom-simulation"
  scope: "traceable-visible-dom"
  status: UiIrWebRuntimeStatus
  verdict: "pass" | "fail"
  runtimeValid: boolean
  channels: Record<UiIrWebRuntimeChannel, "pass" | "fail" | "unknown" | "unavailable"> & { runtimeErrors: "unavailable" | "pass" | "fail"; runtimeResourceErrors: "unavailable" | "pass" | "fail" }
  losses: UiIrWebRuntimeLoss[]
  errors?: Record<string, { status: "unavailable" | "pass" | "fail"; reason?: string }>
  evidence: Record<string, unknown>
}

export interface UiIrWebRuntimeObservation extends UiIrRuntimeObservation {
  version: "0.2"
  target: "web"
  mode: "dom-simulation"
  scope: "traceable-visible-dom"
  status: "pass" | "fail" | "unavailable"
  source: "ui-ir-web-runtime"
  channels: Record<string, "pass" | "fail" | "unavailable">
  losses: UiIrWebRuntimeLoss[]
  errors: Record<string, unknown>
}

/** Node-only static DOM simulation. Does not execute scripts, load resources, or measure browser layout. */
export function verifyUiIrWebRuntime(artifact: string, manifest: string | UiIrTraceManifest): UiIrWebRuntimeResult

/** Convert the raw DOM result to the V1 runtime observation contract. */
export function adaptUiIrWebRuntimeObservation(raw: unknown): UiIrWebRuntimeObservation
