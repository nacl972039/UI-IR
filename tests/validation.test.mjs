import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { createUiIrDocument, renderComposeKt } from '../src/ui-ir/index.js'
import { runUiIrBenchmark, validateUiIrCase } from '../src/ui-ir/validation.js'

const sample = JSON.parse(
  await readFile(new URL('../public/tokens/sample-screen.json', import.meta.url), 'utf8'),
)
const tokens = JSON.parse(
  await readFile(new URL('../public/tokens/tokens.json', import.meta.url), 'utf8'),
)

function decorateTheoryDoc(doc) {
  return {
    ...doc,
    provenance: {
      sourceTool: 'codex',
      sourceFormat: 'ui-json',
      normalizedBy: 'validation-test',
    },
    lossBudget: {
      allowed: ['none'],
      records: [],
    },
    capabilities: {
      compose: ['structure', 'tokens', 'assets', 'content'],
      swiftui: ['structure', 'tokens', 'assets', 'content'],
      flutter: ['structure', 'tokens', 'assets', 'content'],
      web: ['structure', 'tokens', 'assets', 'content'],
    },
  }
}

function createPassDoc() {
  return decorateTheoryDoc(
    createUiIrDocument({
      name: 'static-card',
      screen: {
        id: 'root',
        type: 'List',
        props: { gap: 'md' },
        children: [
          {
            id: 'summary',
            type: 'Card',
            props: { variant: 'concave', radius: 'card' },
            children: [
              {
                id: 'summary_title',
                type: 'Text',
                props: { content: 'Static summary', size: 'title', weight: 'bold' },
              },
            ],
          },
        ],
      },
      tokens,
      sourceUiMdPath: 'UI.md',
    }),
  )
}

function createSlotDoc() {
  const doc = createPassDoc()
  return {
    ...doc,
    screen: {
      ...doc.screen,
      children: [
        {
          id: 'slot_card',
          kind: 'Container',
          legacyType: 'Card',
          containerKind: 'Card',
          props: { radius: 'card', variant: 'concave' },
          slots: {
            leading: [
              {
                id: 'slot_title',
                kind: 'Content',
                legacyType: 'Text',
                contentKind: 'text',
                text: 'Slot title',
                props: { content: 'Slot title', size: 'sm', weight: 'regular' },
              },
            ],
          },
          children: [],
        },
      ],
    },
  }
}

function createInteractiveDoc() {
  return decorateTheoryDoc(
    createUiIrDocument({
      name: 'interactive-controls',
      screen: sample.root,
      tokens,
      sourceUiMdPath: 'UI.md',
    }),
  )
}

test('validates a canonical projection with a high score and no silent loss', async () => {
  const doc = createPassDoc()
  const composeCode = renderComposeKt(doc)

  const report = await validateUiIrCase(
    {
      caseId: 'home-compose',
      platform: 'compose',
      sourceDoc: doc,
      projectedCode: composeCode,
    },
    {
      semanticScorer: async () => ({ score: 1, observation: 'semantic match' }),
    },
  )

  assert.equal(report.caseId, 'home-compose')
  assert.equal(report.platform, 'compose')
  assert.equal(report.verdict, 'pass')
  assert.ok(report.overallScore >= 0.85)
  assert.equal(report.criticalLossCount, 0)
  assert.deepEqual(report.losses, [])
  assert.equal(report.theoryDelta, null)
  assert.ok(report.metrics.structuralScore >= 0.85)
  assert.equal(report.metrics.semanticScore, 1)
})

test('records explicit loss when source slots are unsupported by the target', async () => {
  const doc = createSlotDoc()
  const composeCode = renderComposeKt(doc)

  const report = await validateUiIrCase(
    {
      caseId: 'slot-loss',
      platform: 'compose',
      sourceDoc: doc,
      projectedCode: composeCode,
    },
    {
      semanticScorer: async () => ({ score: 1, observation: 'semantic match' }),
    },
  )

  assert.equal(report.verdict, 'fail')
  assert.ok(report.losses.some((loss) => loss.field === 'slots'))
  assert.ok(report.criticalLossCount > 0)
  assert.ok(report.theoryDelta)
  assert.ok(report.theoryDelta.nextRevision.length > 0)
})

test('fails when the projection drops the component signal set', async () => {
  const doc = createPassDoc()

  const report = await validateUiIrCase(
    {
      caseId: 'broken-compose',
      platform: 'compose',
      sourceDoc: doc,
      projectedCode: 'package com.uiir.generated\n\n@Composable\nfun UiIrScreen() {}\n',
    },
    {
      semanticScorer: async () => ({ score: 0.2, observation: 'projection lost the UI intent' }),
    },
  )

  assert.equal(report.verdict, 'fail')
  assert.ok(report.losses.some((loss) => loss.field === 'projection'))
  assert.ok(report.metrics.structuralScore < 0.85)
  assert.ok(report.overallScore < 0.85)
})

test('exposes unimplemented runtime behavior as explicit losses', async () => {
  const doc = createInteractiveDoc()

  const report = await validateUiIrCase(
    {
      caseId: 'interactive-compose',
      platform: 'compose',
      sourceDoc: doc,
      projectedCode: renderComposeKt(doc),
    },
    {
      semanticScorer: async () => ({ score: 1, observation: 'structure retained but runtime behavior is static' }),
    },
  )

  assert.equal(report.verdict, 'fail')
  assert.ok(report.losses.some((loss) => loss.field === 'state'))
  assert.ok(report.losses.some((loss) => loss.field === 'events'))
  assert.ok(report.losses.some((loss) => loss.field === 'transitions'))
  assert.ok(report.theoryDelta)
  assert.equal(report.theoryDelta.category, 'state')
})

test('falls back to deterministic scoring when the semantic scorer fails', async () => {
  const doc = createPassDoc()

  const report = await validateUiIrCase(
    {
      caseId: 'semantic-fallback',
      platform: 'compose',
      sourceDoc: doc,
      projectedCode: renderComposeKt(doc),
    },
    {
      semanticScorer: async () => {
        throw new Error('model unavailable')
      },
    },
  )

  assert.equal(report.semanticMethod, 'deterministic-fallback')
  assert.ok(report.semanticObservation.includes('model unavailable'))
  assert.equal(report.verdict, 'pass')
})

test('aggregates multiple validation runs into a benchmark summary', async () => {
  const passDoc = createPassDoc()
  const slotDoc = createSlotDoc()

  const suite = await runUiIrBenchmark(
    [
      {
        caseId: 'home-compose',
        platform: 'compose',
        sourceDoc: passDoc,
        projectedCode: renderComposeKt(passDoc),
      },
      {
        caseId: 'slot-loss',
        platform: 'compose',
        sourceDoc: slotDoc,
        projectedCode: renderComposeKt(slotDoc),
      },
    ],
    {
      semanticScorer: async () => ({ score: 1, observation: 'semantic match' }),
    },
  )

  assert.equal(suite.reports.length, 2)
  assert.ok(suite.averageScore < 1)
  assert.equal(suite.theoryDeltas.length, 1)
  assert.equal(suite.reports[0].caseId, 'home-compose')
  assert.equal(suite.reports[1].caseId, 'slot-loss')
})

test('promotes a repeated validation failure into a theory gap', async () => {
  const doc = createSlotDoc()

  const suite = await runUiIrBenchmark(
    [
      {
        caseId: 'slot-loss-one',
        platform: 'compose',
        sourceDoc: doc,
        projectedCode: renderComposeKt(doc),
      },
      {
        caseId: 'slot-loss-two',
        platform: 'compose',
        sourceDoc: doc,
        projectedCode: renderComposeKt(doc),
      },
    ],
    {
      semanticScorer: async () => ({ score: 1, observation: 'semantic match' }),
    },
  )

  assert.equal(suite.revisionRequired, true)
  assert.equal(suite.theoryDeltas.length, 1)
  assert.equal(suite.theoryDeltas[0].category, 'slots')
  assert.equal(suite.theoryDeltas[0].occurrences, 2)
  assert.equal(suite.theoryDeltas[0].status, 'theory-gap')
})
