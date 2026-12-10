const MEASUREMENT_VERSION = "uiir.layout.measurements.v1"
const METRIC_NAMES = [
  "minContentInline",
  "maxContentInline",
  "measuredInline",
  "blockExtent",
]

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0
}

function isNonNegativeFinite(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}

function tiesToEvenInteger(numerator, denominator) {
  const quotient = numerator / denominator
  const remainder = numerator % denominator
  const doubledRemainder = remainder * 2n
  if (doubledRemainder < denominator) return quotient
  if (doubledRemainder > denominator) return quotient + 1n
  return quotient % 2n === 0n ? quotient : quotient + 1n
}

function decimalToMicroUnits(value) {
  const decimal = String(Object.is(value, -0) ? 0 : value)
  const match = /^(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(decimal)
  if (!match) throw new TypeError("availableInline must be a non-negative finite number")

  const fraction = match[2] ?? ""
  const exponent = Number(match[3] ?? 0)
  const digits = `${match[1]}${fraction}`.replace(/^0+(?=\d)/, "")
  const coefficient = BigInt(digits || "0")
  const decimalPower = exponent - fraction.length + 6

  if (decimalPower >= 0) return coefficient * (10n ** BigInt(decimalPower))
  return tiesToEvenInteger(coefficient, 10n ** BigInt(-decimalPower))
}

export function layoutExtentQueryKey(valueLu) {
  if (!isNonNegativeFinite(valueLu)) {
    throw new TypeError("availableInline must be a non-negative finite number")
  }
  return `lu6:${decimalToMicroUnits(valueLu).toString()}`
}

function extentKey(value) {
  if (!isRecord(value)) return null
  if (value.kind === "unbounded") return "unbounded"
  if (value.kind !== "finite" || !isNonNegativeFinite(value.valueLu)) return null
  return layoutExtentQueryKey(value.valueLu)
}

function validateEnvironment(environment, packIndex, issues) {
  const path = `packs[${packIndex}].environment`
  if (!isRecord(environment)) {
    issues.push(`${path} must be an object`)
    return
  }
  for (const field of ["id", "target", "adapterVersion", "scaleSource"]) {
    if (!isNonEmptyString(environment[field])) issues.push(`${path}.${field} is required`)
  }
  if (!isRecord(environment.viewportLu)
    || !isNonNegativeFinite(environment.viewportLu.inline)
    || !isNonNegativeFinite(environment.viewportLu.block)) {
    issues.push(`${path}.viewportLu must contain finite non-negative inline and block extents`)
  }
  if (!isNonNegativeFinite(environment.pixelsPerLu) || environment.pixelsPerLu === 0) {
    issues.push(`${path}.pixelsPerLu must be a positive finite number`)
  }
  const typography = environment.typographyProfile
  if (!isRecord(typography)
    || !isNonEmptyString(typography.id)
    || !isNonEmptyString(typography.digest)
    || !isNonEmptyString(typography.locale)
    || !isNonEmptyString(typography.textScaleDigest)) {
    issues.push(`${path}.typographyProfile is incomplete`)
  }
}

function validateSample(sample, packIndex, sampleIndex, keys, issues) {
  const path = `packs[${packIndex}].samples[${sampleIndex}]`
  if (!isRecord(sample)) {
    issues.push(`${path} must be an object`)
    return
  }
  if (!isNonEmptyString(sample.nodeId)) issues.push(`${path}.nodeId is required`)
  if (!isNonEmptyString(sample.contentDigest)) issues.push(`${path}.contentDigest is required`)
  if (!isNonEmptyString(sample.styleDigest)) issues.push(`${path}.styleDigest is required`)

  const key = extentKey(sample.availableInline)
  if (key === null) {
    issues.push(`${path}.availableInline must be finite non-negative or explicitly unbounded`)
  } else {
    sample.availableInlineKey = key
    const sampleKey = `${sample.nodeId}\u0000${key}`
    if (keys.has(sampleKey)) issues.push(`${path} has duplicate sample key`)
    keys.add(sampleKey)
  }

  if (!["measured", "unavailable", "unsupported"].includes(sample.status)) {
    issues.push(`${path}.status must be measured, unavailable, or unsupported`)
  }
  if (sample.status !== "measured") {
    if (!isNonEmptyString(sample.reason)) issues.push(`${path}.reason is required when not measured`)
    return
  }
  if (!isRecord(sample.metrics)) {
    issues.push(`${path}.metrics is required when measured`)
    return
  }
  for (const metricName of METRIC_NAMES) {
    const metric = sample.metrics[metricName]
    if (!isRecord(metric)
      || !isNonNegativeFinite(metric.valueLu)
      || !isNonNegativeFinite(metric.maxAbsErrorLu)) {
      issues.push(`${path}.metrics.${metricName} requires non-negative valueLu and maxAbsErrorLu`)
    }
  }
  const minContent = sample.metrics.minContentInline?.valueLu
  const maxContent = sample.metrics.maxContentInline?.valueLu
  if (isNonNegativeFinite(minContent)
    && isNonNegativeFinite(maxContent)
    && minContent > maxContent) {
    issues.push(`${path}.metrics minContentInline exceeds maxContentInline`)
  }
  for (const [name, metric] of Object.entries(sample.metrics)) {
    if (METRIC_NAMES.includes(name)) continue
    if (!isRecord(metric)
      || !["measured", "unavailable", "unsupported"].includes(metric.status)) {
      issues.push(`${path}.metrics.${name} must explicitly declare measured, unavailable, or unsupported`)
      continue
    }
    if (metric.status === "measured"
      && (!isNonNegativeFinite(metric.valueLu) || !isNonNegativeFinite(metric.maxAbsErrorLu))) {
      issues.push(`${path}.metrics.${name} requires non-negative valueLu and maxAbsErrorLu`)
    }
    if (metric.status !== "measured" && !isNonEmptyString(metric.reason)) {
      issues.push(`${path}.metrics.${name}.reason is required when not measured`)
    }
  }
}

function deepFreeze(value) {
  if (!isRecord(value) && !Array.isArray(value)) return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

export function validateLayoutMeasurementPacks(packs) {
  const issues = []
  if (!Array.isArray(packs)) {
    return { valid: false, packs: [], issues: ["measurement packs must be an array"] }
  }

  const environmentIds = new Set()
  const validatedPacks = []
  for (let packIndex = 0; packIndex < packs.length; packIndex += 1) {
    const input = packs[packIndex]
    const path = `packs[${packIndex}]`
    if (!isRecord(input)) {
      issues.push(`${path} must be an object`)
      continue
    }
    if (input.version !== MEASUREMENT_VERSION) issues.push(`${path}.version is unsupported`)
    if (input.kind !== "leaf-measurements") issues.push(`${path}.kind must be leaf-measurements`)
    validateEnvironment(input.environment, packIndex, issues)

    const environmentId = input.environment?.id
    if (isNonEmptyString(environmentId)) {
      if (environmentIds.has(environmentId)) issues.push(`${path} has duplicate environment id`)
      environmentIds.add(environmentId)
    }
    if (!isRecord(input.source)) {
      issues.push(`${path}.source must be an object`)
    } else {
      if (!["probe", "fixture"].includes(input.source.kind)) {
        issues.push(`${path}.source.kind must be probe or fixture`)
      }
      if (!isNonEmptyString(input.source.id)) issues.push(`${path}.source.id is required`)
      if (!isNonEmptyString(input.source.inputDigest)) {
        issues.push(`${path}.source.inputDigest is required`)
      }
    }
    if (!Array.isArray(input.samples)) {
      issues.push(`${path}.samples must be an array`)
      continue
    }

    const copy = structuredClone(input)
    const sampleKeys = new Set()
    for (let sampleIndex = 0; sampleIndex < copy.samples.length; sampleIndex += 1) {
      validateSample(copy.samples[sampleIndex], packIndex, sampleIndex, sampleKeys, issues)
    }
    validatedPacks.push(copy)
  }

  if (issues.length > 0) return { valid: false, packs: [], issues }
  return {
    valid: true,
    packs: deepFreeze(validatedPacks),
    issues: [],
  }
}

export function findLayoutMeasurement(packs, query) {
  if (!Array.isArray(packs)
    || !isRecord(query)
    || !isNonEmptyString(query.environmentId)
    || !isNonEmptyString(query.nodeId)) {
    return { status: "inconclusive", reason: "invalid-measurement-query" }
  }
  const key = extentKey(query.availableInline)
  if (key === null) return { status: "inconclusive", reason: "invalid-measurement-query" }

  const pack = packs.find((item) => item.environment?.id === query.environmentId)
  if (!pack) return { status: "inconclusive", reason: "measurement-pack-missing" }
  const sample = pack.samples.find((item) => {
    if (item.nodeId !== query.nodeId) return false
    const sampleKey = extentKey(item.availableInline)
    if (sampleKey === null) return false
    if (typeof item.availableInlineKey === "string" && item.availableInlineKey !== sampleKey) return false
    return sampleKey === key
  })
  if (!sample) return { status: "inconclusive", reason: "required-measurement-missing" }
  if (sample.status !== "measured") {
    return { status: "inconclusive", reason: sample.reason, pack, sample }
  }
  return { status: "available", pack, sample }
}
