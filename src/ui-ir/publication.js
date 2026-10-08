function clone(value) {
  if (value == null || typeof value !== 'object') return value
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function collectEvidenceLines(bundle) {
  const notes = Array.isArray(bundle?.notes) ? bundle.notes : []
  const gaps = Array.isArray(bundle?.gaps) ? bundle.gaps : []
  const boundary = Array.isArray(bundle?.capabilityBoundary) ? bundle.capabilityBoundary : []
  const baselineComparisons = Array.isArray(bundle?.baselineComparisons) ? bundle.baselineComparisons : []
  const primary = notes[0] || null
  return { notes, gaps, boundary, baselineComparisons, primary }
}

function renderEvidenceSummary(bundle) {
  const data = collectEvidenceLines(bundle)
  const lines = []
  lines.push('- Evidence notes: ' + data.notes.length)
  lines.push('- Theory gaps: ' + data.gaps.length)
  lines.push('- Capability boundary items: ' + data.boundary.length)
  lines.push('- Baseline comparison families: ' + data.baselineComparisons.length)
  if (data.boundary.length > 0) {
    lines.push('- Boundary focus: ' + data.boundary.map(function (item) { return item.field }).join(', '))
  }
  if (data.primary) {
    lines.push('- Primary case: ' + data.primary.caseId)
    lines.push('- Target: ' + data.primary.target)
    lines.push('- Category: ' + data.primary.category)
    lines.push('- Claim: ' + data.primary.claim)
    lines.push('- Problem: ' + data.primary.problem)
    lines.push('- Hypothesis: ' + data.primary.hypothesis)
    lines.push('- Observation: ' + data.primary.observation)
    lines.push('- Conclusion: ' + data.primary.conclusion)
  }
  return lines
}

function renderBaselineComparison(bundle) {
  const data = collectEvidenceLines(bundle)
  if (data.baselineComparisons.length === 0) return []

  const lines = [
    '## Baseline Comparison',
    'The following comparison measures source-level semantic channel coverage; it does not measure generated pixels, compilation, or device runtime behavior.',
  ]
  for (const item of data.baselineComparisons) {
    const variants = Array.isArray(item?.comparison?.variants) ? item.comparison.variants : []
    const coverage = variants.map((variant) => variant.id + ': ' + Number(variant.coverage || 0).toFixed(3)).join(', ')
    lines.push('- ' + (item?.family || 'unknown') + ': ' + coverage)
  }
  return lines
}

function renderPaperMarkdown(bundle) {
  const evidence = renderEvidenceSummary(bundle)
  const data = collectEvidenceLines(bundle)
  const lines = [
    '# UI-IR Research Paper Draft',
    '',
    '## Problem',
    'Cross-platform UI generation tools preserve appearance unevenly and often lose slots, runtime state, event graphs, or projection semantics while still appearing visually correct.',
    '',
    '## Method',
    'We validate a canonical UI-IR document against platform projections using deterministic loss checks, semantic scoring, and explicit theory-delta tracking.',
    '',
    '## Evidence',
  ]
  Array.prototype.push.apply(lines, evidence)
  lines.push('')
  Array.prototype.push.apply(lines, renderBaselineComparison(bundle))
  if (data.baselineComparisons.length > 0) lines.push('')
  lines.push('## Results')
  lines.push(data.boundary.length > 0 ? 'The dominant missing capabilities are ' + data.boundary.map(function (item) { return item.field }).join(', ') + '.' : 'No capability boundary was observed in the current evidence set.')
  lines.push(data.gaps.length > 0 ? 'Repeated failures escalate into theory gaps for ' + data.gaps.map(function (gap) { return gap.category || 'unknown' }).join(', ') + '.' : 'No repeated failure reached theory-gap status.')
  lines.push('')
  lines.push('## Limitations')
  lines.push('The current theory is bounded by declared capabilities, benchmark coverage, and the explicit loss budget. Uncovered semantics remain outside the no-silent-loss guarantee.')
  return lines.join('\n')
}

function renderPatentMarkdown(bundle) {
  const data = collectEvidenceLines(bundle)
  const lines = [
    '# UI-IR Patent Disclosure Draft',
    '',
    '## Technical Problem',
    'UI design outputs from agent systems often lack a machine-readable bridge that preserves semantic intent, capability limits, and loss accounting across platforms.',
    '',
    '## Novelty',
    '1. Canonical UI-IR keeps a single source of truth for structure, tokens, state, events, transitions, bindings, and provenance.',
    '2. The validator distinguishes retained semantics from explicit loss instead of silently approximating.',
    '3. Repeated failures are promoted into theory gaps to force schema or adapter revision.',
    '4. Capability boundaries are summarized per benchmark and retained in the publication bundle.',
    '',
    '## Embodiment',
    data.primary ? 'Example case ' + data.primary.caseId + ' on ' + data.primary.target + ' shows how slot loss or projection loss becomes an explicit reportable artifact.' : 'The embodiment evaluates any validated case through the same loss-aware pipeline.',
    '',
    '## Claim Anchors',
  ]
  Array.prototype.push.apply(lines, evidenceSummaryLines(bundle))
  lines.push(data.boundary.length > 0 ? '- Boundary anchor: ' + data.boundary.map(function (item) { return item.field }).join(', ') : '- Boundary anchor: none observed')
  lines.push('')
  lines.push('## Technical Effect')
  lines.push('The system turns UI exchange from a screenshot-only workflow into a measurable, platform-aware semantic contract with traceable failure modes.')
  return lines.join('\n')
}

function renderCopyrightMarkdown(bundle) {
  const data = collectEvidenceLines(bundle)
  const lines = [
    '# UI-IR Software Copyright Material',
    '',
    '## Module Boundary',
    '- validation.js: deterministic validator, semantic fallback, theory delta aggregation',
    '- research.js: research-note generation, publication drafting, evidence summaries',
    '- research-export.js: downloadable research pack construction',
    '- research-archive.js: disk archive writer and manifest generator',
    '',
    '## Main Flow',
    '1. Validate source document and projection.',
    '2. Convert report into research note and capability matrix.',
    '3. Aggregate benchmark failures into a bundle and publication drafts.',
    '4. Write the package to disk with a manifest for traceability.',
    '',
    '## Version Record',
    '- Evidence notes: ' + data.notes.length,
    '- Current research version: ' + (bundle?.version || 'n/a'),
    '- Validation pipeline is explicitly loss-aware and versioned.',
  ]
  return lines.join('\n')
}

function evidenceSummaryLines(bundle) {
  return renderEvidenceSummary(bundle)
}

function createDraft(kind, title, filename, markdown) {
  return { kind: kind, title: title, filename: filename, markdown: markdown }
}

export function createPublicationDraftsFromBundle(bundle) {
  const paper = createDraft('paper-draft', 'UI-IR Research Paper Draft', 'paper-draft.md', renderPaperMarkdown(bundle))
  const patent = createDraft('patent-draft', 'UI-IR Patent Disclosure Draft', 'patent-draft.md', renderPatentMarkdown(bundle))
  const copyright = createDraft('copyright-draft', 'UI-IR Software Copyright Material', 'copyright-draft.md', renderCopyrightMarkdown(bundle))
  return { paper: paper, patent: patent, copyright: copyright }
}
