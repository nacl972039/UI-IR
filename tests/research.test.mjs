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
const publicTypes = await readFile(new URL('../src/ui-ir/index.d.ts', import.meta.url), 'utf8')
const archiveTypes = await readFile(new URL('../src/ui-ir/research-archive.d.ts', import.meta.url), 'utf8').catch(() => '')

test('exposes the research public API from the root module', () => {
  assert.equal(typeof uiIr.UI_IR_RESEARCH_VERSION, 'string')
  assert.equal(typeof uiIr.renderWebHtml, 'function')
  assert.match(publicTypes, /export const UI_IR_RESEARCH_VERSION: string/)
  assert.match(publicTypes, /export function renderWebHtml\(doc: UiIrDocument\): string/)
  assert.match(archiveTypes, /export function writeResearchArchive/)
})

function decorateTheoryDoc(doc) {
  return {
    ...doc,
    provenance: { sourceTool: 'codex', sourceFormat: 'ui-json', normalizedBy: 'research-test' },
    lossBudget: { allowed: ['none'], records: [] },
    capabilities: {
      compose: ['structure', 'tokens', 'assets', 'content'],
      swiftui: ['structure', 'tokens', 'assets', 'content'],
      flutter: ['structure', 'tokens', 'assets', 'content'],
      web: ['structure', 'tokens', 'assets', 'content'],
    },
  }
}
function createSlotDoc() {
  const doc = decorateTheoryDoc(
    uiIr.createUiIrDocument({
      name: 'slot-demo',
      screen: {
        id: 'root',
        type: 'List',
        props: { gap: 'md' },
        children: [],
      },
      tokens,
      sourceUiMdPath: 'UI.md',
    }),
  )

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
          props: { variant: 'concave', radius: 'card' },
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

test('creates a research note from a failed validation report', async () => {
  const doc = createSlotDoc()
  const report = await uiIr.validateUiIrCase(
    {
      caseId: 'slot-loss',
      platform: 'compose',
      sourceDoc: doc,
      projectedCode: uiIr.renderComposeKt(doc),
    },
    {
      semanticScorer: async () => ({ score: 1, observation: 'semantic match' }),
    },
  )

  const note = uiIr.createResearchNoteFromReport(report)

  assert.equal(note.caseId, 'slot-loss')
  assert.equal(note.category, 'slots')
  assert.ok(note.claim.length > 0)
  assert.ok(note.paperHint.length > 0)
  assert.ok(note.patentHint.length > 0)
  assert.ok(note.copyrightHint.length > 0)
  assert.ok(note.evidence.capabilitySnapshot)
  assert.equal(note.evidence.capabilitySnapshot.source.slots, true)
  assert.equal(note.evidence.capabilitySnapshot.target.slots, false)

  const markdown = uiIr.renderResearchNoteMarkdown(note)
  assert.ok(markdown.includes('## Paper'))
  assert.ok(markdown.includes('## Patent'))
  assert.ok(markdown.includes('## Software Copyright'))
  assert.ok(markdown.includes('## Capability Matrix'))
  assert.ok(markdown.includes('| Capability | Source | Target | Retained |'))
})

test('attaches research output to benchmark summaries', async () => {
  const doc = createSlotDoc()
  const suite = await uiIr.runUiIrBenchmark(
    [
      {
        caseId: 'slot-loss-one',
        platform: 'compose',
        sourceDoc: doc,
        projectedCode: uiIr.renderComposeKt(doc),
      },
      {
        caseId: 'slot-loss-two',
        platform: 'compose',
        sourceDoc: doc,
        projectedCode: uiIr.renderComposeKt(doc),
      },
    ],
    {
      semanticScorer: async () => ({ score: 1, observation: 'semantic match' }),
    },
  )

  assert.ok(suite.research)
  assert.equal(suite.research.notes.length, 2)
  assert.equal(suite.research.gaps.length, 1)
  assert.equal(suite.research.gaps[0].category, 'slots')
  assert.equal(suite.research.gaps[0].status, 'theory-gap')
  assert.ok(Array.isArray(suite.research.capabilityBoundary))
  assert.equal(suite.research.capabilityBoundary[0].field, 'slots')
  assert.ok(suite.research.markdown.includes('Research Notes'))
  assert.ok(suite.research.markdown.includes('## Capability Boundary'))
})

test('builds a downloadable research pack for the web target', async () => {
  const pack = await uiIr.buildResearchExportPack(sample.root, tokens, {
    platform: 'web',
    caseId: 'sample-web',
  })

  assert.equal(pack.platform, 'web')
  assert.ok(pack.projectedCode.includes('display:flex'))
  assert.ok(pack.projectedCode.includes('<button'))
  assert.ok(pack.researchBundle.markdown.includes('Research Notes'))
  assert.ok(pack.researchNote)
  assert.equal(pack.files.length, 6)
  assert.ok(pack.files.some((file) => file.kind === 'validation-report'))
  assert.ok(pack.files.some((file) => file.kind === 'research-note'))
  assert.ok(pack.files.some((file) => file.kind === 'research-bundle'))
  assert.ok(pack.files.some((file) => file.kind === 'paper-draft'))
  assert.ok(pack.files.some((file) => file.kind === 'patent-draft'))
  assert.ok(pack.files.some((file) => file.kind === 'copyright-draft'))
})

test('exports paper patent and copyright drafts from the benchmark evidence', async () => {
  const pack = await uiIr.buildResearchExportPack(sample.root, tokens, {
    platform: 'compose',
    caseId: 'publication-demo',
  })

  const kinds = pack.files.map((file) => file.kind)
  assert.ok(kinds.includes('paper-draft'))
  assert.ok(kinds.includes('patent-draft'))
  assert.ok(kinds.includes('copyright-draft'))
  assert.ok(pack.researchBundle.publication)
  assert.ok(pack.researchBundle.publication.paper.markdown.includes('## Method'))
  assert.ok(pack.researchBundle.publication.patent.markdown.includes('## Novelty'))
  assert.ok(pack.researchBundle.publication.copyright.markdown.includes('## Module Boundary'))
  assert.ok(pack.researchBundle.markdown.includes('## Publication Materials'))
  assert.ok(pack.researchBundle.markdown.includes('paper-draft.md'))
})
