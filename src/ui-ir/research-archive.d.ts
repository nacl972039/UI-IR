import type { UiIrResearchArchiveResult, UiIrResearchExportPack } from './index.js'

export function writeResearchArchive(
  pack: UiIrResearchExportPack,
  options?: { rootDir?: string },
): Promise<UiIrResearchArchiveResult>

export function writeEvidenceArchive(
  pack: {
    manifest: Record<string, any>
    evidenceRun: Record<string, any>
    metrics: Record<string, any>
    environment?: Record<string, any>
    artifacts?: Array<{ filename: string; kind?: string; mime?: string; text?: string; data?: Uint8Array | string; encoding?: string }>
  },
  options?: { rootDir?: string },
): Promise<{ directory: string; manifestPath: string; manifest: Record<string, any> }>
