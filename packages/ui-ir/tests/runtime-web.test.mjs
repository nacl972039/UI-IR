import test from "node:test"
import assert from "node:assert/strict"
import { createUiIrDocument, createUiIrTraceManifest } from "../src/index.js"
import { adaptUiIrWebRuntimeObservation, verifyUiIrWebRuntime } from "../src/runtime-web.js"

const source = createUiIrDocument({
  name: "runtime-web-demo",
  screen: {
    id: "root",
    type: "List",
    children: [
      { id: "title", type: "Text", props: { content: "Hello runtime" } },
      { id: "hero", type: "Image", props: { src: "asset://hero.png" } },
    ],
  },
  tokens: { color: { bg: { $value: "#fff" } } },
})

const manifest = createUiIrTraceManifest(source, "web")

function artifactForBody(body) {
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"/><script type="application/ui-ir+json" data-ui-ir-manifest="0.1">' + JSON.stringify(manifest) + '</script></head><body>' + body + '</body></html>'
}

const normalBody = '<div data-ui-ir-id="root" data-ui-ir-kind="Screen"><div data-ui-ir-id="title" data-ui-ir-kind="Content">Hello runtime</div><div data-ui-ir-id="hero" data-ui-ir-kind="Asset"><img src="asset://hero.png"/></div></div>'

test("Web runtime verifier reports runtime loss for missing declared node", () => {
  const result = verifyUiIrWebRuntime(artifactForBody(normalBody.replace('data-ui-ir-id="title"', 'data-ui-ir-id="missing"')), manifest)
  assert.equal(result.target, "web")
  assert.equal(result.status, "fail")
  assert.equal(result.verdict, "fail")
  assert.ok(result.losses.some((loss) => loss.path === "runtime.title" && loss.field === "structure"))
})

test("Web runtime verifier reports runtime loss for mismatched visible text", () => {
  const result = verifyUiIrWebRuntime(artifactForBody(normalBody.replace("Hello runtime", "Changed runtime")), manifest)
  assert.ok(result.losses.some((loss) => loss.path === "runtime.title.text" && loss.field === "content"))
})

test("Web runtime verifier reports runtime asset loss for mismatched image source", () => {
  const result = verifyUiIrWebRuntime(artifactForBody(normalBody.replace("asset://hero.png", "asset://other.png")), manifest)
  assert.ok(result.losses.some((loss) => loss.path === "runtime.hero.source" && loss.field === "assets"))
})

test("Web runtime verifier checks image sources inside traceable wrapper nodes", () => {
  const result = verifyUiIrWebRuntime(artifactForBody(normalBody), manifest)
  assert.equal(result.status, "pass")
  assert.equal(result.channels.structure, "pass")
  assert.equal(result.channels.content, "pass")
  assert.equal(result.channels.assets, "pass")
  assert.equal(result.losses.length, 0)
})

test("Web runtime verifier reports wrapper image source mismatch", () => {
  const result = verifyUiIrWebRuntime(artifactForBody(normalBody.replace("asset://hero.png", "asset://other.png")), manifest)
  assert.equal(result.channels.assets, "fail")
  assert.ok(result.losses.some((loss) => loss.path === "runtime.hero.source" && loss.field === "assets"))
})

test("Web runtime verifier reports undeclared runtime nodes", () => {
  const result = verifyUiIrWebRuntime(artifactForBody(normalBody + '<div data-ui-ir-id="injected" data-ui-ir-kind="Content">Injected</div>'), manifest)
  assert.ok(result.losses.some((loss) => loss.path === "runtime.injected" && loss.field === "structure"))
})

test("Web runtime verifier treats duplicate markers as an isolated structure failure", () => {
  const result = verifyUiIrWebRuntime(artifactForBody(normalBody + '<div data-ui-ir-id="title" data-ui-ir-kind="Content">Hello</div>'), manifest)
  assert.equal(result.channels.structure, "fail")
  assert.ok(result.losses.some((loss) => loss.path === "runtime.title" && loss.field === "structure" && /duplicate/.test(loss.reason)))
  assert.equal(result.losses.filter((loss) => loss.field === "structure").length, 1)
})

test("Web runtime verifier leaves slot descendants outside visible runtime scope", () => {
  const slotSource = createUiIrDocument({
    name: "runtime-slot",
    screen: { id: "root", type: "Card", children: [], slots: { footer: [{ id: "footer", type: "Text", props: { content: "Footer" } }] } },
  })
  const slotManifest = createUiIrTraceManifest(slotSource, "web")
  const body = '<div data-ui-ir-id="root" data-ui-ir-kind="Screen"></div>'
  const result = verifyUiIrWebRuntime(artifactForBody(body), slotManifest)
  assert.equal(result.losses.some((loss) => loss.path.includes("footer")), false)
  assert.equal(result.scope, "traceable-visible-dom")
})

test("Web runtime verifier reports failed verdict when manifest document is missing", () => {
  const result = verifyUiIrWebRuntime("<html></html>", {})
  assert.equal(result.verdict, "fail")
  assert.ok(result.losses.some((loss) => loss.path === "runtime.manifest" && loss.field === "manifest"))
})

test("Web runtime verifier rejects an evidence map passed as a trace manifest", () => {
  const result = verifyUiIrWebRuntime(artifactForBody(normalBody), { version: "1", target: "web", entries: [] })
  assert.equal(result.status, "fail")
  assert.ok(result.losses.some((loss) => loss.field === "manifest"))
})

test("Web runtime verifier uses static DOM simulation without executing scripts", () => {
  const artifact = artifactForBody(normalBody + '<script>throw new Error("should not execute")</script>')
  const result = verifyUiIrWebRuntime(artifact, manifest)
  assert.equal(result.mode, "dom-simulation")
  assert.equal(result.status, "pass")
  assert.equal(result.channels.runtimeErrors, "unavailable")
  assert.equal(result.channels.runtimeResourceErrors, "unavailable")
  assert.equal(result.evidence.runtimeErrors[0]?.kind, "runtime-observation")
})

test("Web runtime static simulation marks script and resource channels unavailable", () => {
  const result = verifyUiIrWebRuntime(artifactForBody(normalBody), manifest)
  assert.equal(result.version, "0.2")
  assert.equal(result.channels.runtimeErrors, "unavailable")
  assert.equal(result.channels.runtimeResourceErrors, "unavailable")
})

test("Web runtime observation adapter maps only visible DOM channels", () => {
  const raw = verifyUiIrWebRuntime(artifactForBody(normalBody), manifest)
  const observation = adaptUiIrWebRuntimeObservation(raw)
  assert.equal(observation.mode, "dom-simulation")
  assert.equal(observation.status, "pass")
  assert.equal(observation.scope, "traceable-visible-dom")
  assert.equal(observation.channels.structure, "pass")
  assert.equal(observation.channels.content, "pass")
  assert.equal(observation.channels.assets, "pass")
  assert.equal(observation.channels.state, undefined)
  assert.equal(observation.channels.runtimeErrors, undefined)
  assert.equal(observation.channels.runtimeResourceErrors, undefined)
  assert.equal(observation.errors.runtimeErrors.status, "unavailable")
  assert.equal(observation.errors.runtimeResourceErrors.status, "unavailable")
})

test("Web runtime observation adapter maps raw inconclusive results to unavailable", () => {
  const raw = { version: "0.2", target: "web", mode: "dom-simulation", status: "inconclusive", verdict: "inconclusive", channels: { content: "unknown" }, losses: [] }
  const observation = adaptUiIrWebRuntimeObservation(raw)
  assert.equal(observation.status, "unavailable")
  assert.equal(observation.channels.content, "unavailable")
})

test("Web runtime observation adapter rejects version and mode mismatches", () => {
  const raw = { version: "0.1", target: "web", mode: "browser", status: "pass", channels: { structure: "pass", content: "pass", assets: "pass" } }
  const observation = adaptUiIrWebRuntimeObservation(raw)
  assert.equal(observation.status, "fail")
})
