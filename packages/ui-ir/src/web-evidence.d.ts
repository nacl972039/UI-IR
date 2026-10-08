export interface UiIrWebEvidenceOptions {
  caseId?: string
  family?: string
  capabilityContract?: Record<string, any>
  requiredRuntimeChannels?: string[]
  viewport?: { width?: number; height?: number; deviceScaleFactor?: number }
  deviceScaleFactor?: number
  fontFamily?: string
  expectedPng?: Uint8Array | null
  projectedArtifact?: string
  regions?: Array<{ id?: string; uiIrId?: string; x?: number; y?: number; width?: number; height?: number }>
  threshold?: number
  environment?: Record<string, any>
  browserExecutablePath?: string
  screenshotDir?: string
  [key: string]: any
}

export function runWebEvidenceCase(document: Record<string, any>, workflow: Record<string, any>, options?: UiIrWebEvidenceOptions): Promise<Record<string, any>>
