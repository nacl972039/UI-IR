import { createPublicationDraftsFromBundle } from './publication.js'

export const UI_IR_RESEARCH_VERSION = '0.1'

const CATEGORY_PROFILES = Object.freeze({
  slots: {
    claim: 'Named slot semantics require explicit preservation or explicit loss budgeting.',
    problem: 'A slot-bearing source document projects into a target adapter that does not declare slot support.',
    hypothesis: 'If slot semantics are first-class in the IR, the adapter can either preserve them or fail loudly.',
    paperHint: 'Measure whether slot preservation remains stable across adapters and compare against structural-only projection.',
    patentHint: 'Loss-aware slot preservation with capability gating and explicit fallback recording.',
    copyrightHint: 'Research note exporter and validation report formatter.',
    revision: 'Either add slot-aware projection or declare the slot loss explicitly in the loss budget.',
  },
  state: {
    claim: 'Runtime state must be modeled as a first-class channel, not inferred from static rendering.',
    problem: 'The source UI exposes stateful behavior while the target projection only preserves static appearance.',
    hypothesis: 'State-aware IR and adapter contracts can make runtime state loss explicit and measurable.',
    paperHint: 'Evaluate state preservation across export targets and quantify divergence from the canonical IR.',
    patentHint: 'Explicit runtime-state loss accounting in cross-platform UI exchange.',
    copyrightHint: 'Benchmark runner and research note generation utilities.',
    revision: 'Promote runtime state to a capability-bearing channel in the adapter contract.',
  },
  events: {
    claim: 'Event semantics require an executable adapter contract, not just a visual match.',
    problem: 'Generated code preserves layout but may not preserve user-triggered behavior.',
    hypothesis: 'Event loss can be detected by comparing the canonical event graph against exported code markers.',
    paperHint: 'Compare event graph retention against structural similarity and semantic scores.',
    patentHint: 'Event-graph aware UI exchange and loss detection pipeline.',
    copyrightHint: 'Validation and reporting module for event-preserving exports.',
    revision: 'Represent events explicitly in the adapter capability matrix.',
  },
  transitions: {
    claim: 'Transitions are a behavior channel and should not be flattened into static rendering.',
    problem: 'State changes disappear when the exporter only emits visual widgets.',
    hypothesis: 'Transition loss becomes visible if the benchmark includes stateful UI samples and transition checks.',
    paperHint: 'Show that transition retention is separable from layout fidelity.',
    patentHint: 'Cross-platform transition-preserving UI IR with explicit loss reporting.',
    copyrightHint: 'Benchmark case pack and transition-loss report generator.',
    revision: 'Add transition support or classify it as explicit fallback.',
  },
  bindings: {
    claim: 'Binding semantics must be preserved or surfaced as explicit loss, especially for runtime bindings.',
    problem: 'A UI can look correct while losing data-flow or state-binding semantics.',
    hypothesis: 'Runtime bindings are detectable separately from static token/content bindings and should be judged differently.',
    paperHint: 'Separate static token bindings from runtime bindings and measure the delta.',
    patentHint: 'Binding classification and loss-aware adapter gating for UI IR.',
    copyrightHint: 'Binding classifier and research output renderer.',
    revision: 'Treat runtime binding support as a distinct capability and keep static bindings loss-free.',
  },
  projection: {
    claim: 'Code markers alone are not sufficient for semantic preservation.',
    problem: 'The generated code can contain expected symbols while still failing the higher-level intent test.',
    hypothesis: 'Projection markers should be interpreted as evidence, not proof, and combined with semantic scoring.',
    paperHint: 'Compare marker-based projection scores with semantic fallback judgments.',
    patentHint: 'Dual-channel validation: structural marker checks plus semantic arbitration.',
    copyrightHint: 'Rendered code analyzer and report builder.',
    revision: 'Repair exporter markers or revise the marker map for the target platform.',
  },
  default: {
    claim: 'The current theory envelope is incomplete and needs refinement.',
    problem: 'The report fails outside a named category.',
    hypothesis: 'The validator needs a narrower or deeper category definition.',
    paperHint: 'Document the missing boundary as a limitation section.',
    patentHint: 'Capture the boundary as a claim limitation and fallback path.',
    copyrightHint: 'Research note bundle and summary renderer.',
    revision: 'Refine the validator taxonomy and re-run the benchmark.',
  },
})

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clone(value) {
  if (value == null || typeof value !== 'object') return value
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function isoDate(value) {
  if (!value) return new Date().toISOString().slice(0, 10)
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? new Date().toISOString().slice(0, 10) : date.toISOString().slice(0, 10)
}

function firstLoss(report) {
  return Array.isArray(report?.losses) ? report.losses[0] : null
}

function resolveCategory(report) {
  const explicit = String(report?.theoryDelta?.category || firstLoss(report)?.field || 'default')
  if (explicit.includes('slots')) return 'slots'
  if (explicit.includes('state')) return 'state'
  if (explicit.includes('events')) return 'events'
  if (explicit.includes('transitions')) return 'transitions'
  if (explicit.includes('bindings')) return 'bindings'
  if (explicit.includes('projection')) return 'projection'
  return explicit in CATEGORY_PROFILES ? explicit : 'default'
}

function profileFor(category) {
  return CATEGORY_PROFILES[category] || CATEGORY_PROFILES.default
}

function summarizeLosses(report) {
  return Array.isArray(report?.losses)
    ? report.losses.map((loss) => ({
        field: loss.field,
        path: loss.path,
        reason: loss.reason,
        severity: loss.severity,
      }))
    : []
}

function buildEvidence(report) {
  return {
    reportVersion: report.version || null,
    verdict: report.verdict || null,
    caseId: report.caseId || null,
    target: report.platform || null,
    overallScore: report.overallScore ?? null,
    structuralScore: report.structuralScore ?? null,
    semanticScore: report.semanticScore ?? null,
    semanticMethod: report.semanticMethod || null,
    criticalLossCount: report.criticalLossCount ?? null,
    losses: summarizeLosses(report),
    capabilitySnapshot: clone(report.capabilitySnapshot || null),
    metrics: clone(report.metrics || {}),
  }
}

function buildObservation(report, category) {
  const loss = firstLoss(report)
  const semantic = report.semanticObservation ? String(report.semanticObservation) : ''
  const lossText = loss ? loss.reason : 'no explicit loss recorded'
  if (semantic) return semantic + ' | ' + lossText
  return lossText
}

function buildConclusion(report, category) {
  if (report.verdict === 'pass') return 'Current theory envelope holds for this case.'
  if (report.theoryDelta && report.theoryDelta.rootCause) return report.theoryDelta.rootCause
  return profileFor(category).revision
}

function buildCounterexample(report) {
  const loss = firstLoss(report)
  if (!loss) return 'No explicit counterexample captured.'
  return loss.reason
}

function buildExperiment(report) {
  return `Validate ${report.caseId || 'case'} on ${report.platform || 'unknown'} using benchmarked projection and semantic scoring.`
}

function buildClaim(report, category) {
  return profileFor(category).claim
}

function buildProblem(report, category) {
  return profileFor(category).problem
}

function buildHypothesis(report, category) {
  return profileFor(category).hypothesis
}

function buildHints(category) {
  const profile = profileFor(category)
  return {
    paperHint: profile.paperHint,
    patentHint: profile.patentHint,
    copyrightHint: profile.copyrightHint,
  }
}

export function createResearchNoteFromReport(report, options = {}) {
  if (!report || report.verdict === 'pass') return null
  const category = resolveCategory(report)
  const profile = profileFor(category)
  const hints = buildHints(category)
  const noteDate = isoDate(options.date || options.generatedAt || options.now || Date.now())

  return {
    version: UI_IR_RESEARCH_VERSION,
    date: noteDate,
    caseId: report.caseId || 'case',
    target: report.platform || 'unknown',
    category,
    claim: buildClaim(report, category),
    problem: buildProblem(report, category),
    hypothesis: buildHypothesis(report, category),
    experiment: buildExperiment(report),
    observation: buildObservation(report, category),
    conclusion: buildConclusion(report, category),
    evidence: buildEvidence(report),
    counterexample: buildCounterexample(report),
    revision: report.theoryDelta?.nextRevision || profile.revision,
    paperHint: hints.paperHint,
    patentHint: hints.patentHint,
    copyrightHint: hints.copyrightHint,
    theoryDelta: clone(report.theoryDelta || null),
  }
}

function formatLossLine(loss) {
  return '- ' + loss.field + ': ' + loss.reason
}

function formatCapabilityCell(value) {
  if (value === true) return 'yes'
  if (value === false) return 'no'
  if (value == null) return 'n/a'
  return String(value)
}

function renderCapabilityMatrixMarkdown(snapshot) {
  if (!snapshot) return ''
  const fields = ['structure', 'tokens', 'content', 'assets', 'slots', 'state', 'events', 'transitions', 'bindings', 'accessibility', 'projection']
  const lines = [
    '| Capability | Source | Target | Retained |',
    '| --- | --- | --- | --- |',
  ]
  for (const field of fields) {
    lines.push(
      '| ' + field + ' | ' +
        formatCapabilityCell(snapshot.source?.[field]) + ' | ' +
        formatCapabilityCell(snapshot.target?.[field]) + ' | ' +
        formatCapabilityCell(snapshot.retained?.[field]) + ' |',
    )
  }
  if (Array.isArray(snapshot.missing) && snapshot.missing.length > 0) {
    lines.push('')
    lines.push('Missing: ' + snapshot.missing.join(', '))
  }
  return lines.join('\n')
}

function buildCapabilityBoundarySummary(notes) {
  const counts = new Map()
  for (const note of notes || []) {
    const missing = note?.evidence?.capabilitySnapshot?.missing || []
    for (const field of missing) {
      counts.set(field, (counts.get(field) || 0) + 1)
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([field, count]) => ({ field, count }))
}

export function renderResearchNoteMarkdown(note) {
  if (!note) return ''
  const losses = Array.isArray(note.evidence?.losses) ? note.evidence.losses : []
  return [
    `# Research Note`,
    ``,
    `- Date: ${note.date}`,
    `- Case: ${note.caseId}`,
    `- Target: ${note.target}`,
    `- Category: ${note.category}`,
    ``,
    `## Claim`,
    note.claim,
    ``,
    `## Problem`,
    note.problem,
    ``,
    `## Hypothesis`,
    note.hypothesis,
    ``,
    `## Experiment`,
    note.experiment,
    ``,
    `## Observation`,
    note.observation,
    ``,
    `## Conclusion`,
    note.conclusion,
    ``,
    `## Evidence`,
    `- Report version: ${note.evidence?.reportVersion || 'n/a'}`,
    `- Verdict: ${note.evidence?.verdict || 'n/a'}`,
    `- Overall score: ${note.evidence?.overallScore ?? 'n/a'}`,
    `- Semantic method: ${note.evidence?.semanticMethod || 'n/a'}`,
    ...losses.length ? [`- Losses:`, ...losses.map(formatLossLine)] : [`- Losses: none`],
    ``,
    `## Capability Matrix`,
    note.evidence?.capabilitySnapshot ? renderCapabilityMatrixMarkdown(note.evidence.capabilitySnapshot) : 'n/a',
    ``,
    `## Counterexample`,
    note.counterexample,
    ``,
    `## Revision`,
    note.revision,
    ``,
    `## Paper`,
    note.paperHint,
    ``,
    `## Patent`,
    note.patentHint,
    ``,
    `## Software Copyright`,
    note.copyrightHint,
    ``,
  ].join('\n')
}

export function createResearchBundleFromBenchmark(summary, options = {}) {
  const reports = Array.isArray(summary?.reports) ? summary.reports : []
  const notes = reports.map((report) => createResearchNoteFromReport(report, options)).filter(Boolean)
  const gaps = Array.isArray(summary?.theoryDeltas) ? summary.theoryDeltas.map((delta) => clone(delta)) : []
  const baselineComparisons = Array.isArray(options.baselineComparisons) ? clone(options.baselineComparisons) : []
  const bundle = {
    version: UI_IR_RESEARCH_VERSION,
    generatedAt: isoDate(options.date || options.generatedAt || options.now || Date.now()),
    notes,
    gaps,
    capabilityBoundary: buildCapabilityBoundarySummary(notes),
  }
  if (baselineComparisons.length > 0) bundle.baselineComparisons = baselineComparisons
  bundle.publication = createPublicationDraftsFromBundle(bundle)
  bundle.markdown = renderResearchBundleMarkdown(bundle)
  return bundle
}

export function renderResearchBundleMarkdown(bundle) {
  if (!bundle) return ''
  const lines = [
    `# Research Notes`,
    ``,
    `- Generated at: ${bundle.generatedAt || 'n/a'}`,
    `- Notes: ${Array.isArray(bundle.notes) ? bundle.notes.length : 0}`,
    `- Theory gaps: ${Array.isArray(bundle.gaps) ? bundle.gaps.length : 0}`,
    ``,
  ]

  if (Array.isArray(bundle.capabilityBoundary) && bundle.capabilityBoundary.length > 0) {
    lines.push(`## Capability Boundary`)
    for (const item of bundle.capabilityBoundary) {
      lines.push(`- ${item.field}: ${item.count}`)
    }
    lines.push('')
  }

  if (Array.isArray(bundle.baselineComparisons) && bundle.baselineComparisons.length > 0) {
    lines.push('## Baseline Comparison')
    lines.push('- Scope: schema-level semantic channel coverage')
    for (const item of bundle.baselineComparisons) {
      const variants = Array.isArray(item?.comparison?.variants) ? item.comparison.variants : []
      const values = variants.map((variant) => variant.id + ': ' + Number(variant.coverage || 0).toFixed(3)).join(', ')
      lines.push('- ' + (item?.family || 'unknown') + ': ' + values)
    }
    lines.push('')
  }

  const publication = bundle.publication || {}
  const drafts = [publication.paper, publication.patent, publication.copyright].filter(Boolean)
  if (drafts.length > 0) {
    lines.push('## Publication Materials')
    for (const draft of drafts) {
      lines.push(`- ${draft.title}: ${draft.filename}`)
    }
    lines.push('')
  }

  for (const gap of bundle.gaps || []) {
    lines.push(`## Gap: ${gap.category || 'unknown'}`)
    lines.push(`- Status: ${gap.status || 'n/a'}`)
    lines.push(`- Occurrences: ${gap.occurrences ?? 'n/a'}`)
    lines.push(`- Revision required: ${gap.revisionRequired ? 'yes' : 'no'}`)
    if (gap.nextRevision) lines.push(`- Next revision: ${gap.nextRevision}`)
    lines.push('')
  }

  for (const note of bundle.notes || []) {
    lines.push(renderResearchNoteMarkdown(note).trimEnd())
    lines.push('')
  }

  return lines.join('\n')
}
