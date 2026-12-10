import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readFile as readFileSync } from 'node:fs/promises'

import * as uiIr from '../src/ui-ir/index.js'
import { writeResearchArchive } from '../src/ui-ir/research-archive.js'
import { writeEvidenceArchive } from '../src/ui-ir/research-archive.js'

const sample = JSON.parse(
  await readFileSync(new URL('../public/tokens/sample-screen.json', import.meta.url), 'utf8'),
)
const tokens = JSON.parse(
  await readFileSync(new URL('../public/tokens/tokens.json', import.meta.url), 'utf8'),
)

test('writes a research archive to disk with a manifest', async () => {
  const pack = await uiIr.buildResearchExportPack(sample.root, tokens, {
    platform: 'compose',
    caseId: 'archive-demo',
  })

  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'ui-ir-research-'))
  const archive = await writeResearchArchive(pack, { rootDir })

  assert.ok(archive.directory.endsWith(path.join('archive-demo.compose')))
  const files = await readdir(archive.directory)
  assert.ok(files.includes('manifest.json'))
  assert.ok(files.some((file) => file.endsWith('.validation-report.json')))
  assert.ok(files.some((file) => file.endsWith('.research-note.md')))
  assert.ok(files.some((file) => file.endsWith('.research-bundle.md')))
  assert.ok(files.includes('paper-draft.md'))
  assert.ok(files.includes('patent-draft.md'))
  assert.ok(files.includes('copyright-draft.md'))

  const manifest = JSON.parse(await readFile(path.join(archive.directory, 'manifest.json'), 'utf8'))
  assert.equal(manifest.caseId, 'archive-demo')
  assert.equal(manifest.platform, 'compose')
  assert.equal(manifest.files.length, 7)
  assert.ok(manifest.files.some((file) => file.kind === 'paper-draft'))
  assert.ok(manifest.files.some((file) => file.kind === 'patent-draft'))
  assert.ok(manifest.files.some((file) => file.kind === 'copyright-draft'))
})

test('writes an evidence archive with manifest, run, metrics, and unavailable runtime state', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'ui-ir-evidence-'))
  const archive = await writeEvidenceArchive({
    manifest: { version: '1.0', kind: 'ui-ir-benchmark-manifest', caseId: 'web-evidence', family: 'interactive-form', target: 'web' },
    evidenceRun: { status: 'inconclusive', runtimeVerdict: { status: 'unavailable' }, losses: [] },
    metrics: { behaviorScenarioPassRate: null, visualPixelDiffRate: null },
    environment: { nodeVersion: 'v22.0.0', os: 'win32', browser: 'chromium' },
    artifacts: [{ filename: 'workflow.json', kind: 'runtime-workflow', mime: 'application/json', text: '{"status":"unavailable"}' }],
  }, { rootDir })
  const files = await readdir(archive.directory)
  assert.ok(files.includes('manifest.json'))
  assert.ok(files.includes('benchmark-manifest.json'))
  assert.ok(files.includes('evidence-run.json'))
  assert.ok(files.includes('metrics.json'))
  assert.ok(files.includes('workflow.json'))
  assert.ok(files.includes('environment.json'))
  const manifest = JSON.parse(await readFile(path.join(archive.directory, 'manifest.json'), 'utf8'))
  assert.equal(manifest.caseId, 'web-evidence')
  assert.equal(manifest.runtimeStatus, 'unavailable')
  assert.ok(manifest.files.some((file) => file.kind === 'metrics'))
  assert.ok(manifest.files.some((file) => file.kind === 'environment'))
})

test('writes binary visual evidence without converting PNG bytes to text', async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'ui-ir-evidence-binary-'))
  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const archive = await writeEvidenceArchive({
    manifest: { version: '1.0', kind: 'ui-ir-benchmark-manifest', caseId: 'visual-binary', family: 'static-page', target: 'web' },
    evidenceRun: { status: 'pass', runtimeVerdict: { status: 'pass' }, losses: [] },
    metrics: { visualPixelDiffRate: 0 },
    artifacts: [{ filename: 'visual-actual.png', kind: 'visual-actual', mime: 'image/png', data: pngBytes }],
  }, { rootDir })

  assert.deepEqual(await readFile(path.join(archive.directory, 'visual-actual.png')), pngBytes)
})
