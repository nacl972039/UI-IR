import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  CORE_PRIMITIVES,
  createUiIrDocument,
  renderUiMd,
  toLegacyScreen,
  validateUiIrDocument,
} from '../src/ui-ir/index.js'

const sample = JSON.parse(
  await readFile(new URL('../public/tokens/sample-screen.json', import.meta.url), 'utf8'),
)
const tokens = JSON.parse(
  await readFile(new URL('../public/tokens/tokens.json', import.meta.url), 'utf8'),
)

test('creates a canonical UI-IR document from the legacy editor screen', () => {
  const doc = createUiIrDocument({
    name: 'home-demo',
    screen: sample.root,
    tokens,
    sourceUiMdPath: 'UI.md',
  })

  assert.equal(doc.version, '0.1')
  assert.equal(doc.kind, 'ui-ir')
  assert.deepEqual(doc.primitives, CORE_PRIMITIVES)
  assert.equal(doc.screen.kind, 'Screen')
  assert.equal(doc.screen.children[0].kind, 'Container')
  assert.ok(
    doc.bindings.some(
      (binding) =>
        binding.nodeId === 'add_btn' &&
        binding.target === 'props.radius' &&
        binding.source === 'tokens.radius.btn',
    ),
  )
  assert.ok(doc.assets.some((asset) => asset.id === 'asset:edit_icon'))
  assert.ok(doc.states.some((state) => state.nodeId === 'notify_switch'))
})

test('creates validation metadata required for a loss-aware projection', () => {
  const doc = createUiIrDocument({
    name: 'home-demo',
    screen: sample.root,
    tokens,
    sourceUiMdPath: 'UI.md',
  })

  assert.equal(doc.provenance.sourceFormat, 'legacy-editor')
  assert.deepEqual(doc.lossBudget, { allowed: [], records: [] })
  assert.deepEqual(doc.capabilities, {})
})

test('renders a companion UI.md with the required sections', () => {
  const doc = createUiIrDocument({
    name: 'home-demo',
    screen: sample.root,
    tokens,
    sourceUiMdPath: 'UI.md',
  })

  const md = renderUiMd(doc)
  for (const heading of [
    '## Overview',
    '## Colors',
    '## Typography',
    '## Layout',
    '## Elevation & Depth',
    '## Shapes',
    '## Components',
    "## Do's and Don'ts",
  ]) {
    assert.ok(md.includes(heading), 'missing heading: ' + heading)
  }
})

test('preserves unknown extensions and validates the canonical document', () => {
  const doc = createUiIrDocument({
    name: 'home-demo',
    screen: sample.root,
    tokens,
    sourceUiMdPath: 'UI.md',
    extensions: {
      vendor: {
        tool: 'stitch',
        arbitrary: { nested: true },
      },
    },
  })

  assert.deepEqual(doc.extensions.vendor, {
    tool: 'stitch',
    arbitrary: { nested: true },
  })

  const result = validateUiIrDocument(doc)
  assert.equal(result.valid, true)
  assert.deepEqual(result.issues, [])
})

test('round-trips the canonical screen back to the legacy renderer shape', () => {
  const doc = createUiIrDocument({
    name: 'home-demo',
    screen: sample.root,
    tokens,
    sourceUiMdPath: 'UI.md',
  })

  const legacy = toLegacyScreen(doc.screen)
  assert.equal(legacy.id, 'root')
  assert.equal(legacy.type, 'List')
  assert.equal(legacy.children[0].type, 'Card')
  assert.equal(legacy.children.at(-1).type, 'Button')
})
