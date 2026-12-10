import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as uiIr from '../src/ui-ir/index.js'

const sample = JSON.parse(
  await readFile(new URL('../public/tokens/sample-screen.json', import.meta.url), 'utf8'),
)
const tokens = JSON.parse(
  await readFile(new URL('../public/tokens/tokens.json', import.meta.url), 'utf8'),
)

test('renders a Compose source file for the canonical screen', () => {
  assert.equal(typeof uiIr.renderComposeKt, 'function')

  const doc = uiIr.createUiIrDocument({
    name: 'home-demo',
    screen: sample.root,
    tokens,
    sourceUiMdPath: 'UI.md',
  })

  const kt = uiIr.renderComposeKt(doc)
  assert.match(kt, /^package /)
  assert.ok(kt.includes('@Composable'))
  assert.ok(kt.includes('fun UiIrScreen()'))
  assert.ok(kt.includes('Column('))
  assert.ok(kt.includes('Card('))
  assert.ok(kt.includes('Button('))
  assert.ok(kt.includes('LinearProgressIndicator('))
  assert.ok(kt.includes('Slider('))
  assert.ok(kt.includes('Switch('))
  assert.ok(kt.includes('记一笔'))
})
