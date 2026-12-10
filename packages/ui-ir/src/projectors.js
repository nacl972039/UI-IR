import { renderComposeKt, renderFlutterDart, renderSwiftUi } from "./core.js"
import { renderTraceableWebHtml, renderWebHtml } from "./research-export.js"

const PROJECTORS = Object.freeze({
  compose: renderComposeKt,
  swiftui: renderSwiftUi,
  flutter: renderFlutterDart,
  web: renderWebHtml,
})

export function projectUiIr(document, target) {
  const platform = String(target || "")
  const projector = PROJECTORS[platform]
  if (!projector) throw new Error("unsupported target: " + platform)
  return projector(document)
}

export { renderTraceableWebHtml, renderWebHtml }
