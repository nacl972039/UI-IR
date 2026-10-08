export const UI_IR_WEB_VISUAL_PROTOCOL_VERSION: string

export interface UiIrWebVisualConfig {
  version: string
  viewport: { width: number; height: number }
  deviceScaleFactor: number
  browser: string
  browserVersion?: string | null
  network: string
  resources: string
  animations: string
  fontFamily: string | null
  threshold: number
  fullPage: boolean
}

export function createWebVisualConfig(options?: Record<string, any>): UiIrWebVisualConfig
export function comparePngBuffers(actual: Uint8Array, expected: Uint8Array, options?: { threshold?: number; regions?: Array<{ id?: string; x: number; y: number; width: number; height: number }> }): Record<string, any>
export function captureWebScreenshot(artifact: string, options?: Record<string, any>): Promise<Record<string, any>>
export function runUiIrWebVisualCheck(artifact: string, expectedPng?: Uint8Array | null, options?: Record<string, any>): Promise<Record<string, any>>
