export const UI_IR_NATIVE_EVIDENCE_VERSION: string
export const NATIVE_UI_IR_TARGETS: readonly string[]
export type NativeEvidenceStatus = "pass" | "fail" | "unavailable"
export type NativeEvidenceChannel = "compile" | "runtime" | "semanticTree" | "screenshot"
export function compareNativeSemanticTree(actual: unknown, expected: unknown): Record<string, any>
export function compareNativeScreenshot(actual: Uint8Array | Buffer | null, expected: Uint8Array | Buffer | null, options?: { threshold?: number; regions?: Array<Record<string, any>> }): Record<string, any>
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
