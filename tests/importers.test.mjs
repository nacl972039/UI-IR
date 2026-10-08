import test from "node:test"
import assert from "node:assert/strict"

import { CORE_PRIMITIVES, validateUiIrDocument } from "../src/ui-ir/index.js"
import {
  importUiIrDocument,
  normalizeDesignMd,
  normalizeDesignTokens,
} from "../src/ui-ir/importers.js"

const rawTokens = {
  color: {
    bg: { $value: "#f9fbfd", $type: "color", description: "Base background" },
    accent: { value: "#1456ff", $type: "color", description: "Legacy accent leaf" },
  },
  radius: {
    btn: { value: "16dp", $type: "dimension" },
  },
  space: {
    xs: { $value: "8dp", $type: "dimension" },
  },
  spacing: {
    md: { value: "16dp", $type: "dimension" },
    xl: { $value: "32dp", $type: "dimension" },
  },
  theme: {
    cat: {
      color: {
        accent: { value: "#f5a623", $type: "color" },
      },
    },
  },
  customGroup: {
    nested: { value: "kept", note: "unknown group preserved" },
  },
}

const designMd = [
  "# Shopper Home",
  "",
  "## Overview",
  "A compact overview.",
  "",
  "## Do's and Don'ts",
  "- Do keep ui.json canonical.",
  "- Do preserve unknown extensions.",
  "- Don't infer a screen tree from prose.",
  "",
  "## Platform Notes",
  "- Android Compose and Web must stay aligned.",
  "",
].join("\n")

test("normalizes design tokens into canonical token groups", () => {
  const normalized = normalizeDesignTokens(rawTokens)

  assert.equal(normalized.color.bg.$value, "#f9fbfd")
  assert.equal(normalized.color.accent.$value, "#1456ff")
  assert.equal(normalized.color.accent.value, "#1456ff")
  assert.equal(normalized.space.xs.$value, "8dp")
  assert.equal(normalized.space.md.$value, "16dp")
  assert.equal(normalized.space.xl.$value, "32dp")
  assert.equal(normalized.theme.cat.color.accent.$value, "#f5a623")
  assert.equal(normalized.customGroup.nested.$value, "kept")
})

test("parses DESIGN.md sections without inventing a screen tree", () => {
  const parsed = normalizeDesignMd(designMd)

  assert.equal(parsed.kind, "design-md")
  assert.equal(parsed.title, "Shopper Home")
  assert.equal(parsed.sections.find((section) => section.title === "Overview")?.text, "A compact overview.")
  assert.deepEqual(parsed.sections.find((section) => section.title === "Do's and Don'ts")?.do, [
    "keep ui.json canonical.",
    "preserve unknown extensions.",
  ])
  assert.deepEqual(parsed.sections.find((section) => section.title === "Do's and Don'ts")?.dont, [
    "infer a screen tree from prose.",
  ])
  assert.equal(parsed.screen, undefined)
})

test("imports a canonical ui.json payload and preserves extensions", () => {
  const doc = importUiIrDocument({
    version: "0.1",
    kind: "ui-ir",
    name: "canonical-demo",
    sourceUiMdPath: "DESIGN.md",
    primitives: CORE_PRIMITIVES,
    tokens: rawTokens,
    screen: {
      id: "root",
      kind: "Screen",
      layout: { gap: "lg" },
      children: [
        {
          id: "hero",
          kind: "Container",
          containerKind: "Card",
          legacyType: "Card",
          props: { radius: "card" },
          children: [
            {
              id: "title",
              kind: "Content",
              contentKind: "text",
              text: "Agent readable",
            },
          ],
        },
        {
          id: "cta",
          kind: "Component",
          component: "Button",
          legacyType: "Button",
          props: { label: "Continue", radius: "btn" },
        },
      ],
    },
    designMd,
    extensions: { existing: { nested: true } },
    campaign: "alpha",
  })

  assert.equal(doc.name, "canonical-demo")
  assert.equal(doc.screen.kind, "Screen")
  assert.equal(doc.screen.children[0].legacyType, "Card")
  assert.equal(doc.extensions.campaign, "alpha")
  assert.equal(doc.extensions.existing.nested, true)
  assert.equal(doc.extensions.designMd.title, "Shopper Home")
  assert.equal(validateUiIrDocument(doc).valid, true)
})

test("preserves explicit canonical behavior graphs during import", () => {
  const doc = importUiIrDocument({
    kind: "ui-ir",
    name: "behavior-preservation",
    screen: {
      id: "root",
      kind: "Screen",
      children: [
        {
          id: "submit",
          kind: "Component",
          component: "Button",
          legacyType: "Button",
          props: { label: "Submit" },
        },
      ],
    },
    states: [
      { id: "state:form:loading", kind: "State", name: "loading", value: true },
    ],
    events: [
      { id: "event:form:submit", kind: "Event", name: "submit" },
    ],
    transitions: [
      { id: "transition:form:submit", kind: "Transition", from: "idle", to: "loading" },
    ],
    bindings: [
      { id: "binding:form:submit", kind: "Binding", source: "form.submit", target: "event" },
    ],
  })

  assert.deepEqual(doc.states, [{ id: "state:form:loading", kind: "State", name: "loading", value: true }])
  assert.deepEqual(doc.events, [{ id: "event:form:submit", kind: "Event", name: "submit" }])
  assert.deepEqual(doc.transitions, [{ id: "transition:form:submit", kind: "Transition", from: "idle", to: "loading" }])
  assert.deepEqual(doc.bindings, [{ id: "binding:form:submit", kind: "Binding", source: "form.submit", target: "event" }])
})

test("imports a Stitch payload with node-map children", () => {
  const doc = importUiIrDocument({
    source: "stitch",
    name: "stitch-demo",
    rootId: "root",
    nodes: {
      root: { id: "root", type: "List", props: { gap: "lg" }, children: ["hero", "cta"] },
      hero: { id: "hero", type: "Card", props: { variant: "concave", radius: "card" }, children: ["title"] },
      title: { id: "title", type: "Text", props: { content: "Imported from Stitch" } },
      cta: { id: "cta", type: "Button", props: { label: "Continue" } },
    },
    designTokens: rawTokens,
    campaign: "alpha",
  })

  assert.equal(doc.screen.kind, "Screen")
  assert.equal(doc.screen.children[0].legacyType, "Card")
  assert.equal(doc.screen.children[0].children[0].text, "Imported from Stitch")
  assert.equal(doc.extensions.campaign, "alpha")
  assert.equal(doc.extensions.importedFrom.source, "stitch")
  assert.equal(validateUiIrDocument(doc).valid, true)
})

test("imports a Magic Patterns payload with canvas and design tokens", () => {
  const doc = importUiIrDocument({
    source: "magic-patterns",
    name: "magic-demo",
    designTokens: rawTokens,
    canvas: {
      id: "root",
      type: "List",
      props: { gap: "md" },
      children: [
        {
          id: "panel",
          type: "Card",
          props: { radius: "card", variant: "flat" },
          children: [
            { id: "headline", type: "Text", props: { content: "Magic Patterns" } },
            { id: "go", type: "Button", props: { label: "Open" } },
          ],
        },
      ],
    },
  })

  assert.equal(doc.tokens.space.md.$value, "16dp")
  assert.equal(doc.screen.children[0].legacyType, "Card")
  assert.equal(doc.screen.children[0].children[1].legacyType, "Button")
  assert.equal(doc.extensions.importedFrom.source, "magic-patterns")
  assert.equal(validateUiIrDocument(doc).valid, true)
})
