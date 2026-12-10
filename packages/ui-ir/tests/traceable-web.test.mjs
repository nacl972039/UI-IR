import test from "node:test"
import assert from "node:assert/strict"
import {
  createUiIrDocument,
  extractUiIrFromCode,
  renderTraceableWebHtml,
  roundTripUiIr,
} from "../src/index.js"

test("traceable Web projection emits an explicit UI-IR evidence manifest", async () => {
  const source = createUiIrDocument({
    name: "traceable-web",
    screen: {
      id: "root",
      type: "List",
      children: [
        { id: "title", type: "Text", props: { content: "Traceable" } },
        { id: "hero", type: "Image", props: { src: "asset://hero" } },
      ],
    },
    tokens: { color: { bg: { $value: "#fff" } } },
    states: [{ id: "state:form:loading", kind: "State", value: true }],
    events: [{ id: "event:form:submit", kind: "Event", name: "submit" }],
    transitions: [{ id: "transition:form:submit", kind: "Transition", from: "idle", to: "loading" }],
    bindings: [{ id: "binding:form:value", kind: "Binding", source: "state:form.value", target: "form.value" }],
    provenance: { sourceTool: "trace-test", sourceFormat: "ui-json", normalizedBy: "test" },
  })

  const artifact = renderTraceableWebHtml(source)
  assert.match(artifact, /application\/ui-ir\+json/)
  assert.match(artifact, /data-ui-ir-manifest="0\.1"/)

  const extracted = extractUiIrFromCode(artifact, "web")
  assert.deepEqual(extracted.tokens, source.tokens)
  assert.deepEqual(extracted.states, source.states)
  assert.deepEqual(extracted.events, source.events)
  assert.deepEqual(extracted.transitions, source.transitions)
  assert.deepEqual(extracted.bindings, source.bindings)
  assert.equal(extracted.provenance.sourceTool, "trace-test")
  assert.equal(extracted.extensions.codeExtraction.parser, "ui-ir-trace-manifest-v0.1")

  const result = await roundTripUiIr(source, "web", { projectedCode: artifact })
  assert.deepEqual(result.delta.missingChannels, [])
  assert.equal(result.lossless, true)
})

test("traceable Web extraction records visible evidence tampering", async () => {
  const source = createUiIrDocument({
    name: "traceable-tamper",
    screen: {
      id: "root",
      type: "List",
      children: [{ id: "title", type: "Text", props: { content: "Original" } }],
    },
  })

  const rendered = renderTraceableWebHtml(source)
  const [head, body] = rendered.split("</head>")
  const artifact = head + "</head>" + body.replace(">Original</div>", ">Tampered</div>")
  const extracted = extractUiIrFromCode(artifact, "web")
  const evidenceRecords = extracted.lossBudget.records.filter((record) => record.source === "web-trace")

  assert.ok(evidenceRecords.some((record) => record.path === "screen.title.text"))

  const result = await roundTripUiIr(source, "web", { projectedCode: artifact })
  assert.equal(result.lossless, false)
})

test("traceable Web extraction detects asset source tampering", () => {
  const source = createUiIrDocument({
    name: "traceable-asset-tamper",
    screen: {
      id: "root",
      type: "List",
      children: [{ id: "hero", type: "Image", props: { src: "asset://hero" } }],
    },
  })

  const rendered = renderTraceableWebHtml(source)
  const [head, body] = rendered.split("</head>")
  const artifact = head + "</head>" + body.replace('src="asset://hero"', 'src="asset://tampered"')
  const extracted = extractUiIrFromCode(artifact, "web")
  assert.ok(extracted.lossBudget.records.some((record) => record.path === "screen.hero.source"))
})

test("ordinary Web extraction remains available without a trace manifest", () => {
  const extracted = extractUiIrFromCode('<div class="txt">Legacy</div>', "web")
  assert.equal(extracted.extensions.codeExtraction.parser, "web-marker-v0.1")
  assert.equal(extracted.screen.children[0].text, "Legacy")
})

test("malformed trace manifests become explicit extraction losses", () => {
  const artifact = '<script type="application/ui-ir+json" data-ui-ir-manifest="0.1">{broken</script><div class="txt">Legacy</div>'
  const extracted = extractUiIrFromCode(artifact, "web")
  assert.ok(extracted.lossBudget.records.some((record) => record.source === "web-trace" && record.field === "manifest"))
})

test("traceable Web extraction detects undeclared visible nodes", () => {
  const source = createUiIrDocument({
    name: "traceable-extra-node",
    screen: {
      id: "root",
      type: "List",
      children: [{ id: "title", type: "Text", props: { content: "Original" } }],
    },
  })
  const rendered = renderTraceableWebHtml(source)
  const [head, body] = rendered.split("</head>")
  const artifact = head + "</head>" + body.replace("  </div>\n</body>", '    <div class="txt" data-ui-ir-id="injected" data-ui-ir-kind="Content">Injected</div>\n  </div>\n</body>')
  const extracted = extractUiIrFromCode(artifact, "web")
  assert.ok(extracted.lossBudget.records.some((record) => record.path === "screen.injected" && record.field === "structure"))
})

test("traceable Web projection preserves lowercase generic components as visible semantic nodes", () => {
  const source = {
    version: "0.1",
    kind: "ui-ir",
    name: "lowercase-projector-fixture",
    screen: {
      id: "root",
      kind: "Screen",
      children: [{
        id: "form-container",
        kind: "Component",
        component: "container",
        props: {},
        children: [
          {
            id: "form-title",
            kind: "Component",
            component: "text",
            text: "Account form",
            props: { content: "Account form" },
            children: [],
          },
          {
            id: "form-email",
            kind: "Component",
            component: "input",
            props: { placeholder: "Email" },
            accessibility: { "aria-label": "Email input" },
            children: [],
          },
          {
            id: "form-submit",
            kind: "Component",
            component: "button",
            text: "Submit",
            props: { content: "Submit" },
            accessibility: { "aria-label": "Submit button" },
            children: [],
          },
        ],
      }],
    },
  }

  const artifact = renderTraceableWebHtml(source, { runtime: "workflow" })

  assert.equal(source.screen.id, "root")
  assert.match(artifact, /data-ui-ir-id="form-container"/)
  assert.match(artifact, /data-ui-ir-id="form-title"[^>]*>Account form</)
  assert.match(artifact, /<input[^>]*data-ui-ir-id="form-email"[^>]*placeholder="Email"/)
  assert.match(artifact, /<button[^>]*data-ui-ir-id="form-submit"[^>]*aria-label="Submit button"[^>]*>Submit</)
  assert.match(artifact, /data-ui-ir-runtime="workflow"/)
})

test("traceable Web projection keeps unknown lowercase components explicit", () => {
  const source = {
    version: "0.1",
    kind: "ui-ir",
    name: "unknown-projector-fixture",
    screen: {
      id: "root",
      kind: "Screen",
      children: [{
        id: "unknown",
        kind: "Component",
        component: "mystery-widget",
        props: {},
        children: [],
      }],
    },
  }

  const artifact = renderTraceableWebHtml(source)

  assert.match(artifact, /未知组件 mystery-widget/)
  assert.doesNotMatch(artifact, /<button[^>]*data-ui-ir-id="unknown"/)
})
