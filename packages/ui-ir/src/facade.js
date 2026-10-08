import { importUiIrDocument } from "./importers.js"
import { validateUiIrCase } from "./validation.js"
import { projectUiIr } from "./projectors.js"
export { verifyUiIrProjectionV1, UI_IR_VALIDATION_V1_VERSION } from "./validation-v1.js"

export function normalizeUiInput(input) {
  return importUiIrDocument(input)
}

export async function verifyUiIrProjection(document, artifact, target, options = {}) {
  const platform = String(target || "")
  const report = await validateUiIrCase({
    caseId: options.caseId || "ui-ir-projection",
    platform,
    sourceDoc: document,
    projectedCode: artifact,
    capabilityMatrix: options.capabilityMatrix,
  }, options)
  return {
    ...report,
    runtime: {
      status: "unavailable",
      reason: "native compilation, device runtime, and screenshot diff are not configured in this package",
    },
  }
}

export { projectUiIr }
