import { createUiIrDocument, renderComposeKt, renderFlutterDart, renderSwiftUi } from './index.js'
import { renderWebHtml } from './research-export.js'
import { runUiIrBenchmark } from './validation.js'
import { createBenchmarkManifest } from './protocol.js'
import { createDatasetManifest } from './dataset.js'

export const UI_IR_STANDARD_BENCHMARK_VERSION = '0.1'

export const UI_IR_STANDARD_BENCHMARK_FAMILIES = Object.freeze([
  'static-page',
  'reusable-card',
  'interactive-form',
])

export const UI_IR_STANDARD_BENCHMARK_PLATFORMS = Object.freeze([
  'compose',
  'swiftui',
  'flutter',
  'web',
])

export const UI_IR_ABLATION_CHANNELS = Object.freeze([
  'slots',
  'state',
  'events',
  'transitions',
  'bindings',
  'accessibility',
])

const BENCHMARK_CAPABILITIES = Object.freeze({
  compose: ['structure', 'tokens', 'assets', 'content'],
  swiftui: ['structure', 'tokens', 'assets', 'content'],
  flutter: ['structure', 'tokens', 'assets', 'content'],
  web: ['structure', 'tokens', 'assets', 'content'],
})

const SEMANTIC_CHANNELS = Object.freeze([
  'structure',
  'tokens',
  'content',
  'assets',
  'slots',
  'state',
  'events',
  'transitions',
  'bindings',
  'accessibility',
])

const BASELINE_VARIANTS = Object.freeze([
  {
    id: 'screenshot-only',
    supportedChannels: [],
    limitations: 'This source representation does not measure pixels, runtime behavior, or recoverable semantics.',
  },
  {
    id: 'structure-only-ir',
    supportedChannels: ['structure'],
    limitations: 'This source representation does not measure tokens, content, assets, or runtime behavior.',
  },
  {
    id: 'token-only-export',
    supportedChannels: ['tokens'],
    limitations: 'This source representation does not measure layout, content, assets, or runtime behavior.',
  },
  {
    id: 'ui-ir-full-channel',
    supportedChannels: SEMANTIC_CHANNELS,
    limitations: 'This source-level comparison does not measure generated pixels, compilation, or device runtime behavior.',
  },
])

function clone(value) {
  if (value == null || typeof value !== 'object') return value
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function benchmarkMetadata(name) {
  return {
    sourceTool: 'ui-ir-standard-benchmark',
    sourceFormat: 'ui-json',
    benchmark: name,
    sourceId: 'synthetic:' + name,
    importedAt: '2026-09-19',
  }
}

function benchmarkOptions(name) {
  return {
    sourceUiMdPath: 'benchmarks/' + name + '/UI.md',
    provenance: benchmarkMetadata(name),
    lossBudget: { allowed: [], records: [] },
    capabilities: BENCHMARK_CAPABILITIES,
  }
}

function createStaticPage(tokens) {
  return createUiIrDocument({
    name: 'static-page',
    tokens,
    ...benchmarkOptions('static-page'),
    screen: {
      id: 'root',
      type: 'List',
      props: { gap: 'lg' },
      children: [
        {
          id: 'static-summary',
          type: 'Card',
          props: { variant: 'flat', radius: 'card' },
          children: [
            {
              id: 'static-title',
              type: 'Text',
              props: { content: 'Static summary', size: 'title', weight: 'bold' },
            },
            {
              id: 'static-description',
              type: 'Text',
              props: { content: 'A deterministic page with tokens, content, and an asset.', size: 'base', weight: 'regular' },
            },
            {
              id: 'static-image',
              type: 'Image',
              props: { src: 'asset://static-summary', variant: 'flat', radius: 'card' },
            },
          ],
        },
      ],
    },
  })
}

function createReusableCard(tokens) {
  const document = createUiIrDocument({
    name: 'reusable-card',
    tokens,
    ...benchmarkOptions('reusable-card'),
    screen: {
      id: 'root',
      type: 'List',
      props: { gap: 'md' },
      children: [
        {
          id: 'reusable-card',
          type: 'Card',
          props: { variant: 'concave', radius: 'card' },
          children: [],
        },
      ],
    },
  })

  document.screen.children[0].slots = {
    leading: [
      {
        id: 'reusable-card-title',
        kind: 'Content',
        legacyType: 'Text',
        contentKind: 'text',
        text: 'Reusable card title',
        props: { content: 'Reusable card title', size: 'lg', weight: 'bold' },
      },
    ],
    trailing: [
      {
        id: 'reusable-card-action',
        kind: 'Component',
        legacyType: 'Button',
        component: 'Button',
        props: { label: 'Open', variant: 'convex', radius: 'btn', fullWidth: false },
        children: [],
      },
    ],
  }

  return document
}

function createInteractiveForm(tokens) {
  return createUiIrDocument({
    name: 'interactive-form',
    tokens,
    ...benchmarkOptions('interactive-form'),
    screen: {
      id: 'root',
      type: 'List',
      props: { gap: 'md' },
      children: [
        {
          id: 'form-title',
          type: 'Text',
          props: { content: 'Account form', size: 'title', weight: 'bold' },
        },
        {
          id: 'form-email',
          type: 'Input',
          props: { placeholder: 'Email', disabled: false },
        },
        {
          id: 'form-error',
          type: 'Text',
          props: { content: 'Email is invalid', size: 'sm', weight: 'regular' },
        },
        {
          id: 'form-submit',
          type: 'Button',
          props: { label: 'Submit', variant: 'convex', radius: 'btn', disabled: true },
        },
      ],
    },
    states: [
      { id: 'state:form:loading', kind: 'State', nodeId: 'form', name: 'loading', type: 'boolean', value: true, default: false },
      { id: 'state:form:error', kind: 'State', nodeId: 'form', name: 'error', type: 'string', value: 'email-invalid', default: '' },
      { id: 'state:form:disabled', kind: 'State', nodeId: 'form', name: 'disabled', type: 'boolean', value: true, default: false },
    ],
    events: [
      { id: 'event:form:email-change', kind: 'Event', nodeId: 'form-email', name: 'email-change', trigger: 'change' },
      { id: 'event:form:submit', kind: 'Event', nodeId: 'form-submit', name: 'submit', trigger: 'tap' },
    ],
    transitions: [
      { id: 'transition:form:submit', kind: 'Transition', nodeId: 'form', event: 'event:form:submit', from: 'state:form:loading', to: 'state:form:error' },
    ],
    bindings: [
      { id: 'binding:form:email', kind: 'Binding', nodeId: 'form-email', target: 'props.value', source: 'state:form.email', mode: 'state' },
      { id: 'binding:form:submit', kind: 'Binding', nodeId: 'form-submit', target: 'props.disabled', source: 'state:form.disabled', mode: 'state' },
    ],
  })
}

const FAMILY_FACTORIES = Object.freeze({
  'static-page': createStaticPage,
  'reusable-card': createReusableCard,
  'interactive-form': createInteractiveForm,
})

function renderPlatformCode(document, platform) {
  if (platform === 'compose') return renderComposeKt(document)
  if (platform === 'swiftui') return renderSwiftUi(document)
  if (platform === 'flutter') return renderFlutterDart(document)
  if (platform === 'web') return renderWebHtml(document)
  throw new Error('unsupported benchmark platform: ' + platform)
}

export function createStandardUiIrBenchmarkCases(tokens = {}) {
  const cases = []
  for (const family of UI_IR_STANDARD_BENCHMARK_FAMILIES) {
    for (const platform of UI_IR_STANDARD_BENCHMARK_PLATFORMS) {
      const sourceDoc = FAMILY_FACTORIES[family](clone(tokens))
      cases.push({
        caseId: family + '.' + platform,
        family,
        platform,
        sourceDoc,
        projectedCode: renderPlatformCode(sourceDoc, platform),
      })
    }
  }
  return cases
}

function removeAblatedChannel(document, channel) {
  const next = clone(document)
  const field = channel === 'state' ? 'states' : channel
  if (['states', 'events', 'transitions', 'bindings'].includes(field)) next[field] = []
  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    if (channel === 'slots') delete node.slots
    if (channel === 'accessibility') delete node.accessibility
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child)
    for (const slot of Object.values(node.slots || {})) {
      for (const child of Array.isArray(slot) ? slot : []) visit(child)
    }
  }
  visit(next.screen)
  next.provenance = { ...(next.provenance || {}), ablationChannel: channel }
  return next
}

export function createStandardUiIrAblationCases(tokens = {}) {
  const baseCases = createStandardUiIrBenchmarkCases(tokens)
  const variants = []
  for (const baseCase of baseCases) {
    const baseManifest = createBenchmarkManifest({
      caseId: baseCase.caseId,
      family: baseCase.family,
      target: baseCase.platform,
      document: baseCase.sourceDoc,
      artifact: baseCase.projectedCode,
      provenance: baseCase.sourceDoc?.provenance,
    })
    for (const channel of UI_IR_ABLATION_CHANNELS) {
      const sourceDoc = removeAblatedChannel(baseCase.sourceDoc, channel)
      variants.push({
        caseId: baseCase.caseId + '.ablation.' + channel,
        baseCaseId: baseCase.caseId,
        family: baseCase.family,
        platform: baseCase.platform,
        ablationChannel: channel,
        activeChannels: baseManifest.activeChannels.filter((value) => value !== channel),
        sourceDoc,
        projectedCode: renderPlatformCode(sourceDoc, baseCase.platform),
      })
    }
  }
  return variants
}

function hasTokenValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (Object.prototype.hasOwnProperty.call(value, '$value') || Object.prototype.hasOwnProperty.call(value, 'value')) return true
  return Object.values(value).some(hasTokenValue)
}

function collectChannelsFromNode(node, channels) {
  if (!node || typeof node !== 'object') return
  if (node.kind === 'Content' || node.legacyType === 'Text' || typeof node.text === 'string') channels.add('content')
  if (node.kind === 'Asset' || node.legacyType === 'Image' || node.legacyType === 'Icon') channels.add('assets')
  if (node.kind === 'State') channels.add('state')
  if (node.kind === 'Event') channels.add('events')
  if (node.kind === 'Transition') channels.add('transitions')
  if (node.kind === 'Binding') channels.add('bindings')
  if (node.accessibility && typeof node.accessibility === 'object') channels.add('accessibility')
  if (node.slots && typeof node.slots === 'object') {
    channels.add('slots')
    for (const slot of Object.values(node.slots)) {
      if (Array.isArray(slot)) slot.forEach((child) => collectChannelsFromNode(child, channels))
    }
  }
  if (Array.isArray(node.children)) node.children.forEach((child) => collectChannelsFromNode(child, channels))
}

function collectSemanticChannels(document) {
  const channels = new Set()
  if (document && document.screen) {
    channels.add('structure')
    collectChannelsFromNode(document.screen, channels)
  }
  if (hasTokenValue(document?.tokens)) channels.add('tokens')
  if (Array.isArray(document?.assets) && document.assets.length > 0) channels.add('assets')
  if (Array.isArray(document?.states) && document.states.length > 0) channels.add('state')
  if (Array.isArray(document?.events) && document.events.length > 0) channels.add('events')
  if (Array.isArray(document?.transitions) && document.transitions.length > 0) channels.add('transitions')
  if (Array.isArray(document?.bindings) && document.bindings.length > 0) channels.add('bindings')
  return SEMANTIC_CHANNELS.filter((channel) => channels.has(channel))
}

export function createUiIrBaselineComparison(document) {
  const activeChannels = collectSemanticChannels(document)
  const variants = BASELINE_VARIANTS.map((variant) => {
    const retainedChannels = activeChannels.filter((channel) => variant.supportedChannels.includes(channel))
    const missingChannels = activeChannels.filter((channel) => !variant.supportedChannels.includes(channel))
    return {
      id: variant.id,
      supportedChannels: [...variant.supportedChannels],
      activeChannels: [...activeChannels],
      retainedChannels,
      missingChannels,
      coverage: activeChannels.length ? retainedChannels.length / activeChannels.length : 1,
      limitations: variant.limitations,
    }
  })

  return {
    version: UI_IR_STANDARD_BENCHMARK_VERSION,
    scope: 'schema-level semantic channel coverage',
    activeChannels,
    variants,
  }
}

export async function runStandardUiIrBenchmark(tokens = {}, options = {}) {
  const cases = createStandardUiIrBenchmarkCases(tokens)
  const ablationCases = createStandardUiIrAblationCases(tokens)
  const manifests = cases.map((benchmarkCase) => createBenchmarkManifest({
    caseId: benchmarkCase.caseId,
    family: benchmarkCase.family,
    target: benchmarkCase.platform,
    document: benchmarkCase.sourceDoc,
    artifact: benchmarkCase.projectedCode,
    workflow: options.workflows?.[benchmarkCase.caseId],
    requiredRuntimeChannels: options.requiredRuntimeChannels?.[benchmarkCase.caseId],
    provenance: benchmarkCase.sourceDoc?.provenance,
  }))
  const ablationManifests = ablationCases.map((benchmarkCase) => createBenchmarkManifest({
    caseId: benchmarkCase.caseId,
    family: benchmarkCase.family,
    target: benchmarkCase.platform,
    document: benchmarkCase.sourceDoc,
    artifact: benchmarkCase.projectedCode,
    activeChannels: benchmarkCase.activeChannels,
    provenance: benchmarkCase.sourceDoc?.provenance,
  }))
  const datasetEntries = [
    ...cases.map((benchmarkCase, index) => ({
      caseId: benchmarkCase.caseId,
      family: benchmarkCase.family,
      target: benchmarkCase.platform,
      split: options.splitByCase?.[benchmarkCase.caseId] || 'regression',
      sourcePath: 'generated/' + benchmarkCase.caseId + '/source-ui-ir.json',
      expectedArtifactPath: 'generated/' + benchmarkCase.caseId + '/projected-artifact',
      expectedWorkflowPath: options.workflows?.[benchmarkCase.caseId] ? 'generated/' + benchmarkCase.caseId + '/workflow.json' : null,
      expectedScreenshotPath: options.screenshots?.[benchmarkCase.caseId] || null,
      activeChannels: manifests[index].activeChannels,
      provenance: benchmarkCase.sourceDoc?.provenance,
      license: { status: 'internal-synthetic' },
      privacyStatus: 'redacted',
    })),
    ...ablationCases.map((benchmarkCase) => ({
      caseId: benchmarkCase.caseId,
      family: benchmarkCase.family,
      target: benchmarkCase.platform,
      split: 'regression',
      sourcePath: 'generated/' + benchmarkCase.caseId + '/source-ui-ir.json',
      expectedArtifactPath: 'generated/' + benchmarkCase.caseId + '/projected-artifact',
      expectedWorkflowPath: null,
      expectedScreenshotPath: null,
      activeChannels: benchmarkCase.activeChannels,
      provenance: { ...(benchmarkCase.sourceDoc?.provenance || {}), ablationChannel: benchmarkCase.ablationChannel },
      license: { status: 'internal-synthetic' },
      privacyStatus: 'redacted',
    })),
  ]
  const datasetManifest = createDatasetManifest(datasetEntries, {
    name: 'ui-ir-standard-benchmark',
    generatedAt: options.generatedAt,
  })
  const baselineComparisons = UI_IR_STANDARD_BENCHMARK_FAMILIES.map((family) => {
    const benchmarkCase = cases.find((item) => item.family === family)
    return {
      family,
      comparison: createUiIrBaselineComparison(benchmarkCase.sourceDoc),
    }
  })
  const suite = await runUiIrBenchmark(cases, { ...options, baselineComparisons })

  return {
    ...suite,
    cases,
    benchmark: {
      version: UI_IR_STANDARD_BENCHMARK_VERSION,
      familyCount: UI_IR_STANDARD_BENCHMARK_FAMILIES.length,
      platformCount: UI_IR_STANDARD_BENCHMARK_PLATFORMS.length,
      caseCount: cases.length,
      families: [...UI_IR_STANDARD_BENCHMARK_FAMILIES],
      platforms: [...UI_IR_STANDARD_BENCHMARK_PLATFORMS],
    },
    baselineComparisons,
    datasetManifest,
    manifests,
    ablationCases,
    ablationManifests,
  }
}

export { createWebResearchCases, createWebResearchAblationCases, createWebResearchDatasetManifest } from '../../packages/ui-ir/src/benchmarks.js'
