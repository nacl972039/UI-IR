import test from "node:test"
import assert from "node:assert/strict"
import {
  findLayoutMeasurement,
  layoutExtentQueryKey,
  validateLayoutMeasurementPacks,
} from "../src/layout-internal/layout-measurements.js"

function measurementPack({
  environmentId = "web-375",
  target = "web",
  sourceKind = "fixture",
  nodeId = "title",
  availableInlineLu = 240,
  sampleStatus = "measured",
} = {}) {
  const sample = {
    nodeId,
    contentDigest: "sha256:content",
    styleDigest: "sha256:style",
    availableInline: { kind: "finite", valueLu: availableInlineLu },
    status: sampleStatus,
  }
  if (sampleStatus === "measured") {
    sample.metrics = {
      minContentInline: { valueLu: 72, maxAbsErrorLu: 0.1 },
      maxContentInline: { valueLu: 188, maxAbsErrorLu: 0.1 },
      measuredInline: { valueLu: availableInlineLu, maxAbsErrorLu: 0.1 },
      blockExtent: { valueLu: 48, maxAbsErrorLu: 0.2 },
    }
  } else {
    sample.reason = "measurement-unavailable"
  }
  return {
    version: "uiir.layout.measurements.v1",
    kind: "leaf-measurements",
    environment: {
      id: environmentId,
      target,
      adapterVersion: `${target}-measurement-v1`,
      viewportLu: { inline: 375, block: 812 },
      pixelsPerLu: 2,
      scaleSource: "fixture-profile",
      typographyProfile: {
        id: "font-profile-a",
        digest: "sha256:typography",
        locale: "en-US",
        textScaleDigest: "sha256:text-scale",
      },
    },
    source: {
      kind: sourceKind,
      id: "measurement-source-a",
      inputDigest: "sha256:input",
    },
    samples: [sample],
  }
}

test("validates separate measurement packs for distinct environments", () => {
  const result = validateLayoutMeasurementPacks([
    measurementPack({ environmentId: "web-375" }),
    measurementPack({ environmentId: "web-768" }),
  ])

  assert.equal(result.valid, true)
  assert.deepEqual(result.issues, [])
  assert.equal(result.packs.length, 2)
})

test("rejects duplicate environment ids across measurement packs", () => {
  const result = validateLayoutMeasurementPacks([
    measurementPack({ environmentId: "web-375" }),
    measurementPack({ environmentId: "web-375", availableInlineLu: 320 }),
  ])

  assert.equal(result.valid, false)
  assert.ok(result.issues.some((issue) => issue.includes("duplicate environment")))
})

test("uses deterministic ties-to-even micro-lu query keys", () => {
  assert.equal(layoutExtentQueryKey(1.0000005), "lu6:1000000")
  assert.equal(layoutExtentQueryKey(1.0000015), "lu6:1000002")
  assert.equal(layoutExtentQueryKey(-0), "lu6:0")
  assert.equal(
    layoutExtentQueryKey(240.0000004),
    layoutExtentQueryKey(240.00000049),
  )
})

test("rejects negative and non-finite finite-inline extents", () => {
  assert.throws(() => layoutExtentQueryKey(-0.01), /non-negative finite/)
  assert.throws(() => layoutExtentQueryKey(Number.POSITIVE_INFINITY), /non-negative finite/)
  assert.throws(() => layoutExtentQueryKey(Number.NaN), /non-negative finite/)
})

test("rejects duplicate sample keys within one environment pack", () => {
  const pack = measurementPack()
  pack.samples.push({
    ...pack.samples[0],
    availableInline: { kind: "finite", valueLu: 240.0000004 },
  })
  const result = validateLayoutMeasurementPacks([pack])

  assert.equal(result.valid, false)
  assert.ok(result.issues.some((issue) => issue.includes("duplicate sample key")))
})

test("normalizes negative zero before constructing a finite sample key", () => {
  const result = validateLayoutMeasurementPacks([
    measurementPack({ availableInlineLu: -0 }),
  ])

  assert.equal(result.valid, true)
  assert.equal(result.packs[0].samples[0].availableInlineKey, "lu6:0")
})

test("preserves fixture provenance and finds samples by canonical extent key", () => {
  const input = measurementPack({ availableInlineLu: 240.0000004 })
  const validated = validateLayoutMeasurementPacks([input])
  const found = findLayoutMeasurement(validated.packs, {
    environmentId: "web-375",
    nodeId: "title",
    availableInline: { kind: "finite", valueLu: 240.00000049 },
  })

  assert.equal(found.status, "available")
  assert.equal(found.pack.source.kind, "fixture")
  assert.equal(found.sample.availableInlineKey, "lu6:240000000")
})

test("does not substitute a nearest measurement when the canonical key is absent", () => {
  const validated = validateLayoutMeasurementPacks([
    measurementPack({ availableInlineLu: 240 }),
  ])
  const found = findLayoutMeasurement(validated.packs, {
    environmentId: "web-375",
    nodeId: "title",
    availableInline: { kind: "finite", valueLu: 240.000002 },
  })

  assert.equal(found.status, "inconclusive")
  assert.equal(found.reason, "required-measurement-missing")
})

test("uses an explicit unbounded key rather than a missing finite extent", () => {
  const pack = measurementPack()
  pack.samples[0].availableInline = { kind: "unbounded" }
  pack.samples[0].availableInlineKey = "unbounded"
  const validated = validateLayoutMeasurementPacks([pack])
  const found = findLayoutMeasurement(validated.packs, {
    environmentId: "web-375",
    nodeId: "title",
    availableInline: { kind: "unbounded" },
  })

  assert.equal(validated.valid, true)
  assert.equal(found.status, "available")
  assert.equal(found.sample.availableInlineKey, "unbounded")
})

test("returns inconclusive for a declared unavailable sample", () => {
  const validated = validateLayoutMeasurementPacks([
    measurementPack({ sampleStatus: "unavailable" }),
  ])
  const found = findLayoutMeasurement(validated.packs, {
    environmentId: "web-375",
    nodeId: "title",
    availableInline: { kind: "finite", valueLu: 240 },
  })

  assert.equal(validated.valid, true)
  assert.equal(found.status, "inconclusive")
  assert.equal(found.reason, "measurement-unavailable")
})

test("rejects malformed measurement uncertainty instead of defaulting it", () => {
  const pack = measurementPack()
  delete pack.samples[0].metrics.blockExtent.maxAbsErrorLu
  const result = validateLayoutMeasurementPacks([pack])

  assert.equal(result.valid, false)
  assert.ok(result.issues.some((issue) => issue.includes("maxAbsErrorLu")))
})

test("rejects samples whose min-content inline extent exceeds max-content", () => {
  const pack = measurementPack()
  pack.samples[0].metrics.minContentInline.valueLu = 240
  pack.samples[0].metrics.maxContentInline.valueLu = 188
  const result = validateLayoutMeasurementPacks([pack])

  assert.equal(result.valid, false)
  assert.ok(result.issues.some((issue) => issue.includes("minContentInline exceeds maxContentInline")))
})

test("finds a valid sample even when its canonical key was not precomputed", () => {
  const pack = measurementPack({ availableInlineLu: 240 })
  delete pack.samples[0].availableInlineKey
  const found = findLayoutMeasurement([pack], {
    environmentId: "web-375",
    nodeId: "title",
    availableInline: { kind: "finite", valueLu: 240 },
  })

  assert.equal(found.status, "available")
})

test("returns inconclusive instead of throwing for malformed unkeyed sample data", () => {
  const pack = measurementPack({ availableInlineLu: 240 })
  pack.samples[0].availableInline = { kind: "finite", valueLu: Number.NaN }
  const found = findLayoutMeasurement([pack], {
    environmentId: "web-375",
    nodeId: "title",
    availableInline: { kind: "finite", valueLu: 240 },
  })

  assert.equal(found.status, "inconclusive")
  assert.equal(found.reason, "required-measurement-missing")
})

test("does not trust a precomputed key that disagrees with the sample extent", () => {
  const pack = measurementPack({ availableInlineLu: 240 })
  pack.samples[0].availableInline.valueLu = 320
  pack.samples[0].availableInlineKey = "lu6:240000000"
  const found = findLayoutMeasurement([pack], {
    environmentId: "web-375",
    nodeId: "title",
    availableInline: { kind: "finite", valueLu: 240 },
  })

  assert.equal(found.status, "inconclusive")
  assert.equal(found.reason, "required-measurement-missing")
})

test("rejects unknown measurement sources", () => {
  const result = validateLayoutMeasurementPacks([
    measurementPack({ sourceKind: "inferred" }),
  ])

  assert.equal(result.valid, false)
  assert.ok(result.issues.some((issue) => issue.includes("source.kind")))
})
