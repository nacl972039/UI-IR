import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import {
  createStandardUiIrBenchmarkCases,
  createUiIrBaselineComparison,
  runStandardUiIrBenchmark,
} from '../src/ui-ir/index.js'

const tokens = JSON.parse(
  await readFile(new URL('../public/tokens/tokens.json', import.meta.url), 'utf8'),
)

test('defines three benchmark families across all four target platforms', () => {
  const cases = createStandardUiIrBenchmarkCases(tokens)

  assert.equal(cases.length, 12)
  assert.deepEqual(
    [...new Set(cases.map((item) => item.family))].sort(),
    ['interactive-form', 'reusable-card', 'static-page'],
  )
  assert.deepEqual(
    [...new Set(cases.map((item) => item.platform))].sort(),
    ['compose', 'flutter', 'swiftui', 'web'],
  )

  const formCase = cases.find((item) => item.caseId === 'interactive-form.compose')
  assert.ok(formCase)
  assert.ok(formCase.sourceDoc.states.some((state) => state.name === 'loading'))
  assert.ok(formCase.sourceDoc.states.some((state) => state.name === 'error'))
  assert.ok(formCase.sourceDoc.states.some((state) => state.name === 'disabled'))
  assert.ok(formCase.sourceDoc.events.length > 0)
  assert.ok(formCase.sourceDoc.transitions.length > 0)
  assert.ok(formCase.sourceDoc.bindings.length > 0)
})

test('reports source-channel baseline coverage without claiming runtime or visual equivalence', () => {
  const formCase = createStandardUiIrBenchmarkCases(tokens)
    .find((item) => item.caseId === 'interactive-form.web')
  const comparison = createUiIrBaselineComparison(formCase.sourceDoc)

  assert.equal(comparison.scope, 'schema-level semantic channel coverage')
  assert.deepEqual(
    comparison.variants.map((variant) => variant.id),
    ['screenshot-only', 'structure-only-ir', 'token-only-export', 'ui-ir-full-channel'],
  )
  assert.equal(comparison.variants[0].coverage, 0)
  assert.equal(comparison.variants[3].coverage, 1)
  assert.ok(comparison.variants[0].limitations.includes('does not measure pixels'))
})

test('runs the standard benchmark batch and surfaces current capability boundaries', async () => {
  const suite = await runStandardUiIrBenchmark(tokens)

  assert.equal(suite.reports.length, 12)
  assert.equal(suite.benchmark.familyCount, 3)
  assert.equal(suite.benchmark.platformCount, 4)
  assert.equal(suite.baselineComparisons.length, 3)
  assert.equal(suite.research.baselineComparisons.length, 3)
  assert.ok(suite.research.markdown.includes('## Baseline Comparison'))
  assert.ok(suite.research.publication.paper.markdown.includes('## Baseline Comparison'))
  assert.ok(suite.reports.filter((report) => report.caseId.startsWith('static-page.')).every((report) => report.verdict === 'pass'))
  assert.ok(suite.reports.filter((report) => report.caseId.startsWith('reusable-card.')).every((report) => report.losses.some((loss) => loss.field === 'slots')))
  assert.ok(suite.reports.filter((report) => report.caseId.startsWith('interactive-form.')).every((report) => report.losses.some((loss) => loss.field === 'state')))
  assert.ok(suite.theoryDeltas.some((delta) => delta.category === 'slots' && delta.status === 'theory-gap'))
  assert.ok(suite.theoryDeltas.some((delta) => delta.category === 'state' && delta.status === 'theory-gap'))
})

test('attaches a validated dataset manifest for full and ablation cases', async () => {
  const suite = await runStandardUiIrBenchmark(tokens)
  assert.equal(suite.datasetManifest.kind, 'ui-ir-dataset-manifest')
  assert.equal(suite.datasetManifest.cases.length, 12 + 12 * 6)
  assert.ok(suite.datasetManifest.cases.some((entry) => entry.provenance.ablationChannel === 'events'))
  assert.ok(suite.datasetManifest.cases.every((entry) => entry.privacyStatus === 'redacted'))
})
