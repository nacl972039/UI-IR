import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  createUiIrDocument,
  renderFlutterDart,
  renderSwiftUi,
} from '../src/ui-ir/index.js'

const sample = JSON.parse(
  await readFile(new URL('../public/tokens/sample-screen.json', import.meta.url), 'utf8'),
)
const tokens = JSON.parse(
  await readFile(new URL('../public/tokens/tokens.json', import.meta.url), 'utf8'),
)

function buildDoc() {
  return createUiIrDocument({
    name: 'home-demo',
    screen: sample.root,
    tokens,
    sourceUiMdPath: 'UI.md',
  })
}

test('renders a SwiftUI source file for the canonical screen', () => {
  assert.equal(typeof renderSwiftUi, 'function')

  const swift = renderSwiftUi(buildDoc())
  assert.match(swift, /^import SwiftUI/m)
  assert.ok(swift.includes('struct UiIrScreen: View'))
  assert.ok(swift.includes('VStack('))
  assert.ok(swift.includes('Button('))
  assert.ok(swift.includes('ProgressView(value:'))
  assert.ok(swift.includes('Slider('))
  assert.ok(swift.includes('Toggle('))
  assert.ok(swift.includes('Image(systemName:'))
  assert.ok(swift.includes('记一笔'))
})

test('renders a Flutter source file for the canonical screen', () => {
  assert.equal(typeof renderFlutterDart, 'function')

  const dart = renderFlutterDart(buildDoc())
  assert.match(dart, /^import 'package:flutter\/material.dart';/m)
  assert.ok(dart.includes('class UiIrScreen extends StatelessWidget'))
  assert.ok(dart.includes('Column('))
  assert.ok(dart.includes('ElevatedButton('))
  assert.ok(dart.includes('LinearProgressIndicator('))
  assert.ok(dart.includes('Slider('))
  assert.ok(dart.includes('Switch('))
  assert.ok(dart.includes('Icon(Icons.'))
  assert.ok(dart.includes('记一笔'))
})
