import test from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { phase2aLocateArtifact } from "../src/layout-phase2a/artifact-locator.js"
import { phase2aCanonicalDigest } from "../src/layout-phase2a/attribution.js"
import { auditLayoutArtifact } from "../src/layout-internal/layout-artifact-audit.js"

// Task 3 (spec 3.4): read-only artifact source locator. It emits loci only; verdicts stay with the Oracle.
const ARCHIVE = new URL("../../../outputs/research-ui-ir-layout-phase1/attempt-20261127-phase1-05/cases/", import.meta.url)
const archivedFiles = () => readdirSync(ARCHIVE).filter((name) => name.endsWith(".json"))
const archived = (name) => JSON.parse(readFileSync(new URL(name.endsWith(".json") ? name : name + ".json", ARCHIVE), "utf8"))

function locatorInput(record, source = record.result.lowering.source) {
  const { fixture, result } = record
  return {
    representative: result.semantic.grounded.representative,
    declaration: result.declaration,
    target: result.lowering.target,
    environment: (fixture.input?.view?.environments ?? [fixture.environment])[0],
    lossBudget: fixture.input?.lossBudget ?? fixture.lossBudget ?? {},
    source,
  }
}

function mutate(source, from, to) {
  const index = source.indexOf(from)
  assert.ok(index >= 0, "mutation anchor present: " + from)
  return source.slice(0, index) + to + source.slice(index + from.length)
}

test("consistency gate: every Phase 1 artifact-pass case locates to an empty difference", () => {
  const tally = { consistent: 0, unsupported: 0 }
  for (const name of archivedFiles()) {
    const record = archived(name)
    if (record.result.artifact?.status !== "pass") continue
    const out = phase2aLocateArtifact(locatorInput(record))
    assert.deepEqual(out.diffs, [], name)
    assert.equal(out.status, record.result.lowering.target === "web" ? "consistent" : "unsupported", name)
    tally[out.status]++
  }
  assert.deepEqual(tally, { consistent: 14, unsupported: 15 })
})

test("N7b: the injected gap fault is located to one node, one field and its exact source range", () => {
  const record = archived("N7b")
  const source = record.result.lowering.source
  const out = phase2aLocateArtifact(locatorInput(record))
  assert.equal(out.status, "located")
  assert.equal(out.diffs.length, 1)
  const [diff] = out.diffs
  assert.equal(diff.nodeId, "root")
  assert.equal(diff.field, "gap")
  assert.equal(diff.property, "gap")
  assert.equal(source.slice(diff.traceRange.start, diff.traceRange.end), "gap:1px")
  assert.equal(diff.actualDigest, phase2aCanonicalDigest("1px"))
})

test("N8 and every other marker coverage break (missing, duplicate, forged) is unlocatable, as R5 requires", () => {
  const n8 = phase2aLocateArtifact(locatorInput(archived("N8")))
  assert.deepEqual(n8, { status: "unlocatable", reason: "marker-coverage-mismatch", diffs: [] })
  const p1 = archived("P1")
  const source = p1.result.lowering.source
  for (const broken of [
    mutate(source, 'data-uiir-layout-node="text"', 'data-uiir-layout-node="b"'),
    mutate(source, 'data-uiir-layout-node="text"', 'data-uiir-layout-node="ghost"'),
    mutate(source, ' data-uiir-layout-node="b"', ""),
  ]) {
    assert.deepEqual(phase2aLocateArtifact(locatorInput(p1, broken)),
      { status: "unlocatable", reason: "marker-coverage-mismatch", diffs: [] })
  }
})

test("A1-A5 controlled mutations each yield exactly one correct node and field", () => {
  const cases = [
    ["A1", "P1", "gap:0px", "gap:6px", "root", "gap", "gap"],
    ["A2", "P2", "flex:1 1 0px", "flex:3 1 0px", "a", "size.inline", "flex"],
    ["A3", "P3a", "overflow-x:clip;", "", "root", "overflow.inline", "overflow-x"],
    // Anchors are whole "property:value" rules so the expected range text equals the replacement.
    ["A4", "P5", "grid-template-columns:repeat(2,minmax(0,1fr))", "grid-template-columns:repeat(3,minmax(0,1fr))", "root", "primitive.value.columns", "grid-template-columns"],
    ["A5", "P4", "left:10px", "left:14px", "b", "anchor.insets.inline", "left"],
  ]
  for (const [id, base, from, to, nodeId, field, property] of cases) {
    const record = archived(base)
    const source = mutate(record.result.lowering.source, from, to)
    const input = locatorInput(record, source)
    const audit = auditLayoutArtifact({ ...input, lowering: { ...record.result.lowering, source } })
    assert.equal(audit.status, "violated", id + ": the frozen audit sees a real artifact defect")
    const out = phase2aLocateArtifact(input)
    assert.equal(out.status, "located", id)
    assert.equal(out.diffs.length, 1, id + ": " + JSON.stringify(out.diffs))
    assert.equal(out.diffs[0].nodeId, nodeId, id)
    assert.equal(out.diffs[0].field, field, id)
    assert.equal(out.diffs[0].property, property, id)
    const slice = source.slice(out.diffs[0].traceRange.start, out.diffs[0].traceRange.end)
    if (to) assert.equal(slice, to.replace(/;$/, ""), id + ": range covers the actual declaration")
    else assert.ok(slice.length > 0 && !slice.includes(from.replace(/;$/, "")), id + ": deleted rule maps to the node style")
    assert.equal(out.diffs[0].actualDigest, phase2aCanonicalDigest(to ? to.replace(/;$/, "").slice(property.length + 1) : null), id)
  }
})

test("outside the certified Web subset the locator returns an empty difference and never guesses", () => {
  const native = archivedFiles().find((name) => name.startsWith("compose-"))
  assert.deepEqual(phase2aLocateArtifact(locatorInput(archived(native))), { status: "unsupported", reason: "target-outside-certified-web-subset", diffs: [] })
  const p1 = archived("P1")
  const source = p1.result.lowering.source
  for (const [broken, reason] of [
    [mutate(source, '<div data-uiir-layout-node="b"', '<div class="x" data-uiir-layout-node="b"'), "parse-failed"],
    [mutate(source, "gap:0px", "gap:0px;color:red"), "parse-failed"],
    [source.slice(0, -8), "parse-failed"],
    [null, "parse-failed"],
  ]) {
    assert.deepEqual(phase2aLocateArtifact(locatorInput(p1, broken)), { status: "unlocatable", reason, diffs: [] }, String(broken).slice(-40))
  }
  assert.deepEqual(phase2aLocateArtifact({ ...locatorInput(p1), representative: null }),
    { status: "unlocatable", reason: "reference-lowering-unsupported", diffs: [] })
})

test("reference values never leak: the output is identical whatever the reference parameter value is", () => {
  const p1 = archived("P1")
  const source = mutate(p1.result.lowering.source, "gap:0px", "gap:7px")
  const base = locatorInput(p1, source)
  const shifted = structuredClone(base)
  shifted.representative.nodes.find((node) => node.nodeId === "root").gap.value = 3
  const left = phase2aLocateArtifact(base)
  const right = phase2aLocateArtifact(shifted)
  assert.ok(left.diffs.some((diff) => diff.nodeId === "root" && diff.field === "gap"))
  assert.deepEqual(right, left)
  const text = JSON.stringify(left)
  assert.equal(text.includes("px"), false, "no CSS value text in the output")
  for (const diff of left.diffs) assert.deepEqual(Object.keys(diff).sort(), ["actualDigest", "field", "nodeId", "property", "traceRange"])
})

test("locator does not mutate its inputs and its source mentions no expected field", () => {
  const record = archived("N7b")
  const input = locatorInput(record)
  const before = JSON.stringify(input)
  phase2aLocateArtifact(input)
  assert.equal(JSON.stringify(input), before)
  const text = readFileSync(new URL("../src/layout-phase2a/artifact-locator.js", import.meta.url), "utf8")
  assert.equal(/expected/i.test(text), false)
})
