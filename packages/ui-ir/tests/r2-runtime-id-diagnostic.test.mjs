import test from "node:test"
import assert from "node:assert/strict"
import {
  buildSemanticWorkflow,
  classifyRuntimeIdDiagnostic,
  renameUiIrDocumentIds,
} from "../../../scripts/research/llm-uiir-harness-runner.mjs"

function referenceDocument() {
  return {
    screen: {
      id: "root",
      kind: "Screen",
      children: [{
        id: "form-submit",
        kind: "Component",
        component: "Button",
        props: { label: "Submit" },
        accessibility: { "aria-label": "Submit button" },
      }],
    },
    states: [{ id: "form-state", nodeId: "form-submit" }],
    events: [{ id: "submit", nodeId: "form-submit" }],
    transitions: [{ id: "submit-transition", nodeId: "form-submit", event: "submit" }],
    bindings: [{ id: "submit-binding", nodeId: "form-submit", source: "form-submit" }],
  }
}

function acceptedDocument() {
  return {
    screen: {
      id: "root",
      kind: "Screen",
      children: [{
        id: "submit-button",
        kind: "Component",
        component: "Button",
        props: { label: "Submit" },
        accessibility: { "aria-label": "Submit button" },
      }],
    },
    states: [{ id: "form-state", nodeId: "submit-button" }],
    events: [{ id: "submit", nodeId: "submit-button" }],
    transitions: [{ id: "submit-transition", nodeId: "submit-button", event: "submit" }],
    bindings: [{ id: "submit-binding", nodeId: "submit-button", source: "submit-button" }],
  }
}

function workflow() {
  return {
    steps: [{
      id: "submit-form",
      action: "click",
      target: { uiIrId: "form-submit" },
    }],
    assertions: [{
      id: "events",
      afterStep: "submit-form",
      channel: "events",
      path: "window.__UI_IR_RUNTIME__.events",
      expected: [{ nodeId: "form-submit", trigger: "tap" }],
    }],
  }
}

test("buildSemanticWorkflow maps a renamed proposal by meaning without changing actions or assertions", () => {
  const original = workflow()
  const semantic = buildSemanticWorkflow(original, acceptedDocument(), referenceDocument())

  assert.equal(semantic.steps[0].action, original.steps[0].action)
  assert.equal(semantic.steps[0].target.uiIrId, undefined)
  assert.match(semantic.steps[0].target.selector, /aria-label/)
  assert.deepEqual(semantic.assertions, original.assertions)
  assert.equal(semantic.steps[0].semanticResolution.status, "resolved")
})

test("renameUiIrDocumentIds keeps root stable and updates behavior references", () => {
  const renamed = renameUiIrDocumentIds(acceptedDocument(), "renamed")

  assert.equal(renamed.screen.id, "root")
  assert.equal(renamed.screen.children[0].id, "renamed-submit-button")
  assert.equal(renamed.states[0].nodeId, "renamed-submit-button")
  assert.equal(renamed.events[0].nodeId, "renamed-submit-button")
  assert.equal(renamed.transitions[0].nodeId, "renamed-submit-button")
  assert.equal(renamed.bindings[0].nodeId, "renamed-submit-button")
  assert.equal(renamed.bindings[0].source, "renamed-submit-button")
})

test("classifyRuntimeIdDiagnostic distinguishes a fixed-id false failure from a semantic behavior failure", () => {
  const pass = {
    status: "pass",
    nodeResolution: { status: "resolved" },
    channels: { state: "pass", events: "pass", transitions: "pass", bindings: "pass" },
  }
  const fixedFailure = {
    status: "fail",
    nodeResolution: { status: "missing" },
    channels: { state: "fail", events: "fail", transitions: "fail", bindings: "fail" },
  }

  assert.equal(
    classifyRuntimeIdDiagnostic({ fixed: fixedFailure, semantic: pass, renamedSemantic: pass }).classification,
    "fixed-id-induced-failure",
  )
  const fixedDiagnostic = classifyRuntimeIdDiagnostic({ fixed: fixedFailure, semantic: pass, renamedSemantic: pass })
  assert.equal(fixedDiagnostic.nodeResolution.fixed, "missing")
  assert.equal(fixedDiagnostic.nodeResolution.semantic, "resolved")
  assert.equal(fixedDiagnostic.behavior.semantic, "pass")
  assert.equal(fixedDiagnostic.behavior.renamedSemantic, "pass")
  assert.equal(
    classifyRuntimeIdDiagnostic({ fixed: fixedFailure, semantic: { ...pass, status: "fail" }, renamedSemantic: pass }).classification,
    "proposal-or-projector-or-behavior-failure",
  )
  const behaviorFailure = classifyRuntimeIdDiagnostic({
    fixed: fixedFailure,
    semantic: { ...pass, status: "fail", channels: { state: "fail", events: "fail", transitions: "fail", bindings: "fail" } },
    renamedSemantic: { ...pass, status: "fail", channels: { state: "fail", events: "fail", transitions: "fail", bindings: "fail" } },
  })
  assert.equal(behaviorFailure.nodeResolution.semantic, "resolved")
  assert.equal(behaviorFailure.behavior.semantic, "fail")
  assert.equal(behaviorFailure.classification, "proposal-or-projector-or-behavior-failure")
})

test("classifyRuntimeIdDiagnostic preserves uncertainty and unavailable browser evidence", () => {
  assert.equal(
    classifyRuntimeIdDiagnostic({
      fixed: { status: "unavailable", nodeResolution: { status: "unavailable" } },
      semantic: { status: "unavailable", nodeResolution: { status: "unavailable" } },
      renamedSemantic: { status: "unavailable", nodeResolution: { status: "unavailable" } },
    }).status,
    "unavailable",
  )
  assert.equal(
    classifyRuntimeIdDiagnostic({
      fixed: { status: "fail", nodeResolution: { status: "ambiguous" } },
      semantic: { status: "fail", nodeResolution: { status: "ambiguous" } },
      renamedSemantic: { status: "fail", nodeResolution: { status: "ambiguous" } },
    }).status,
    "inconclusive",
  )
})
