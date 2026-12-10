import { findLayoutMeasurement, layoutExtentQueryKey } from "./layout-measurements.js"

const EPISTEMIC_STATES = new Set(["explicit", "inferred", "unknown"])

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function deepFreeze(value) {
  if (!isRecord(value) && !Array.isArray(value)) return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function fieldValue(field) {
  return field?.state === "explicit" || field?.state === "inferred" ? field.value : undefined
}

function primitiveValue(node) {
  return fieldValue(node.primitive)
}

function sizeValue(node, axis) {
  return fieldValue(node.size?.[axis])
}

function overflowValue(node, axis) {
  return fieldValue(node.overflow?.[axis])
}

function canonicalNumber(value) {
  if (!Number.isFinite(value)) return String(value)
  if (value >= 0) return layoutExtentQueryKey(value)
  return `-${layoutExtentQueryKey(-value)}`
}

function normalizeNumbers(value) {
  if (typeof value === "number") return canonicalNumber(value)
  if (Array.isArray(value)) return value.map(normalizeNumbers)
  if (!isRecord(value)) return value
  const result = {}
  for (const [key, child] of Object.entries(value)) result[key] = normalizeNumbers(child)
  return result
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (!isRecord(value)) return JSON.stringify(value)
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`
}

function pushIssue(issues, code, candidateId, nodeId, detail) {
  issues.push({ code, candidateId, nodeId, detail })
}

function validateEpistemicField(field, path, candidateId, issues) {
  if (!isRecord(field) || !EPISTEMIC_STATES.has(field.state)) {
    pushIssue(issues, "critical-unknown", candidateId, null, path)
    return
  }
  if (field.state === "explicit" && field.value === undefined) {
    pushIssue(issues, "invalid-explicit-field", candidateId, null, path)
  } else if (field.state === "unknown") {
    pushIssue(issues, "critical-unknown", candidateId, null, path)
  } else if (field.state === "inferred"
    && (!Array.isArray(field.evidence) || field.evidence.length === 0)) {
    pushIssue(issues, "inference-evidence-missing", candidateId, null, path)
  }
}

function validateCandidateShape(candidate, issues) {
  if (!Array.isArray(candidate.nodes)) {
    pushIssue(issues, "invalid-candidate-nodes", candidate.candidateId, null, "nodes must be an array")
    return new Map()
  }
  const nodesById = new Map()
  for (const node of candidate.nodes) {
    if (!isRecord(node) || typeof node.nodeId !== "string" || node.nodeId.length === 0) {
      pushIssue(issues, "invalid-node-id", candidate.candidateId, null, "nodeId is required")
      continue
    }
    if (nodesById.has(node.nodeId)) {
      pushIssue(issues, "duplicate-node-id", candidate.candidateId, node.nodeId, "nodeId must be unique")
    }
    nodesById.set(node.nodeId, node)
    validateEpistemicField(node.primitive, `nodes.${node.nodeId}.primitive`, candidate.candidateId, issues)
    if (!isRecord(node.size)) {
      pushIssue(issues, "critical-unknown", candidate.candidateId, node.nodeId, "size")
    } else {
      for (const axis of ["inline", "block"]) {
        validateEpistemicField(node.size[axis], `nodes.${node.nodeId}.size.${axis}`, candidate.candidateId, issues)
      }
    }
    const primitive = primitiveValue(node)
    if (["Linear", "UniformGrid"].includes(primitive?.kind)) {
      validateEpistemicField(node.gap, `nodes.${node.nodeId}.gap`, candidate.candidateId, issues)
      validateEpistemicField(node.padding, `nodes.${node.nodeId}.padding`, candidate.candidateId, issues)
    }
    if (["Linear", "UniformGrid", "Overlay", "Box"].includes(primitive?.kind)) {
      if (!isRecord(node.overflow)) {
        pushIssue(issues, "critical-unknown", candidate.candidateId, node.nodeId, "overflow")
      } else {
        for (const axis of ["inline", "block"]) {
          validateEpistemicField(node.overflow[axis], `nodes.${node.nodeId}.overflow.${axis}`, candidate.candidateId, issues)
        }
      }
    }
  }
  for (const node of candidate.nodes) {
    if (!Array.isArray(node.children)) continue
    for (const childId of node.children) {
      if (!nodesById.has(childId)) {
        pushIssue(issues, "dangling-child", candidate.candidateId, node.nodeId, childId)
      }
    }
  }
  return nodesById
}

function numberOrZero(field) {
  const value = fieldValue(field)
  return Number.isFinite(value) ? value : null
}

function childStaticMinimum(size) {
  if (!isRecord(size)) return null
  if (size.kind === "fixed") {
    if (!Number.isFinite(size.valueLu)) return null
    return Math.max(size.valueLu, Number.isFinite(size.minLu) ? size.minLu : 0)
  }
  if (Number.isFinite(size.minLu)) return size.minLu
  if (size.kind === "hug") return null
  return ["fill", "fraction"].includes(size.kind) ? 0 : null
}

function hasNoOverflowConstraint(candidate, parent) {
  return [...(candidate.constraints ?? []), ...(parent.constraints ?? [])]
    .some((constraint) => constraint.kind === "no-overflow"
      && (!constraint.nodeId || constraint.nodeId === parent.nodeId))
}

function responsiveMatches(variant, inline) {
  return inline >= variant.minInlineLu
    && (inline < variant.maxInlineLu
      || (variant.inclusiveMax === true && inline === variant.maxInlineLu))
}

function hasFiniteAxisAllocation(node, nodesById, axis, seen = new Set()) {
  if (!node || seen.has(node.nodeId)) return false
  seen.add(node.nodeId)
  const policy = sizeValue(node, axis)
  if (policy?.kind === "fixed") return Number.isFinite(policy.valueLu)
  if (policy?.kind !== "fill" && policy?.kind !== "fraction") return false
  return hasFiniteAxisAllocation(nodesById.get(node.parentId), nodesById, axis, seen)
}

function preflightSizing(candidate, nodesById, issues) {
  for (const parent of candidate.nodes) {
    const primitive = primitiveValue(parent)
    const children = (parent.children ?? []).map((id) => nodesById.get(id)).filter(Boolean)
    for (const axis of ["inline", "block"]) {
      const parentSize = sizeValue(parent, axis)
      const overflow = overflowValue(parent, axis)
      const scrollAxis = overflow === "scroll"
      const childPolicies = children.map((child) => ({ child, sizing: sizeValue(child, axis) }))

      if (parentSize?.kind === "hug" && childPolicies.some(({ sizing }) => sizing?.kind === "fill") && !scrollAxis) {
        pushIssue(issues, "hug-fill-cycle", candidate.candidateId, parent.nodeId, axis)
      }
      if (scrollAxis && childPolicies.some(({ sizing }) => sizing?.kind === "fill")) {
        pushIssue(issues, "scroll-axis-unbounded-fill", candidate.candidateId, parent.nodeId, axis)
      }
      if (scrollAxis && childPolicies.some(({ sizing }) => sizing?.kind === "fraction")) {
        pushIssue(issues, "scroll-axis-unbounded-fraction", candidate.candidateId, parent.nodeId, axis)
      }

      if (parentSize?.kind === "fixed"
        && hasNoOverflowConstraint(candidate, parent)
        && primitive?.kind !== "UniformGrid") {
        const mainAxis = primitive?.kind === "Linear" && primitive.axis === axis
        const childMinimums = childPolicies.map(({ sizing }) => childStaticMinimum(sizing))
        const childExtent = childMinimums.some((minimum) => minimum === null)
          ? null
          : mainAxis
            ? childMinimums.reduce((sum, minimum) => sum + minimum, 0)
            : Math.max(0, ...childMinimums)
        const gap = mainAxis ? numberOrZero(parent.gap) : 0
        const padding = fieldValue(parent.padding)?.[axis]
        if (childExtent !== null
          && gap !== null
          && Number.isFinite(padding)
          && childExtent + Math.max(0, children.length - 1) * gap + padding > parentSize.valueLu) {
          pushIssue(issues, "static-overflow-conflict", candidate.candidateId, parent.nodeId, axis + " minimum exceeds fixed extent")
        }
      }
    }

    if (primitive?.kind === "UniformGrid"
      && primitive.rowSizing === "equal-rows"
      && !hasFiniteAxisAllocation(parent, nodesById, "block")) {
      pushIssue(issues, "uniform-grid-unbounded-equal-rows", candidate.candidateId, parent.nodeId, "equal rows require a finite fixed block extent")
    }
  }
}

function preflightResponsive(candidate, environments, issues) {
  const variants = candidate.responsive?.variants
  if (!Array.isArray(variants)) return
  const ids = new Set()
  for (const variant of variants) {
    if (!isRecord(variant)
      || typeof variant.id !== "string"
      || !Number.isFinite(variant.minInlineLu)
      || !Number.isFinite(variant.maxInlineLu)
      || variant.maxInlineLu < variant.minInlineLu
      || ids.has(variant.id)) {
      pushIssue(issues, "invalid-responsive-interval", candidate.candidateId, null, "variant interval or id is invalid")
      continue
    }
    ids.add(variant.id)
  }
  for (const environment of environments) {
    const inline = environment.viewportLu?.inline
    if (!Number.isFinite(inline)) {
      pushIssue(issues, "responsive-environment-missing-inline", candidate.candidateId, null, environment.id)
      continue
    }
    const matches = variants.filter((variant) => responsiveMatches(variant, inline))
    if (matches.length > 1) {
      pushIssue(issues, "responsive-overlap", candidate.candidateId, null, `${environment.id}: ${matches.map((item) => item.id).join(",")}`)
    } else if (matches.length === 0) {
      pushIssue(issues, "responsive-gap", candidate.candidateId, null, environment.id)
    }
  }
}

function candidateStaticResult(candidate, environments) {
  const issues = []
  const nodesById = validateCandidateShape(candidate, issues)
  preflightSizing(candidate, nodesById, issues)
  preflightResponsive(candidate, environments, issues)
  const unsatCodes = new Set([
    "hug-fill-cycle",
    "scroll-axis-unbounded-fill",
    "scroll-axis-unbounded-fraction",
    "static-overflow-conflict",
    "responsive-overlap",
    "uniform-grid-unbounded-equal-rows",
  ])
  const underdeterminedCodes = new Set([
    "critical-unknown",
    "invalid-explicit-field",
    "inference-evidence-missing",
    "responsive-gap",
    "responsive-environment-missing-inline",
  ])
  const status = issues.some((issue) => unsatCodes.has(issue.code))
    ? "unsatisfiable"
    : issues.some((issue) => underdeterminedCodes.has(issue.code))
      ? "underdetermined"
      : issues.length > 0
        ? "invalid"
        : "static-pass"
  return { candidateId: candidate.candidateId, status, issues }
}

export function createLayoutView(input) {
  if (!isRecord(input) || !Array.isArray(input.candidates) || !Array.isArray(input.environments)) {
    throw new TypeError("LayoutView requires environments and top-level candidates arrays")
  }
  const candidateIds = new Set()
  for (const candidate of input.candidates) {
    if (!isRecord(candidate) || typeof candidate.candidateId !== "string" || !candidate.candidateId) {
      throw new TypeError("every layout candidate requires candidateId")
    }
    if (candidateIds.has(candidate.candidateId)) {
      throw new TypeError(`duplicate candidateId: ${candidate.candidateId}`)
    }
    candidateIds.add(candidate.candidateId)
    const issues = []
    for (const node of candidate.nodes ?? []) {
      for (const field of [node.primitive, ...Object.values(node.size ?? {}), node.gap, node.padding, ...Object.values(node.overflow ?? {})]) {
        if (isRecord(field) && Object.hasOwn(field, "candidates")) {
          pushIssue(issues, "nested-candidates", candidate.candidateId, node.nodeId, "field contains nested candidates")
        }
      }
    }
    if (issues.some((issue) => issue.code === "nested-candidates")) {
      throw new TypeError(`candidate ${candidate.candidateId} contains nested candidates`)
    }
  }
  return deepFreeze({
    kind: "ui-ir-layout-view.internal.v1",
    environments: structuredClone(input.environments),
    candidates: structuredClone(input.candidates),
  })
}

export function analyzeLayoutPreflight(view) {
  if (!view || view.kind !== "ui-ir-layout-view.internal.v1") {
    return {
      status: "invalid",
      survivingCandidateIds: [],
      prunedCandidates: [],
      candidateResults: [],
      issues: [{ code: "invalid-layout-view" }],
    }
  }
  const candidateResults = view.candidates.map((candidate) =>
    candidateStaticResult(candidate, view.environments))
  const candidateByStatus = (status) => candidateResults
    .filter((result) => result.status === status)
    .map((result) => result.candidateId)
  const survivingCandidateIds = candidateByStatus("static-pass")
  const prunedCandidates = candidateResults
    .filter((result) => result.status === "unsatisfiable" || result.status === "invalid")
    .map((result) => ({
      candidateId: result.candidateId,
      status: result.status,
      issues: result.issues,
    }))
  const issues = candidateResults.flatMap((result) => result.issues)
  const underdeterminedRemain = candidateResults.some((result) => result.status === "underdetermined")
  const allProvenInfeasible = candidateResults.length > 0
    && candidateResults.every((result) => result.status === "unsatisfiable")
  const allStructurallyInvalid = candidateResults.length > 0
    && candidateResults.every((result) => result.status === "invalid")

  if (allStructurallyInvalid) {
    return { status: "invalid", survivingCandidateIds, prunedCandidates, candidateResults, issues }
  }
  if (allProvenInfeasible) {
    return { status: "unsatisfiable", survivingCandidateIds, prunedCandidates, candidateResults, issues }
  }
  if (underdeterminedRemain || survivingCandidateIds.length === 0) {
    return { status: "underdetermined", survivingCandidateIds, prunedCandidates, candidateResults, issues }
  }
  return {
    status: "static-pass",
    survivingCandidateIds,
    representativeCandidateId: null,
    prunedCandidates,
    candidateResults,
    issues,
  }
}

export function resolveLayoutCandidates(view, measurementPacks, options = {}) {
  const environmentIds = view.environments.map((environment) => environment.id)
  const packByEnvironment = new Map((measurementPacks ?? []).map((pack) => [pack.environment?.id, pack]))
  const evaluator = options.evaluateCandidate ?? evaluateLayoutCandidate
  const outcomes = []
  for (const candidate of view.candidates) {
    const candidateOutcomes = []
    for (const environment of view.environments) {
      const pack = packByEnvironment.get(environment.id)
      if (!pack) {
        candidateOutcomes.push({ status: "inconclusive", candidateId: candidate.candidateId, environmentId: environment.id, reason: "measurement-pack-missing" })
        continue
      }
      const outcome = evaluator(candidate, environment, pack)
      candidateOutcomes.push({
        ...outcome,
        obligations: outcome.obligations ?? deriveLayoutObligations(
          { environments: [environment], candidates: [candidate] },
          candidate.candidateId,
          environment,
        ),
      })
    }
    outcomes.push({ candidateId: candidate.candidateId, environments: candidateOutcomes })
  }

  const incomplete = outcomes.some((candidate) =>
    candidate.environments.some((result) => result.status === "inconclusive"))
  if (incomplete) {
    return {
      status: "inconclusive",
      reason: "required-measurement-or-evaluation-missing",
      outcomes,
      prunedCandidateIds: [],
    }
  }
  const feasible = outcomes.filter((candidate) =>
    candidate.environments.every((result) => result.status === "feasible"))
  const prunedCandidateIds = outcomes.filter((candidate) => !feasible.includes(candidate)).map((candidate) => candidate.candidateId)
  if (feasible.length === 0) {
    return { status: "unsatisfiable", outcomes, prunedCandidateIds, feasibleCandidateIds: [] }
  }

  const signatures = feasible.map((candidate) => canonical(normalizeNumbers(
    candidate.environments.map((result) => ({
      environmentId: result.environmentId,
      signature: result.signature,
      obligations: result.obligations,
    })),
  )))
  if (new Set(signatures).size > 1) {
    return {
      status: "underdetermined",
      outcomes,
      prunedCandidateIds,
      feasibleCandidateIds: feasible.map((candidate) => candidate.candidateId).sort(),
      representativeCandidateId: null,
    }
  }

  feasible.sort((left, right) => left.candidateId.localeCompare(right.candidateId))
  const representative = feasible[0]
  return {
    status: "resolved",
    outcomes,
    prunedCandidateIds,
    feasibleCandidateIds: feasible.map((candidate) => candidate.candidateId).sort(),
    representativeCandidateId: representative.candidateId,
    representative: view.candidates.find((candidate) => candidate.candidateId === representative.candidateId),
    residualAmbiguity: feasible.length > 1 ? {
      kind: "equivalent-within-environment-scope",
      candidateIds: feasible.map((candidate) => candidate.candidateId).sort(),
      environmentIds,
      promotedToExplicit: false,
    } : null,
  }
}

function sizingForAllocation(node, axis) {
  return sizeValue(node, axis)
}

function fixedSize(policy, inherited) {
  if (policy?.kind === "fixed") return policy.valueLu
  if (policy?.kind === "fill" || policy?.kind === "fraction") return inherited
  return null
}

function clampSize(value, policy) {
  if (value === null) return null
  let result = Math.max(value, Number.isFinite(policy?.minLu) ? policy.minLu : 0)
  if (Number.isFinite(policy?.maxLu)) result = Math.min(result, policy.maxLu)
  return result
}

function measureLeaf(nodeId, environment, pack, availableInline) {
  const query = {
    environmentId: environment.id,
    nodeId,
    availableInline: Number.isFinite(availableInline)
      ? { kind: "finite", valueLu: Math.max(0, availableInline) }
      : { kind: "unbounded" },
  }
  return findLayoutMeasurement([pack], query)
}

function staticConstraintObligations(candidate, environment) {
  return deriveLayoutObligations(
    { environments: [environment], candidates: [candidate] },
    candidate.candidateId,
    environment,
  )
}

function allocateLinear(node, children, available, crossAvailable, axis, candidate, environment, pack, allocations) {
  const mainAvailable = available[axis]
  if (!Number.isFinite(mainAvailable)) {
    return { status: "inconclusive", reason: "linear-available-extent-missing" }
  }
  const crossAxis = axis === "inline" ? "block" : "inline"
  const gap = fieldValue(node.gap)
  const padding = fieldValue(node.padding)
  if (!Number.isFinite(gap) || !isRecord(padding)
    || !Number.isFinite(padding.inline) || !Number.isFinite(padding.block)) {
    return { status: "inconclusive", reason: "linear-gap-or-padding-unknown" }
  }
  const innerMain = mainAvailable - padding[axis]
  const gapsTotal = Math.max(0, children.length - 1) * gap
  const fixed = []
  const flexible = []
  for (const child of children) {
    const policy = sizingForAllocation(child, axis)
    if (!policy) return { status: "inconclusive", reason: "child-sizing-unknown", nodeId: child.nodeId }
    if (policy.kind === "fixed") {
      const value = clampSize(policy.valueLu, policy)
      if (!Number.isFinite(value)) return { status: "inconclusive", reason: "invalid-fixed-size", nodeId: child.nodeId }
      fixed.push({ node: child, value })
    } else if (policy.kind === "hug") {
      const width = axis === "inline"
        ? Math.max(0, innerMain - gapsTotal)
        : crossAvailable.inline
      const measurement = measureLeaf(child.nodeId, environment, pack, width)
      if (measurement.status !== "available") {
        return { status: "inconclusive", reason: measurement.reason, nodeId: child.nodeId }
      }
      const metric = axis === "inline"
        ? measurement.sample.metrics.measuredInline
        : measurement.sample.metrics.blockExtent
      if (!metric) return { status: "inconclusive", reason: "required-measurement-metric-missing", nodeId: child.nodeId }
      fixed.push({ node: child, value: clampSize(metric.valueLu, policy) })
    } else if (policy.kind === "fill" || policy.kind === "fraction") {
      const weight = policy.kind === "fraction" ? policy.weight : 1
      if (!Number.isFinite(weight) || weight <= 0) return { status: "inconclusive", reason: "invalid-flex-weight", nodeId: child.nodeId }
      flexible.push({ node: child, weight, min: Number.isFinite(policy.minLu) ? policy.minLu : 0, max: Number.isFinite(policy.maxLu) ? policy.maxLu : Number.POSITIVE_INFINITY })
    } else {
      return { status: "inconclusive", reason: "unsupported-sizing-policy", nodeId: child.nodeId }
    }
  }
  const fixedTotal = fixed.reduce((sum, item) => sum + item.value, 0)
  let remaining = innerMain - gapsTotal - fixedTotal
  const allocatedMain = new Map(fixed.map((item) => [item.node.nodeId, item.value]))
  const active = [...flexible]
  for (const item of active) allocatedMain.set(item.node.nodeId, 0)
  while (active.length > 0) {
    const weightTotal = active.reduce((sum, item) => sum + item.weight, 0)
    const snapshotRemaining = remaining
    const shares = active.map((item) => ({
      item,
      share: snapshotRemaining * item.weight / weightTotal,
    }))
    const proposals = shares.map(({ item, share }) => ({
      item, share, value: Math.min(item.max, Math.max(item.min, Math.max(0, share))),
    }))
    const delta = proposals.reduce((sum, { share, value }) => sum + (value - share), 0)
    // Freeze from one immutable round snapshot. The net violation determines which
    // bound is active; a lower-bound violation must not hide a larger upper-bound one.
    const clamped = proposals.filter(({ item, share, value }) => delta === 0
      || (delta > 0 ? value > share && value === item.min
        : value < share && value === item.max))
    if (clamped.length === 0) {
      return { status: "inconclusive", reason: "fraction-freeze-did-not-progress" }
    }
    const clampedIds = new Set(clamped.map(({ item }) => item.node.nodeId))
    for (const { item, value } of clamped) {
      allocatedMain.set(item.node.nodeId, value)
      remaining -= value
    }
    for (let index = active.length - 1; index >= 0; index -= 1) {
      if (clampedIds.has(active[index].node.nodeId)) active.splice(index, 1)
    }
  }
  const contentMain = children.reduce((sum, child) => sum + allocatedMain.get(child.nodeId), 0)
    + gapsTotal + padding[axis]
  if (contentMain > mainAvailable && hasNoOverflowConstraint(candidate, node)) {
    return { status: "infeasible", reason: "explicit-no-overflow-constraint" }
  }

  for (const child of children) {
    const main = allocatedMain.get(child.nodeId)
    const crossPolicy = sizingForAllocation(child, crossAxis)
    let cross
    if (crossPolicy?.kind === "fixed") cross = clampSize(crossPolicy.valueLu, crossPolicy)
    else if (crossPolicy?.kind === "fill" || crossPolicy?.kind === "fraction") {
      if (!Number.isFinite(crossAvailable[crossAxis])) {
        return { status: "inconclusive", reason: "cross-axis-fill-without-finite-parent", nodeId: child.nodeId }
      }
      cross = clampSize(crossAvailable[crossAxis], crossPolicy)
    } else if (crossPolicy?.kind === "hug") {
      const width = axis === "inline" ? main : crossAvailable.inline
      const measurement = measureLeaf(child.nodeId, environment, pack, width)
      if (measurement.status !== "available") {
        return { status: "inconclusive", reason: measurement.reason, nodeId: child.nodeId }
      }
      const metric = crossAxis === "inline"
        ? measurement.sample.metrics.measuredInline
        : measurement.sample.metrics.blockExtent
      if (!metric) return { status: "inconclusive", reason: "required-measurement-metric-missing", nodeId: child.nodeId }
      cross = clampSize(metric.valueLu, crossPolicy)
    } else {
      return { status: "inconclusive", reason: "cross-axis-sizing-unknown", nodeId: child.nodeId }
    }
    const dimensions = axis === "inline" ? { inline: main, block: cross } : { inline: cross, block: main }
    allocations[child.nodeId] = dimensions
  }
  return { status: "feasible" }
}

function allocateUniformGrid(node, children, available, environment, pack, allocations) {
  const primitive = primitiveValue(node)
  const columns = primitive.columns
  const gap = fieldValue(node.gap)
  const padding = fieldValue(node.padding)
  if (!Number.isInteger(columns) || columns <= 0) return { status: "inconclusive", reason: "uniform-grid-columns-invalid" }
  if (!Number.isFinite(available.inline) || !Number.isFinite(gap)
    || !isRecord(padding) || !Number.isFinite(padding.inline) || !Number.isFinite(padding.block)) {
    return { status: "inconclusive", reason: "uniform-grid-inline-extent-or-spacing-missing" }
  }
  const rows = Math.ceil(children.length / columns)
  const innerInline = available.inline - padding.inline - Math.max(0, columns - 1) * gap
  const columnWidth = innerInline / columns
  if (columnWidth < 0) return { status: "infeasible", reason: "uniform-grid-negative-column-track" }
  const rowSizes = Array(rows).fill(0)
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]
    const row = Math.floor(index / columns)
    const inlinePolicy = sizeValue(child, "inline")
    const blockPolicy = sizeValue(child, "block")
    let inline = columnWidth
    let block
    if (inlinePolicy?.kind === "fixed") inline = clampSize(inlinePolicy.valueLu, inlinePolicy)
    else if (inlinePolicy?.kind === "hug") {
      const measured = measureLeaf(child.nodeId, environment, pack, columnWidth)
      if (measured.status !== "available") return { status: "inconclusive", reason: measured.reason, nodeId: child.nodeId }
      const metric = measured.sample.metrics.measuredInline
      if (!metric) return { status: "inconclusive", reason: "grid-cell-measurement-missing", nodeId: child.nodeId }
      inline = clampSize(metric.valueLu, inlinePolicy)
    }
    if (blockPolicy?.kind === "fixed") block = clampSize(blockPolicy.valueLu, blockPolicy)
    else if (blockPolicy?.kind === "hug") {
      const measured = findLayoutMeasurement([pack], {
        environmentId: environment.id,
        nodeId: child.nodeId,
        availableInline: Number.isFinite(columnWidth)
          ? { kind: "finite", valueLu: Math.max(0, columnWidth) }
          : { kind: "unbounded" },
      })
      if (measured.status !== "available") return { status: "inconclusive", reason: measured.reason, nodeId: child.nodeId }
      const metric = measured.sample.metrics.blockExtent
      if (!metric) return { status: "inconclusive", reason: "grid-cell-measurement-missing", nodeId: child.nodeId }
      block = clampSize(metric.valueLu, blockPolicy)
    } else if (child.children?.length) block = Number.isFinite(blockPolicy?.valueLu) ? blockPolicy.valueLu : 0
    else block = 0
    rowSizes[row] = Math.max(rowSizes[row], block)
    allocations[child.nodeId] = {
      inline,
      block,
      grid: { row, column: index % columns },
    }
  }
  if (primitive.rowSizing === "equal-rows") {
    if (!Number.isFinite(available.block)) return { status: "infeasible", reason: "uniform-grid-equal-rows-unbounded" }
    const rowHeight = (available.block - padding.block - Math.max(0, rows - 1) * gap) / rows
    if (rowHeight < 0) return { status: "infeasible", reason: "uniform-grid-equal-rows-negative-track" }
    rowSizes.fill(rowHeight)
    for (const child of children) {
      const cell = allocations[child.nodeId]
      allocations[child.nodeId] = { ...cell, block: rowHeight }
    }
  } else if (primitive.rowSizing !== "hug-rows") {
    return { status: "inconclusive", reason: "uniform-grid-row-sizing-unknown" }
  } else {
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]
      const row = Math.floor(index / columns)
      allocations[child.nodeId] = { ...allocations[child.nodeId], block: rowSizes[row] }
    }
  }
  return {
    status: "feasible",
    grid: {
      columnsLu: Array(columns).fill(columnWidth),
      rowHeightsLu: rowSizes,
      rows,
    },
  }
}

export function evaluateLayoutCandidate(candidate, environment, measurementPack) {
  const nodesById = new Map(candidate.nodes.map((node) => [node.nodeId, node]))
  const allocations = {}
  const gridResults = {}
  const roots = candidate.nodes.filter((node) => !node.parentId)
  const evaluated = new Set()
  const evaluateNode = (node, inherited = {}) => {
    if (evaluated.has(node.nodeId)) return { status: "feasible" }
    evaluated.add(node.nodeId)
    const primitive = primitiveValue(node)
    const inlinePolicy = sizeValue(node, "inline")
    const blockPolicy = sizeValue(node, "block")
    const inline = fixedSize(inlinePolicy, inherited.inline)
    const block = fixedSize(blockPolicy, inherited.block)
    const available = { inline, block }
    if ((inlinePolicy?.kind === "fill" || inlinePolicy?.kind === "fraction") && !Number.isFinite(inline)) {
      return { status: "inconclusive", reason: "nested-inline-allocation-missing", nodeId: node.nodeId }
    }
    if ((blockPolicy?.kind === "fill" || blockPolicy?.kind === "fraction") && !Number.isFinite(block)) {
      return { status: "inconclusive", reason: "nested-block-allocation-missing", nodeId: node.nodeId }
    }
    if (primitive?.kind === "Linear") {
      const children = (node.children ?? []).map((id) => nodesById.get(id)).filter(Boolean)
      const result = allocateLinear(node, children, available, available, primitive.axis, candidate, environment, measurementPack, allocations)
      if (result.status !== "feasible") return { ...result, nodeId: result.nodeId ?? node.nodeId }
      for (const child of children) {
        const nested = evaluateNode(child, allocations[child.nodeId])
        if (nested.status !== "feasible") return nested
      }
    } else if (primitive?.kind === "UniformGrid") {
      const children = (node.children ?? []).map((id) => nodesById.get(id)).filter(Boolean)
      const result = allocateUniformGrid(node, children, available, environment, measurementPack, allocations)
      if (result.status !== "feasible") return { ...result, nodeId: node.nodeId }
      gridResults[node.nodeId] = result.grid
      for (const child of children) {
        const nested = evaluateNode(child, allocations[child.nodeId])
        if (nested.status !== "feasible") return nested
      }
    } else if (node.children?.length) {
      for (const childId of node.children) {
        const nested = evaluateNode(nodesById.get(childId), available)
        if (nested.status !== "feasible") return nested
      }
    } else {
      const hugAxes = [
        ...(inlinePolicy?.kind === "hug" ? ["inline"] : []),
        ...(blockPolicy?.kind === "hug" ? ["block"] : []),
      ]
      if (hugAxes.length > 0) {
        allocations[node.nodeId] ??= {}
        const missingAxes = hugAxes.filter((axis) => !Number.isFinite(allocations[node.nodeId][axis]))
        if (missingAxes.length > 0) {
          const measurement = measureLeaf(node.nodeId, environment, measurementPack, inherited.inline ?? inline)
          if (measurement.status !== "available") return { status: "inconclusive", reason: measurement.reason, nodeId: node.nodeId }
          for (const axis of missingAxes) {
            const metric = axis === "inline"
              ? measurement.sample.metrics.measuredInline
              : measurement.sample.metrics.blockExtent
            if (!metric) return { status: "inconclusive", reason: "required-measurement-metric-missing", nodeId: node.nodeId }
            allocations[node.nodeId][axis] = metric.valueLu
          }
        }
      }
    }
    return { status: "feasible" }
  }

  for (const root of roots) {
    const result = evaluateNode(root)
    if (result.status !== "feasible") return { ...result, candidateId: candidate.candidateId, environmentId: environment.id }
  }

  for (const constraint of candidate.constraints ?? []) {
    if (constraint.kind === "size-equals") {
      const actual = allocations[constraint.nodeId]?.[constraint.axis ?? "inline"]
      if (!Number.isFinite(actual)) return { status: "inconclusive", reason: "constraint-geometry-missing", candidateId: candidate.candidateId, environmentId: environment.id }
      if (actual !== constraint.valueLu) return { status: "infeasible", reason: "size-equality-constraint", candidateId: candidate.candidateId, environmentId: environment.id }
    }
  }
  const obligations = deriveLayoutObligations(
    { environments: [environment], candidates: [candidate] },
    candidate.candidateId,
    environment,
  )
  return {
    status: "feasible",
    candidateId: candidate.candidateId,
    environmentId: environment.id,
    signature: { allocations, grids: gridResults },
    obligations,
  }
}

function overlapObligation(candidate, node, primitive, children) {
  const explicit = [...(candidate.constraints ?? []), ...(node.constraints ?? [])].find((constraint) =>
    constraint.kind === "overlap"
      && Array.isArray(constraint.value?.nodeIds)
      && constraint.value.nodeIds.length === 2
      && children.every((child) => constraint.value.nodeIds.includes(child)))
  if (explicit) {
    return {
      kind: "overlap",
      nodeId: node.nodeId,
      childIds: children,
      sourcePrimitive: primitive.kind,
      policy: explicit.value.allowed ? "allowed" : "forbidden",
      source: "explicit-constraint",
      constraintId: explicit.id,
    }
  }
  const layerOrder = primitive.layerOrder ?? node.layerOrder
  const orderedOverlay = primitive.kind === "Overlay"
    && Array.isArray(layerOrder)
    && children.every((child) => layerOrder.includes(child))
  return {
    kind: "overlap",
    nodeId: node.nodeId,
    childIds: children,
    sourcePrimitive: primitive.kind,
    policy: orderedOverlay ? "allowed" : "forbidden",
    source: "primitive-default",
    ...(orderedOverlay ? { layerOrder: [...layerOrder] } : {}),
  }
}

export function deriveLayoutObligations(view, candidateId, environment = null) {
  const candidate = view.candidates.find((item) => item.candidateId === candidateId)
  if (!candidate) return []
  const obligations = []
  const nodesById = new Map(candidate.nodes.map((node) => [node.nodeId, node]))
  for (const node of candidate.nodes) {
    const primitive = primitiveValue(node) ?? {}
    const children = Array.isArray(node.children) ? node.children : []
    for (const axis of ["inline", "block"]) {
      const policy = sizeValue(node, axis)
      if (policy) obligations.push({ kind: "size-policy", nodeId: node.nodeId, axis, policy })
      if (Number.isFinite(policy?.minLu) || Number.isFinite(policy?.maxLu)) {
        obligations.push({ kind: "size-bounds", nodeId: node.nodeId, axis, minLu: policy.minLu ?? null, maxLu: policy.maxLu ?? null })
      }
    }
    if (primitive.kind === "Linear") {
      obligations.push({ kind: "ordered", nodeId: node.nodeId, childIds: [...children] })
      obligations.push({ kind: "gap", nodeId: node.nodeId, valueLu: fieldValue(node.gap) })
      obligations.push({ kind: "alignment", nodeId: node.nodeId, value: primitive.alignment ?? null, axis: primitive.axis })
    }
    if (primitive.kind === "Overlay") {
      const layerOrder = primitive.layerOrder ?? node.layerOrder ?? children
      obligations.push({ kind: "layer-order", nodeId: node.nodeId, childIds: [...layerOrder] })
      for (const childId of children) {
        const child = nodesById.get(childId)
        if (child?.anchor) obligations.push({ kind: "anchor", nodeId: childId, targetId: child.anchor.targetId, edge: child.anchor.edge, insets: child.anchor.insets ?? null })
      }
    }
    if (["Linear", "UniformGrid", "Overlay"].includes(primitive.kind) && children.length > 1) {
      for (let left = 0; left < children.length; left += 1) {
        for (let right = left + 1; right < children.length; right += 1) {
          obligations.push(overlapObligation(candidate, node, primitive, [children[left], children[right]]))
        }
      }
    }
    if (primitive.kind === "UniformGrid") {
      const columns = primitive.columns
      const rowSizing = primitive.rowSizing
      obligations.push({ kind: "ordered", nodeId: node.nodeId, childIds: [...children] })
      obligations.push({ kind: "gap", nodeId: node.nodeId, valueLu: fieldValue(node.gap) })
      obligations.push({ kind: "track-equality", nodeId: node.nodeId, axis: "inline", trackCount: columns, mode: "equal-columns" })
      obligations.push({ kind: "cell-assignment", nodeId: node.nodeId, childIds: [...children], columns })
      obligations.push({ kind: "grid-row-sizing", nodeId: node.nodeId, rowSizing })
    }
    if (primitive.kind === "Box" || node.overflow) {
      for (const axis of ["inline", "block"]) {
        const overflow = overflowValue(node, axis)
        obligations.push({ kind: "overflow", nodeId: node.nodeId, axis, policy: overflow ?? null })
        obligations.push({ kind: "containment", nodeId: node.nodeId, axis, policy: overflow ?? null })
        if (overflow === "scroll") {
          obligations.push({ kind: "scroll-viewport", nodeId: node.nodeId, axis })
          obligations.push({ kind: "content-extent", nodeId: node.nodeId, axis })
        }
      }
    }
  }
  const explicitConstraints = [...new Map([
    ...(candidate.constraints ?? []),
    ...candidate.nodes.flatMap((node) => node.constraints ?? []),
  ].map((constraint, index) => [constraint.id ?? ("constraint-" + index), constraint])).values()]
  for (const constraint of explicitConstraints) {
    if (constraint.kind === "scroll-extent") {
      obligations.push({ ...constraint, kind: "scroll-viewport", source: "explicit-constraint", constraintId: constraint.id })
      obligations.push({ ...constraint, kind: "content-extent", source: "explicit-constraint", constraintId: constraint.id })
      continue
    }
    const mapping = {
      "size-bounds": "size-bounds",
      "aspect-ratio": "aspect-ratio",
      alignment: "alignment",
      anchor: "anchor",
      "layer-order": "layer-order",
      overlap: "overlap",
      "no-overflow": "overflow",
      "responsive-selection": "responsive-selection",
    }
    const kind = mapping[constraint.kind]
    if (kind) obligations.push({ ...constraint, kind, source: "explicit-constraint", constraintId: constraint.id })
  }
  if (candidate.responsive?.variants) {
    obligations.push({
      kind: "responsive-selection",
      environmentId: environment?.id ?? null,
      inlineLu: environment?.viewportLu?.inline ?? null,
      variantId: candidate.responsive.variants.find((variant) => environment && Number.isFinite(environment.viewportLu?.inline) && responsiveMatches(variant, environment.viewportLu.inline))?.id ?? null,
    })
  }
  return obligations
}
