const CONTRACT_VERSION = "uiir.layout-capability.v1"

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function stableSet(values) {
  return Array.isArray(values) && values.every((value) => typeof value === "string")
    ? [...new Set(values)].sort()
    : null
}

function sameSet(left, right) {
  return left !== null
    && right !== null
    && left.length === right.length
    && left.every((value, index) => value === right[index])
}

function matches(entry, input) {
  return entry.target === input.target
    && entry.adapterVersion === input.adapterVersion
    && entry.primitive === input.primitive
    && entry.environmentCondition === input.environmentCondition
    && sameSet(stableSet(entry.parameterSet), stableSet(input.parameterSet))
}

function failClosed(reason, entry = null) {
  return {
    status: "unsupported",
    declarationVerdict: "fail",
    reason,
    loweringRule: null,
    obligations: entry?.obligations ?? [],
    degradedObligations: null,
    losses: [],
  }
}

function hasValidLossRecord(loss) {
  return isRecord(loss)
    && typeof loss.id === "string"
    && loss.id.length > 0
    && typeof loss.field === "string"
    && loss.field.length > 0
    && typeof loss.amount === "number"
    && Number.isFinite(loss.amount)
    && loss.amount >= 0
}

export function resolveLayoutCapability(input) {
  if (!isRecord(input)
    || !isRecord(input.contract)
    || input.contract.version !== CONTRACT_VERSION
    || !Array.isArray(input.contract.entries)) {
    return failClosed("invalid-capability-contract")
  }
  const entries = input.contract.entries.filter((entry) => isRecord(entry) && matches(entry, input))
  if (entries.length === 0) return failClosed("capability-not-declared")
  if (entries.length > 1) return failClosed("ambiguous-capability-declaration")

  const entry = entries[0]
  if (!["supported", "degraded", "unsupported"].includes(entry.status)) {
    return failClosed("invalid-capability-status", entry)
  }
  if (entry.status === "unsupported") return failClosed("unsupported", entry)
  if (typeof entry.loweringRule !== "string" || entry.loweringRule.length === 0) {
    return failClosed("missing-lowering-rule", entry)
  }
  if (!Array.isArray(entry.obligations)
    || !entry.obligations.every((obligation) => typeof obligation === "string")) {
    return failClosed("invalid-obligation-contract", entry)
  }
  if (entry.status === "supported") {
    return {
      status: "supported",
      declarationVerdict: "pass",
      reason: null,
      loweringRule: entry.loweringRule,
      obligations: [...entry.obligations],
      degradedObligations: null,
      losses: [],
    }
  }

  if (!Array.isArray(entry.degradedObligations)
    || !entry.degradedObligations.every((obligation) => typeof obligation === "string")
    || !Array.isArray(entry.losses)
    || entry.losses.length === 0
    || !entry.losses.every(hasValidLossRecord)) {
    return {
      ...failClosed("incomplete-degradation-contract", entry),
      status: "degraded",
    }
  }

  const losses = entry.losses.map((loss) => {
    const budget = input.lossBudget?.[loss.id]
    const allowed = typeof budget === "number" && Number.isFinite(budget) && budget >= loss.amount
    return { ...loss, allowed }
  })
  const withinBudget = losses.every((loss) => loss.allowed)
  return {
    status: "degraded",
    declarationVerdict: withinBudget ? "pass" : "fail",
    reason: withinBudget ? null : "loss-budget-exceeded",
    loweringRule: entry.loweringRule,
    obligations: [...entry.obligations],
    degradedObligations: [...entry.degradedObligations],
    losses,
  }
}

export function resolveLayoutCapabilities(input) {
  if (!isRecord(input) || !Array.isArray(input.evaluations) || input.evaluations.length === 0) {
    return {
      status: "unsupported",
      declarationVerdict: "fail",
      reason: "invalid-capability-evaluations",
      evaluations: [],
      losses: [],
      cumulativeLosses: [],
    }
  }

  const evaluations = input.evaluations.map((evaluation) => {
    if (input.target !== undefined
      && evaluation.target !== undefined
      && evaluation.target !== input.target) {
      return failClosed("evaluation-target-conflict")
    }
    return resolveLayoutCapability({
      ...input,
      ...evaluation,
      target: input.target ?? evaluation.target,
      contract: input.contract ?? evaluation.contract,
      lossBudget: input.lossBudget ?? evaluation.lossBudget,
    })
  })
  const cumulative = new Map()
  for (const result of evaluations) {
    for (const loss of result.losses) {
      const current = cumulative.get(loss.id) ?? { id: loss.id, amount: 0, fields: [] }
      current.amount += loss.amount
      current.fields.push(loss.field)
      cumulative.set(loss.id, current)
    }
  }
  const cumulativeLosses = [...cumulative.values()].map((loss) => {
    const budget = input.lossBudget?.[loss.id]
    return {
      ...loss,
      allowed: typeof budget === "number" && Number.isFinite(budget) && budget >= loss.amount,
      budget: Number.isFinite(budget) ? budget : null,
    }
  })
  const cumulativeExceeded = cumulativeLosses.some((loss) => !loss.allowed)
  const evaluationFailed = evaluations.some((result) => result.declarationVerdict !== "pass")
  const status = evaluations.some((result) => result.status === "unsupported")
    ? "unsupported"
    : evaluations.some((result) => result.status === "degraded")
      ? "degraded"
      : "supported"
  return {
    status,
    declarationVerdict: evaluationFailed || cumulativeExceeded ? "fail" : "pass",
    reason: cumulativeExceeded
      ? "loss-budget-exceeded"
      : evaluations.find((result) => result.declarationVerdict !== "pass")?.reason ?? null,
    evaluations,
    losses: evaluations.flatMap((result) => result.losses),
    cumulativeLosses,
  }
}
