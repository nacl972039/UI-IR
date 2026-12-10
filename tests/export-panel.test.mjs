import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const exportPanelSource = await readFile(new URL('../src/panels/ExportPanel.tsx', import.meta.url), 'utf8')

test('keeps research artifacts out of the editor export panel', () => {
  assert.doesNotMatch(exportPanelSource, /研究导出|buildResearchExportPack|handleResearchDownload|ResearchFormat|paper-draft|patent-draft|copyright-draft/)
})
