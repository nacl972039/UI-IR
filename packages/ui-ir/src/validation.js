import { createResearchBundleFromBenchmark, createResearchNoteFromReport } from "./research.js"
export const UI_IR_VALIDATION_VERSION = '0.1'

export const DEFAULT_CAPABILITY_MATRIX = Object.freeze({
  compose: ['structure', 'tokens', 'assets', 'content'],
  swiftui: ['structure', 'tokens', 'assets', 'content'],
  flutter: ['structure', 'tokens', 'assets', 'content'],
  web: ['structure', 'tokens', 'assets', 'content'],
})

const RUNTIME_MARKERS = Object.freeze({
  compose: {
    state: ['remember {', 'mutableStateOf('],
    events: ['onClick =', 'onValueChange =', 'onCheckedChange ='],
    bindings: ['mutableStateOf('],
    transitions: ['ui-ir-transition'],
    accessibility: ['contentDescription ='],
  },
  swiftui: {
    state: ['@State'],
    events: ['Button(action:', 'Slider(value:', 'Toggle(isOn:'],
    bindings: ['$'],
    transitions: ['ui-ir-transition'],
    accessibility: ['accessibilityLabel(', 'accessibilityHint('],
  },
  flutter: {
    state: ['StatefulWidget', 'setState('],
    events: ['onPressed:', 'onChanged:'],
    bindings: ['setState('],
    transitions: ['ui-ir-transition'],
    accessibility: ['Semantics('],
  },
  web: {
    state: ['useState(', 'addEventListener', 'onclick'],
    events: ['onclick', 'addEventListener'],
    bindings: ['useState(', 'value='],
    transitions: ['ui-ir-transition'],
    accessibility: ['aria-', 'role='],
  },
})

const PLATFORM_MARKERS = Object.freeze({
  compose: {
    Screen: ['Column('],
    List: ['Column('],
    Container: ['Card(', 'Column('],
    Card: ['Card('],
    Sheet: ['Card('],
    Component: ['Button(', 'Text(', 'Slider(', 'Switch(', 'Icon('],
    Button: ['Button('],
    Text: ['Text('],
    ProgressBar: ['LinearProgressIndicator('],
    Slider: ['Slider('],
    Switch: ['Switch('],
    Icon: ['Icon('],
    Image: ['Image(', 'Text('],
  },
  swiftui: {
    Screen: ['VStack('],
    List: ['VStack('],
    Container: ['VStack('],
    Card: ['VStack('],
    Sheet: ['VStack('],
    Component: ['Button(', 'Text(', 'Slider(', 'Toggle(', 'Image('],
    Button: ['Button('],
    Text: ['Text('],
    ProgressBar: ['ProgressView(value:'],
    Slider: ['Slider(value:'],
    Switch: ['Toggle('],
    Icon: ['Image(systemName:'],
    Image: ['AsyncImage('],
  },
  flutter: {
    Screen: ['Column('],
    List: ['Column('],
    Container: ['Column('],
    Card: ['Card(', 'Column('],
    Sheet: ['Card(', 'Column('],
    Component: ['ElevatedButton(', 'Text(', 'Slider(', 'Switch(', 'Icon('],
    Button: ['ElevatedButton('],
    Text: ['Text('],
    ProgressBar: ['LinearProgressIndicator('],
    Slider: ['Slider('],
    Switch: ['Switch('],
    Icon: ['Icon(Icons.'],
    Image: ['Image.network(', 'Image.asset('],
  },
  web: {
    Screen: ['display:flex'],
    List: ['display:flex'],
    Container: ['background:'],
    Card: ['class="card"', 'box-shadow'],
    Sheet: ['class="sheet"', 'box-shadow'],
    Component: ['<button', '<div', '<input'],
    Button: ['<button'],
    Text: ['class="txt"'],
    ProgressBar: ['class="progress"'],
    Slider: ['class="slider"'],
    Switch: ['class="switch"'],
    Icon: ['class="icon"'],
    Image: ['<img'],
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

function normalizeCapabilityList(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((entry) => typeof entry === 'string' && entry))]
}

function categorizeBinding(binding) {
  if (!isRecord(binding)) return 'unknown'
  const mode = String(binding.mode || '').toLowerCase()
  if (mode === 'token' || mode === 'content' || mode === 'asset') return 'static'
  if (mode === 'state' || mode === 'event' || mode === 'transition' || mode === 'binding') return 'runtime'

  const source = String(binding.source || '')
  const target = String(binding.target || '')
  if (
    source.startsWith('tokens.') ||
    source.startsWith('content:') ||
    source.startsWith('asset:') ||
    source.startsWith('glyph:')
  ) {
    return 'static'
  }
  if (
    source.startsWith('state:') ||
    source.startsWith('event:') ||
    target === 'event' ||
    target.startsWith('state.') ||
    target.startsWith('event.')
  ) {
    return 'runtime'
  }
  return 'runtime'
}

function collectNodeSignals(node, out) {
  if (!isRecord(node)) return out
  const kind = String(node.kind || node.legacyType || node.component || node.type || 'Component')
  out.nodeTypes.add(kind)
  if (kind === 'Screen') out.hasScreen = true
  if (kind === 'Content' || kind === 'Text') out.textCount += 1
  if (kind === 'State') out.stateCount += 1
  if (kind === 'Event') out.eventCount += 1
  if (kind === 'Binding') {
    out.bindingCount += 1
    out.runtimeBindingCount += 1
  }
  if (kind === 'Asset') out.assetCount += 1
  if (isRecord(node.accessibility)) out.accessibilityCount += 1
  if (isRecord(node.slots)) {
    out.slotCount += Object.values(node.slots).reduce((count, slotValue) => count + (Array.isArray(slotValue) ? slotValue.length : 0), 0)
    out.slotNodeCount += 1
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) collectNodeSignals(child, out)
  }
  return out
}

function countTokenSignals(tokens, out) {
  if (!isRecord(tokens)) return out
  for (const value of Object.values(tokens)) {
    if (isRecord(value) && (Object.prototype.hasOwnProperty.call(value, '$value') || Object.prototype.hasOwnProperty.call(value, 'value'))) {
      out.tokenEntryCount += 1
      out.tokenGroupCount += 1
      continue
    }
    if (isRecord(value)) {
      out.tokenGroupCount += 1
      countTokenSignals(value, out)
    }
  }
  return out
}

function createSourceSignals(doc) {
  const out = {
    nodeTypes: new Set(),
    hasScreen: false,
    tokenGroupCount: 0,
    tokenEntryCount: 0,
    textCount: 0,
    stateCount: 0,
    eventCount: 0,
    bindingCount: 0,
    runtimeBindingCount: 0,
    staticBindingCount: 0,
    transitionCount: 0,
    assetCount: 0,
    slotCount: 0,
    slotNodeCount: 0,
    accessibilityCount: 0,
    provenancePresent: false,
    lossBudgetPresent: false,
    capabilitiesPresent: false,
  }

  if (isRecord(doc)) {
    out.provenancePresent = isRecord(doc.provenance)
    out.lossBudgetPresent = isRecord(doc.lossBudget)
    out.capabilitiesPresent = isRecord(doc.capabilities)
    if (isRecord(doc.tokens)) countTokenSignals(doc.tokens, out)
    if (isRecord(doc.screen)) collectNodeSignals(doc.screen, out)
    if (Array.isArray(doc.states)) out.stateCount += doc.states.length
    if (Array.isArray(doc.events)) out.eventCount += doc.events.length
    if (Array.isArray(doc.bindings)) {
      for (const binding of doc.bindings) {
        out.bindingCount += 1
        if (categorizeBinding(binding) === 'runtime') out.runtimeBindingCount += 1
        else out.staticBindingCount += 1
      }
    }
    if (Array.isArray(doc.transitions)) out.transitionCount += doc.transitions.length
  }

  return out
}

function expectedMarkersForType(platform, kind) {
  const platformMap = PLATFORM_MARKERS[platform] || {}
  return platformMap[kind] || platformMap.Component || []
}

function collectProjectionExpectations(doc, platform) {
  const uniqueKinds = new Set()

  function walk(node) {
    if (!isRecord(node)) return
    const kind = String(node.kind || node.legacyType || node.component || node.type || 'Component')
    uniqueKinds.add(kind)
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child)
    }
  }

  if (isRecord(doc?.screen)) walk(doc.screen)

  const expected = []
  for (const kind of uniqueKinds) {
    const markers = expectedMarkersForType(platform, kind)
    if (markers.length) expected.push({ kind, markers })
  }
  return expected
}

function analyzeProjection(doc, platform, projectedCode) {
  const expected = collectProjectionExpectations(doc, platform)
  const missing = []
  let matched = 0

  // Markers inside comments are documentation, not executable projection evidence.
  const executableCode = String(projectedCode || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1')

  for (const item of expected) {
    const hit = item.markers.some((marker) => executableCode.includes(marker))
    if (hit) matched += 1
    else missing.push(item)
  }

  const sourceTexts = []
  function collectText(node) {
    if (!isRecord(node)) return
    const text = node.kind === 'Content' ? node.text : node.props?.content
    if (typeof text === 'string' && text.trim()) sourceTexts.push(text.trim())
    if (Array.isArray(node.children)) node.children.forEach(collectText)
  }
  collectText(doc?.screen)
  const missingContent = sourceTexts.filter((text) => !executableCode.includes(text))

  const expectedCount = expected.length
  const contentScore = sourceTexts.length ? (sourceTexts.length - missingContent.length) / sourceTexts.length : 1
  const projectionScore = expectedCount ? (matched / expectedCount) * contentScore : contentScore
  return { projectionScore, expectedCount, matchedCount: matched, missing, missingContent }
}

function buildLoss(path, field, reason, fallback, severity = 'critical', target = undefined) {
  return { path, field, reason, fallback, severity, target }
}

function lossCategory(loss) {
  const value = String(loss?.field || loss?.path || 'unknown')
  if (value.includes('slots')) return 'slots'
  if (value.includes('state')) return 'state'
  if (value.includes('events')) return 'events'
  if (value.includes('transitions')) return 'transitions'
  if (value.includes('bindings')) return 'bindings'
  if (value.includes('projection')) return 'projection'
  if (value.includes('provenance')) return 'provenance'
  if (value.includes('lossBudget')) return 'lossBudget'
  if (value.includes('capabilities')) return 'capabilities'
  if (value.includes('accessibility')) return 'accessibility'
  return value
}

function deriveTheoryDelta(report) {
  if (report.verdict === 'pass') return null
  const firstLoss = report.losses[0]
  if (!firstLoss) {
    return {
      category: 'unknown',
      occurrences: 1,
      status: 'needs-revision',
      revisionRequired: true,
      assumption: 'projection and source semantics should align',
      prediction: 'validation should pass',
      observation: 'score fell below threshold without an explicit loss entry',
      rootCause: 'unclassified validation gap',
      nextRevision: 'expand the validator to classify the missing signal explicitly',
    }
  }

  if (firstLoss.field === 'slots') {
    return {
      category: 'slots',
      occurrences: 1,
      status: 'needs-revision',
      revisionRequired: true,
      assumption: 'the target platform can preserve named slot semantics',
      prediction: 'slot-preserving export should keep the UI equivalence intact',
      observation: firstLoss.reason,
      rootCause: 'slot semantics are not represented by the current target projection',
      nextRevision: 'either add slot-aware projection or declare the slot loss explicitly in the loss budget',
    }
  }

  if (firstLoss.field === 'projection') {
    return {
      category: 'projection',
      occurrences: 1,
      status: 'needs-revision',
      revisionRequired: true,
      assumption: 'the emitted code should carry the expected component signal set',
      prediction: 'projection markers should be present in the rendered artifact',
      observation: firstLoss.reason,
      rootCause: 'the projection dropped a required component signal',
      nextRevision: 'repair the exporter or update the marker map for the target platform',
    }
  }

  return {
    category: lossCategory(firstLoss),
    occurrences: 1,
    status: 'needs-revision',
    revisionRequired: true,
    assumption: 'the current theory envelope is complete enough to score the case',
    prediction: 'the case should meet the threshold',
    observation: firstLoss.reason,
    rootCause: firstLoss.field + ' loss',
    nextRevision: 'tighten the schema or downgrade the capability claim for this target',
  }
}

function validateMetadata(doc, platform, capabilityMatrix, sourceSignals) {
  const losses = []
  const targetCapabilities = normalizeCapabilityList(capabilityMatrix?.[platform] || DEFAULT_CAPABILITY_MATRIX[platform] || [])

  if (!sourceSignals.provenancePresent) {
    losses.push(buildLoss('document.provenance', 'provenance', 'source document is missing provenance metadata', 'mark the document origin explicitly', 'critical', platform))
  }
  if (!sourceSignals.lossBudgetPresent) {
    losses.push(buildLoss('document.lossBudget', 'lossBudget', 'source document is missing a loss budget', 'add an explicit loss budget envelope', 'critical', platform))
  }
  if (!sourceSignals.capabilitiesPresent) {
    losses.push(buildLoss('document.capabilities', 'capabilities', 'source document does not declare target capabilities', 'add capability declarations per platform', 'critical', platform))
  }

  if (sourceSignals.slotCount > 0 && !targetCapabilities.includes('slots')) {
    losses.push(buildLoss('screen.slots', 'slots', 'target platform does not declare slot support', 'serialize the slot semantics as an explicit loss or add a slot-aware adapter', 'critical', platform))
  }

  if (sourceSignals.stateCount > 0 && !targetCapabilities.includes('state')) {
    losses.push(buildLoss('screen.state', 'state', 'target platform does not declare state support for this channel', 'carry state in an explicit fallback or add target support', 'critical', platform))
  }

  if (sourceSignals.eventCount > 0 && !targetCapabilities.includes('events')) {
    losses.push(buildLoss('screen.events', 'events', 'target platform does not declare event support for this channel', 'carry events in an explicit fallback or add target support', 'critical', platform))
  }

  if (sourceSignals.transitionCount > 0 && !targetCapabilities.includes('transitions')) {
    losses.push(buildLoss('screen.transitions', 'transitions', 'target platform does not declare transition support for this channel', 'carry transitions in an explicit fallback or add target support', 'critical', platform))
  }

  if (sourceSignals.runtimeBindingCount > 0 && !targetCapabilities.includes('bindings')) {
    losses.push(buildLoss('screen.bindings', 'bindings', 'target platform does not declare binding support for this channel', 'carry bindings in an explicit fallback or add target support', 'critical', platform))
  }

  if (sourceSignals.accessibilityCount > 0 && !targetCapabilities.includes('accessibility')) {
    losses.push(buildLoss('screen.accessibility', 'accessibility', 'target platform does not declare accessibility support for this channel', 'carry accessibility in an explicit fallback or add target support', 'warn', platform))
  }

  return { losses, targetCapabilities }
}

function computeMetadataScore(losses) {
  let score = 1
  for (const loss of losses) {
    if (loss.severity === 'critical') score -= 0.2
    else if (loss.severity === 'warn') score -= 0.05
  }
  return Math.max(0, score)
}

function buildCapabilitySnapshot(sourceSignals, targetCapabilities, losses, projection) {
  const capabilityFields = ['structure', 'tokens', 'content', 'assets', 'slots', 'state', 'events', 'transitions', 'bindings', 'accessibility', 'projection']
  const lossFields = new Set(losses.map((loss) => loss.field))
  const sourceCapabilities = {}
  const targetCapabilitiesMap = {}
  const retained = {}
  const missing = []

  for (const field of capabilityFields) {
    const sourceHas = field === 'structure'
      ? sourceSignals.hasScreen || sourceSignals.nodeTypes.size > 0
      : field === 'tokens'
        ? sourceSignals.tokenEntryCount > 0
        : field === 'content'
          ? sourceSignals.textCount > 0
          : field === 'assets'
            ? sourceSignals.assetCount > 0
            : field === 'slots'
      ? sourceSignals.slotCount > 0
      : field === 'state'
        ? sourceSignals.stateCount > 0
        : field === 'events'
          ? sourceSignals.eventCount > 0
          : field === 'transitions'
            ? sourceSignals.transitionCount > 0
            : field === 'bindings'
            ? sourceSignals.runtimeBindingCount > 0
              : field === 'accessibility'
                ? sourceSignals.accessibilityCount > 0
                : field === 'projection'
                  ? (projection?.expectedCount || 0) > 0
                  : false

    const targetHas = field === 'projection' ? true : targetCapabilities.includes(field)
    sourceCapabilities[field] = sourceHas
    targetCapabilitiesMap[field] = targetHas
    retained[field] = sourceHas ? !lossFields.has(field) : null
    if (sourceHas && !targetHas) missing.push(field)
  }

  return {
    source: sourceCapabilities,
    target: targetCapabilitiesMap,
    retained,
    missing,
  }
}

function buildReport({
  caseId,
  platform,
  sourceDoc,
  projectedCode,
  semanticScore,
  semanticObservation,
  semanticMethod,
  capabilityMatrix,
}) {
  const sourceSignals = createSourceSignals(sourceDoc)
  const metadata = validateMetadata(sourceDoc, platform, capabilityMatrix, sourceSignals)
  const projection = analyzeProjection(sourceDoc, platform, String(projectedCode || ''))

  for (const missing of projection.missing) {
    metadata.losses.push(
      buildLoss(
        'projection.' + missing.kind,
        'projection',
        platform + ' projection is missing expected signal(s) for ' + missing.kind,
        'restore the missing code marker or annotate the loss explicitly',
        'critical',
        platform,
      ),
    )
  }

  if (projection.missingContent.length > 0) {
    metadata.losses.push(
      buildLoss(
        'screen.content',
        'content',
        'projected artifact does not retain source content: ' + projection.missingContent.join(', '),
        'restore the source content or declare an explicit content loss',
        'critical',
        platform,
      ),
    )
  }

  const metadataScore = computeMetadataScore(metadata.losses)
  const projectionScore = projection.projectionScore
  const resolvedSemanticScore = typeof semanticScore === 'number' ? semanticScore : projectionScore
  const structuralScore = Math.max(0, 0.6 * metadataScore + 0.4 * projectionScore)
  const overallScore = Math.max(0, 0.6 * structuralScore + 0.4 * resolvedSemanticScore)
  const criticalLossCount = metadata.losses.filter((loss) => loss.severity === 'critical').length
  const capabilitySnapshot = buildCapabilitySnapshot(sourceSignals, metadata.targetCapabilities, metadata.losses, projection)
  const verdict = criticalLossCount > 0 || overallScore < 0.85 ? 'fail' : 'pass'

  const report = {
    version: UI_IR_VALIDATION_VERSION,
    caseId,
    platform,
    verdict,
    overallScore,
    structuralScore,
    semanticScore: resolvedSemanticScore,
    semanticMethod: semanticMethod || 'deterministic-fallback',
    criticalLossCount,
    losses: metadata.losses,
    capabilitySnapshot,
    metrics: {
      metadataScore,
      projectionScore,
      structuralScore,
      semanticScore: resolvedSemanticScore,
      targetCapabilities: metadata.targetCapabilities,
      expectedSignals: projection.expectedCount,
      matchedSignals: projection.matchedCount,
      sourceNodeTypes: Array.from(sourceSignals.nodeTypes).sort(),
      stateCount: sourceSignals.stateCount,
      eventCount: sourceSignals.eventCount,
      transitionCount: sourceSignals.transitionCount,
      bindingCount: sourceSignals.bindingCount,
      runtimeBindingCount: sourceSignals.runtimeBindingCount,
      staticBindingCount: sourceSignals.staticBindingCount,
    },
    semanticObservation: semanticObservation || null,
    theoryDelta: null,
  }

  report.theoryDelta = deriveTheoryDelta(report)
  report.researchNote = createResearchNoteFromReport(report)
  return report
}

export async function validateUiIrCase(caseSpec, options = {}) {
  let semanticResult = null
  let semanticMethod = 'deterministic-fallback'
  let semanticObservation = 'no semantic scorer configured; deterministic fallback used'

  if (options.semanticScorer) {
    try {
      const candidate = await options.semanticScorer({
        caseId: caseSpec.caseId,
        platform: caseSpec.platform,
        sourceDoc: caseSpec.sourceDoc,
        projectedCode: caseSpec.projectedCode,
      })
      if (candidate && typeof candidate.score === 'number' && Number.isFinite(candidate.score)) {
        semanticResult = candidate
        semanticMethod = 'model'
        semanticObservation = typeof candidate.observation === 'string' ? candidate.observation : ''
      } else {
        semanticObservation = 'semantic scorer returned an invalid score; deterministic fallback used'
      }
    } catch (error) {
      semanticObservation = 'semantic scorer failed: ' + String(error && error.message ? error.message : error)
    }
  }

  const report = buildReport({
    caseId: caseSpec.caseId || 'case',
    platform: caseSpec.platform || 'compose',
    sourceDoc: caseSpec.sourceDoc,
    projectedCode: caseSpec.projectedCode,
    semanticScore: semanticResult && typeof semanticResult.score === 'number' ? semanticResult.score : undefined,
    semanticObservation: semanticResult && typeof semanticResult.observation === 'string' ? semanticResult.observation : semanticObservation,
    semanticMethod,
    capabilityMatrix: options.capabilityMatrix || caseSpec.capabilityMatrix || DEFAULT_CAPABILITY_MATRIX,
  })

  return report
}

export async function runUiIrBenchmark(cases, options = {}) {
  const reports = []
  for (const item of cases || []) {
    reports.push(
      await validateUiIrCase(item, {
        semanticScorer: options.semanticScorer,
        capabilityMatrix: options.capabilityMatrix,
      }),
    )
  }

  const averageScore = reports.length ? reports.reduce((sum, report) => sum + report.overallScore, 0) / reports.length : 0
  const theoryDeltas = aggregateTheoryDeltas(reports)
  const research = createResearchBundleFromBenchmark({ reports, theoryDeltas }, options)

  return {
    version: UI_IR_VALIDATION_VERSION,
    averageScore,
    passCount: reports.filter((report) => report.verdict === 'pass').length,
    failCount: reports.filter((report) => report.verdict !== 'pass').length,
    revisionRequired: reports.some((report) => report.verdict !== 'pass'),
    reports,
    theoryDeltas,
    research,
  }
}

export function buildTheoryDelta(report) {
  return deriveTheoryDelta(report)
}

function aggregateTheoryDeltas(reports) {
  const buckets = new Map()

  for (const report of reports || []) {
    if (!report || !report.theoryDelta) continue
    const delta = report.theoryDelta
    const category = delta.category || 'unknown'
    const existing = buckets.get(category)
    if (!existing) {
      buckets.set(category, {
        ...delta,
        occurrences: 1,
        status: 'needs-revision',
        revisionRequired: true,
        caseIds: report.caseId ? [report.caseId] : [],
      })
      continue
    }

    existing.occurrences += 1
    if (report.caseId) existing.caseIds.push(report.caseId)
    existing.status = existing.occurrences >= 2 ? 'theory-gap' : 'needs-revision'
    existing.revisionRequired = true
  }

  return Array.from(buckets.values()).map((delta) => ({
    ...delta,
    caseIds: Array.from(new Set(delta.caseIds || [])),
  }))
}
