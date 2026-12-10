// CP4 offline archive gate: canonical serialization, sensitive-content scan, destination policy, evidence-derived
// verification (metrics, negative controls, U10 slot, Part B slot) and the wx writer with raw-byte readback. No browser,
// no network and no local model configuration are used here; the single real Chromium run lives in the CP4 runner.
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { createHash } from "node:crypto"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { deriveCrossViewportMetrics } from "../src/layout-phase2b/replay.js"
import { CP4_ARCHIVE_ROOT, archiveDestination, canonicalJson, dependencyDigests, scanSensitive, verifyExperiment,
  writeCp4Archive } from "../../../scripts/research/phase2b/archive.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const sha = bytes => "sha256:" + createHash("sha256").update(bytes).digest("hex")
const FP_A = "sha256:" + "a".repeat(64)
const FP_B = "sha256:" + "b".repeat(64)
const MANIFEST = () => ({ schema: "ui-ir-phase2b-cp4-manifest/v1", dependencies: { files: [], packages: [] } })
const tempRoot = () => mkdtemp(path.join(os.tmpdir(), "p2b-cp4-"))

function fakeExperiment(edit = () => {}) {
  const falsify = { run: { status: "stopped", accepted: [], initialFingerprint: FP_A, finalFingerprint: FP_A, proposerCalls: 2,
    proposals: [{ outcome: "rejected", code: "cross-viewport-regression" }] },
  replay: { ok: true, acceptedTransactions: 0, viewportChecks: 0, finalFingerprint: FP_A } }
  const converge = { run: { status: "converged", accepted: [{ round: 1 }], initialFingerprint: FP_A, finalFingerprint: FP_B,
    proposerCalls: 1, proposals: [{ outcome: "accepted", code: "joint-phi-decrease" }] },
  replay: { ok: true, acceptedTransactions: 1, viewportChecks: 2, finalFingerprint: FP_B } }
  const negative = name => ({ name, caseId: "2B/cp3-" + name, run: { status: "blocked", proposerCalls: 0, accepted: [],
    proposals: [], initialFingerprint: FP_A, finalFingerprint: FP_A } })
  const grouped = [{ caseId: "2B/C-L2a-swap", kind: "falsification", runs: [falsify, falsify] },
    { caseId: "2B/P-dual-fit", kind: "convergence", runs: [converge] }]
  const e = {
    schema: "ui-ir-phase2b-cp4-experiment/v1", attemptId: "attempt-20261209-phase2b-cp4-01", baselineCommit: "7".repeat(40),
    execution: { mode: "offline-scripted", llmRequests: 0, httpRequests: 0, configLoaded: false },
    cases: [
      { caseId: "2B/C-L2a-swap", label: "narrow>wide", metricCase: "2B/C-L2a-swap", metricKind: "falsification", ...structuredClone(falsify) },
      { caseId: "2B/C-L2a-swap", label: "wide>narrow", metricCase: "2B/C-L2a-swap", metricKind: "falsification", ...structuredClone(falsify) },
      { caseId: "2B/P-dual-fit", label: "narrow>wide", metricCase: "2B/P-dual-fit", metricKind: "convergence", ...structuredClone(converge) },
      { caseId: "2B/cp3-patchid-reuse", label: "narrow>wide", metricCase: null, metricKind: null, ...structuredClone(converge) },
    ],
    negatives: ["explicit-write", "frame-constraint-conflict", "missing-evidence"].map(negative),
    historical: [{ caseId: "U10", availability: "unavailable", reason: "pre-revision-structured-result-missing",
      countedAsNegativePass: false, oracleCalls: 0, proposerCalls: 0 }],
    crossViewport: { metrics: structuredClone(deriveCrossViewportMetrics(grouped)) },
    negativeControls: { pass: 3, total: 3 },
    partB: { slots: [{ caseId: "2B/P-dual-fit", environmentId: "wide", visual: null }], attachments: {} },
  }
  edit(e)
  return e
}

test("CP4 canonical JSON is key-sorted, LF-only, single trailing newline and rejects non-JSON values", () => {
  const text = canonicalJson({ b: 1, a: { d: [1, "x\r\ny"], c: null } })
  assert.ok(text.indexOf('"a"') < text.indexOf('"b"') && text.indexOf('"c"') < text.indexOf('"d"'))
  assert.ok(!text.includes("\r") && text.endsWith("}\n") && !text.endsWith("\n\n"))
  assert.equal(/[ \t]\n/.test(text), false)
  assert.deepEqual(JSON.parse(text), { a: { c: null, d: [1, "x\r\ny"] }, b: 1 })
  for (const bad of [{ a: undefined }, { a: NaN }, { a: () => 1 }, { a: 1n }, [Infinity]]) {
    assert.throws(() => canonicalJson(bad), /phase2b-archive:/)
  }
})

test("CP4 sensitive scan flags credential shapes and the local config name, and passes clean evidence", () => {
  const samples = ["sk-" + "A".repeat(20), "api" + "Key", "API_" + "KEY=1", "Bearer " + "x".repeat(12), "Author" + "ization: y",
    "pass" + "word", "llm-uiir-hosted" + ".local.json", "sec" + "ret", "access" + "_token"]
  for (const s of samples) assert.ok(scanSensitive("prefix " + s + " suffix").length > 0, s)
  assert.deepEqual(scanSensitive(canonicalJson(fakeExperiment())), [])
})

test("CP4 destination must be a fresh attempt directory directly under the Phase 2B archive root", () => {
  const root = path.join(os.tmpdir(), "p2b-cp4-dest")
  assert.equal(archiveDestination(CP4_ARCHIVE_ROOT + "/attempt-20261209-phase2b-cp4-01", { root }),
    path.join(root, CP4_ARCHIVE_ROOT, "attempt-20261209-phase2b-cp4-01"))
  for (const bad of ["outputs/research-ui-ir-layout-phase2a/attempt-20261209-phase2b-cp4-01",
    CP4_ARCHIVE_ROOT + "/x/attempt-20261209-phase2b-cp4-01", CP4_ARCHIVE_ROOT + "/attempt-2026129-phase2b-cp4-01",
    CP4_ARCHIVE_ROOT + "/../research-ui-ir-phase2a-model/attempt-20261209-phase2b-cp4-01", CP4_ARCHIVE_ROOT, ""]) {
    assert.throws(() => archiveDestination(bad, { root }), /phase2b-archive:destination/, bad)
  }
})

test("CP4 verification re-derives metrics and negative counts from serialized evidence; inconsistent values fail closed", () => {
  const report = verifyExperiment(fakeExperiment())
  assert.deepEqual([report.crossViewportFalsificationPass, report.crossViewportConvergencePass, report.crossViewportPass,
    report.negativeControlPass, report.negativeControlTotal], [1, 1, 2, 3, 3])
  const broken = {
    "metrics-hardcoded": e => { e.crossViewport.metrics.crossViewportPass = 3 },
    "metrics-replay": e => { e.cases[2].replay.ok = false },
    "metrics-missing": e => { delete e.crossViewport.metrics },
    "negative-proposer": e => { e.negatives[1].run.proposerCalls = 1 },
    "negative-count": e => { e.negativeControls.pass = 4 },
    "u10-counted": e => { e.historical[0].countedAsNegativePass = true },
    "u10-available": e => { e.historical[0].availability = "available" },
    "u10-in-negatives": e => { e.negatives.push({ name: "U10", caseId: "U10", run: structuredClone(e.negatives[0].run) }) },
    "visual": e => { e.partB.slots[0].visual = {} },
    "visual-empty": e => { e.partB.slots = [] },
    "attachments": e => { e.partB.attachments = { shot: "x" } },
    "llm": e => { e.execution.llmRequests = 1 },
    "config": e => { e.execution.configLoaded = true },
  }
  for (const [name, edit] of Object.entries(broken)) assert.throws(() => verifyExperiment(fakeExperiment(edit)), /phase2b-archive:/, name)
})

test("CP4 writer creates exactly two files with wx, reads back raw bytes and binds the experiment SHA-256", async () => {
  const root = await tempRoot()
  try {
    const destination = archiveDestination(CP4_ARCHIVE_ROOT + "/attempt-20261209-phase2b-test-01", { root })
    const report = await writeCp4Archive({ destination, experiment: fakeExperiment(), manifest: MANIFEST() })
    assert.deepEqual((await readdir(destination)).sort(), ["evidence-manifest.json", "experiment.json"])
    const exp = await readFile(path.join(destination, "experiment.json"))
    const man = await readFile(path.join(destination, "evidence-manifest.json"))
    const manifest = JSON.parse(man.toString("utf8"))
    const listed = manifest.files.find(f => f.name === "experiment.json")
    assert.equal(listed.sha256, sha(exp))
    assert.equal(listed.bytes, exp.length)
    assert.deepEqual(manifest.attachments, {})
    assert.equal(report.files.find(f => f.name === "experiment.json").readbackSha256, sha(exp))
    assert.equal(report.files.find(f => f.name === "evidence-manifest.json").readbackSha256, sha(man))
    assert.ok(report.files.every(f => f.match === true))
    assert.deepEqual([report.scan.files, report.scan.hits], [2, 0])
    for (const b of [exp, man]) {
      assert.equal(b.includes(13), false)
      assert.equal(b[b.length - 1], 10)
      assert.notEqual(b[b.length - 2], 10)
    }
    await assert.rejects(() => writeCp4Archive({ destination, experiment: fakeExperiment(), manifest: MANIFEST() }), /phase2b-archive:exists/)
    assert.equal(sha(await readFile(path.join(destination, "experiment.json"))), sha(exp))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("CP4 writer refuses sensitive content, attachments or an unverifiable experiment before creating the directory", async () => {
  const root = await tempRoot()
  try {
    const destination = archiveDestination(CP4_ARCHIVE_ROOT + "/attempt-20261209-phase2b-test-02", { root })
    await assert.rejects(() => writeCp4Archive({ destination, manifest: MANIFEST(),
      experiment: fakeExperiment(e => { e.note = "sk-" + "Z".repeat(24) }) }), /phase2b-archive:sensitive/)
    await assert.rejects(() => writeCp4Archive({ destination, manifest: MANIFEST(),
      experiment: fakeExperiment(e => { e.partB.attachments = { a: 1 } }) }), /phase2b-archive:/)
    await assert.rejects(() => writeCp4Archive({ destination, experiment: fakeExperiment(),
      manifest: { ...MANIFEST(), attachments: { a: 1 } } }), /phase2b-archive:/)
    assert.equal(existsSync(destination), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("CP4 dependency digests follow the real import closure of the runner and never include local config", async () => {
  const deps = await dependencyDigests(["scripts/research/phase2b/run-cp4.mjs"], { root: ROOT })
  const paths = deps.files.map(f => f.path)
  for (const p of ["scripts/research/phase2b/run-cp4.mjs", "scripts/research/phase2b/archive.mjs", "scripts/research/phase2b/cases.mjs",
    "packages/ui-ir/src/layout-phase2b/loop.js", "packages/ui-ir/src/layout-phase2b/replay.js",
    "packages/ui-ir/src/layout-phase2b/evaluation.js", "packages/ui-ir/src/layout-phase2b/acceptance.js",
    "packages/ui-ir/src/layout-phase2b/viewport-plan.js", "packages/ui-ir/tests/fixtures/layout-phase2b/cp3-cases.mjs",
    "packages/ui-ir/tests/fixtures/layout-phase2b/cp2-cases.mjs"]) assert.ok(paths.includes(p), p)
  assert.deepEqual(paths, [...paths].sort())
  assert.equal(new Set(paths).size, paths.length)
  assert.ok(paths.every(p => !p.startsWith("config/") && !/local\.json$/.test(p) && !p.includes("\\") && !p.includes("phase2a-model")))
  for (const f of deps.files) assert.equal(f.sha256, sha(await readFile(path.join(ROOT, f.path))))
  assert.ok(deps.packages.includes("playwright"))
})
