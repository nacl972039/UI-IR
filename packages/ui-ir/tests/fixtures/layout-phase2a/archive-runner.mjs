// One-shot, offline Task 10 runner. Emits a validated file map; the caller persists it with apply_patch.
// Run from the repository root: node packages/ui-ir/tests/fixtures/layout-phase2a/archive-runner.mjs
// No filesystem write API, Hosted client or Native loop is used here.
import assert from "node:assert/strict"
import { readFileSync, readdirSync, existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { chromium } from "playwright"
import { phase2aMatrixCases, runPhase2aMatrixCase, matrixState, frozenOf } from "./matrix-cases.mjs"
import { negativeCases, runNegativeCase } from "./matrix-negative.mjs"
import { replayAcceptedSteps } from "./matrix-replay.mjs"
import { runRedlineDecoys, runRuntimeDecoy, runDedupDecoys, runExpectedInvariance, replayU10Mechanism } from "./matrix-decoys.mjs"
import { runtimeInput } from "./decoy-runtime.mjs"
import { summarizeMatrix, parseTestGate, validateCoverage, collectLocalModuleClosure, shaLF, excluded } from "./archive-support.mjs"

const root = fileURLToPath(new URL("../../../../../", import.meta.url))
const destination = "outputs/research-ui-ir-layout-phase2a/attempt-20261201-phase2a-final-07"
const readonlyDirectories = [
  "outputs/research-ui-ir-layout-phase2a/attempt-20261130-phase2a-final",
  "outputs/research-ui-ir-layout-phase2a/attempt-20261130-phase2a-final-02",
  "outputs/research-ui-ir-layout-phase2a/attempt-20261130-phase2a-final-03",
  "outputs/research-ui-ir-layout-phase2a/attempt-20261201-phase2a-final-04",
  "outputs/research-ui-ir-layout-phase2a/attempt-20261201-phase2a-final-05",
  "outputs/research-ui-ir-layout-phase2a/attempt-20261201-phase2a-final-06",
  "outputs/research-ui-ir-layout-phase2a/attempt-20261127-phase2a-01",
]
const baselinePath = "outputs/research-ui-ir-layout-phase2a/attempt-20261127-phase2a-01/g0/frozen-baseline.json"
const spec = "docs/superpowers/specs/2026-11-27-ui-ir-phase2a-attributed-patch-loop-design.md"
const plan = "docs/superpowers/plans/2026-11-27-ui-ir-phase2a-attributed-patch-loop.md"
const json = v => JSON.stringify(v, null, 2) + "\n"
const read = relative => readFileSync(path.join(root, relative), "utf8")
const walk = relative => readdirSync(path.join(root, relative), { withFileTypes: true }).flatMap(entry => {
  const name = relative + "/" + entry.name
  return entry.isDirectory() ? walk(name) : [name]
})
const files = {}
const emit = (name, data) => {
  assert.ok(!excluded(name))
  assert.ok(!Object.hasOwn(files, name), "duplicate archive file")
  files[name] = typeof data === "string" ? data.replace(/\r\n/g, "\n") : json(data)
}

async function command(executable, args) {
  const child = spawn(executable, args, { cwd: root, shell: false })
  const chunks = []
  child.stdout.on("data", data => chunks.push(data))
  child.stderr.on("data", data => chunks.push(data))
  const exitCode = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve) })
  const bytes = Buffer.concat(chunks)
  return { command: [executable, ...args], exitCode, text: bytes.toString("utf8").replace(/\r\n/g, "\n"),
    rawSha256: createHash("sha256").update(bytes).digest("hex") }
}

function frozenCheck(baseline) {
  const rows = Object.entries(baseline).map(([file, expected]) => ({ file, expected, actual: shaLF(read(file)) }))
  assert.equal(rows.length, 48)
  assert.ok(rows.every(r => r.actual === r.expected), "frozen LF baseline mismatch")
  return rows
}

function readonlySnapshot() {
  return Object.fromEntries(readonlyDirectories.map(directory => [directory,
    Object.fromEntries(walk(directory).sort().map(file => [file,
      createHash("sha256").update(readFileSync(path.join(root, file))).digest("hex")]))]))
}

async function main() {
  assert.equal(existsSync(path.join(root, destination)), false, "archive destination already exists; never overwrite")
  const readonlyBefore = readonlySnapshot()
  const branch = await command("git", ["branch", "--show-current"])
  assert.equal(branch.text.trim(), "feat/ui-ir-layout-phase2a")
  const head = await command("git", ["rev-parse", "HEAD"])
  const baseline = JSON.parse(read(baselinePath)), before = frozenCheck(baseline)
  const phase1Files = [...new Set([...Object.keys(baseline).filter(f => f.includes("/tests/fixtures/layout-2d/")),
    ...readdirSync(path.join(root, "packages/ui-ir/tests")).filter(n => /^layout-.*\.test\.mjs$/.test(n))
      .map(n => "packages/ui-ir/tests/" + n)])].sort()
  assert.equal(phase1Files.length, 37)
  const phase1Before = []
  for (const file of phase1Files) {
    const original = await command("git", ["show", "HEAD:" + file])
    const actual = createHash("sha256").update(readFileSync(path.join(root, file))).digest("hex")
    assert.equal(original.exitCode, 0, "original Phase 1 file unavailable: " + file)
    assert.equal(actual, original.rawSha256, "original Phase 1 bytes changed: " + file)
    phase1Before.push({ file, expected: original.rawSha256, actual })
  }
  const positives = [], negatives = [], decoys = [], mechanisms = []
  const browser = await chromium.launch({ headless: true })
  const browserVersion = browser.version()
  try {
    for (const sample of phase2aMatrixCases) {
      const run = await runPhase2aMatrixCase(sample, { browser })
      const replay = await replayAcceptedSteps(sample, run, { browser })
      const initialStage = run.out.audit.find(r => r.kind === "oracle").stage
      assert.equal(initialStage, sample.caseId.startsWith("A") ? "artifact" : ["I1", "S1"].includes(sample.caseId) ? "preflight" : "runtime")
      assert.deepEqual(run.diagnostics, [])
      assert.equal(run.out.oracleRuns, run.out.rounds + 1)
      assert.equal(run.proposerCalls, run.out.rounds)
      if (sample.caseId === "S1") {
        assert.deepEqual(replay.map(r => [r.beforeStage, r.afterStage]), [["preflight", "runtime"], ["runtime", "pass"]])
        assert.ok(replay[0].afterViolations > replay[0].beforeViolations)
      }
      const row = { caseId: sample.caseId, initialStage, progressOutcome: run.out.progressOutcome,
        stopReason: run.out.stopReason, rounds: run.out.rounds, oracleRuns: run.out.oracleRuns,
        proposerCalls: run.proposerCalls, replay }
      positives.push(row)
      emit("cases/" + sample.caseId + ".json", { sample, initialState: matrixState(sample), frozen: frozenOf(sample), row, run, replay })
    }
    for (const sample of negativeCases) {
      const row = await runNegativeCase(sample, { browser })
      if (sample.caseId !== "U10") assert.equal(row.repairClass, sample.requiredClass)
      negatives.push(row)
      emit("cases/" + sample.caseId + ".json", { sample, row, execution: row.execution ?? null })
    }
    for (const baseId of ["N6", "N7c"]) {
      const row = await runNegativeCase({ ...negativeCases.find(r => r.caseId === "U9"), baseId }, { browser })
      assert.equal(row.repairClass, "capability-gap"); assert.equal(row.proposerCalls, 0)
      emit("supplement/U9-" + baseId + ".json", row)
    }
    decoys.push(...await runRedlineDecoys({ browser }))
    for (const row of decoys) {
      assert.equal(row.rule, row.requiredRule)
      assert.equal(row.candidateOracle, row.caseId === "C-R2" ? 1 : 0)
    }
    decoys.push(await runRuntimeDecoy("C-L2a", { browser }))
    for (const id of ["C-L2a-mechanism", "C-L2b"]) {
      const row = await runRuntimeDecoy(id, { browser })
      assert.equal(row.l0.ok, true); assert.equal(row.candidateOracle, 1)
      assert.equal(row.rule, id === "C-L2b" ? "p_i-out-regression" : "p_c-loss")
      assert.equal(row.artifactBefore, "pass"); assert.equal(row.artifactAfter, "pass")
      assert.equal(row.runtimeBefore, "violated"); assert.equal(row.runtimeAfter, "violated")
      assert.ok(row.repaired.length && row.lost.length)
      ;(id === "C-L2b" ? decoys : mechanisms).push(row)
      emit("cases/" + id + ".json", { row, input: runtimeInput(id), loop: row.loop, observations: row.observations })
    }
    const dedup = await runDedupDecoys({ browser })
    for (const row of dedup) {
      assert.equal(row.candidateOracle, row.caseId === "C-FP" ? 0 : 2)
      assert.equal(row.stopReason, "budget-exhausted:consecutiveRejections")
      assert.ok(row.rules.includes("fingerprint"))
    }
    decoys.push(...dedup, ...await runExpectedInvariance({ browser }))
    mechanisms.push(await replayU10Mechanism())
  } finally { await browser.close() }
  const matrix = { positives, negatives, decoys, mechanisms }, counters = summarizeMatrix(matrix)
  emit("matrix.json", matrix)
  emit("matrix-rows.jsonl", [...positives, ...negatives, ...decoys, ...mechanisms].map(r => JSON.stringify(r)).join("\n") + "\n")
  for (const [i, row] of [...decoys, ...mechanisms].entries()) {
    const name = "controls/" + String(i + 1).padStart(2, "0") + "-" + row.caseId.replaceAll("/", "-") + ".json"
    emit(name, { row, execution: row.execution ?? null })
  }
  const tests = readdirSync(path.join(root, "packages/ui-ir/tests")).filter(n => /^(phase2a-|layout-).*\.test\.mjs$/.test(n))
    .sort().map(n => "packages/ui-ir/tests/" + n)
  const npmLookup = await command(process.platform === "win32" ? "where.exe" : "which", [process.platform === "win32" ? "npm.cmd" : "npm"])
  assert.equal(npmLookup.exitCode, 0, "npm CLI unavailable")
  const npm = process.platform === "win32"
    ? path.join(path.dirname(npmLookup.text.trim().split("\n")[0]), "node_modules", "npm", "bin", "npm-cli.js")
    : npmLookup.text.trim()
  assert.ok(existsSync(npm), "npm CLI missing")
  const commands = [
    ["phase2a-layout.log", process.execPath, ["--test", "--test-reporter=spec", ...tests]],
    ["full-test-ui-ir.log", process.execPath, [npm, "run", "test:ui-ir"]],
    ["typecheck.log", process.execPath, [npm, "run", "typecheck"]],
    ["build.log", process.execPath, [npm, "run", "build"]],
    ["git-diff-check.log", "git", ["diff", "--check"]],
  ]
  const gates = []
  for (const [name, executable, args] of commands) {
    const result = await command(executable, args)
    emit(name, result.text)
    assert.equal(result.exitCode, 0, name + " failed; archive aborted\n" + result.text)
    gates.push({ log: name, command: result.command, exitCode: result.exitCode,
      ...(name.includes("layout") || name.includes("test-ui-ir") ? { totals: parseTestGate(result.text, result.exitCode) } : {}) })
  }
  const after = frozenCheck(baseline)
  emit("frozen-verification.json", { baselinePath, before, after, mismatches: after.filter(r => r.actual !== r.expected) })
  emit("gates.json", gates)
  if (process.env.PHASE2A_ARCHIVE_RED_LOG) emit("red/task10-archive-red.log", process.env.PHASE2A_ARCHIVE_RED_LOG)
  const entrypoints = readdirSync(path.join(root, "packages/ui-ir/tests")).filter(n => n.endsWith(".test.mjs"))
    .map(n => "packages/ui-ir/tests/" + n)
  const closureOptions = { root, entrypoints: [...entrypoints, "packages/ui-ir/tests/fixtures/layout-phase2a/archive-runner.mjs"] }
  const moduleClosure = collectLocalModuleClosure(closureOptions)
  const dependencyFiles = [...new Set([
    ...moduleClosure,
    ...walk("packages/ui-ir/src"), ...walk("packages/ui-ir/tests"), ...walk("src"),
    "package.json", "package-lock.json", "pnpm-lock.yaml", "tsconfig.json", "vite.config.ts", "index.html", spec, plan, baselinePath,
    ...walk("outputs/research-ui-ir-layout-phase1/attempt-20261127-phase1-05/cases"),
  ])].filter(f => existsSync(path.join(root, f)) && /\.(js|mjs|cjs|json|ts|tsx|css|html|md|yaml)$/.test(f)).sort()
  const sourceDigests = Object.fromEntries(dependencyFiles.map(f => [f, shaLF(read(f))]))
  validateCoverage(dependencyFiles, sourceDigests, closureOptions)
  emit("module-closure.json", { entrypoints: closureOptions.entrypoints, files: moduleClosure,
    researchScripts: moduleClosure.filter(file => file.startsWith("scripts/research/")), missing: [] })
  const readonlyAfter = readonlySnapshot()
  assert.deepEqual(readonlyAfter, readonlyBefore, "prior archive changed during execution")
  const phase1After = phase1Before.map(row => ({ ...row,
    actual: createHash("sha256").update(readFileSync(path.join(root, row.file))).digest("hex") }))
  assert.deepEqual(phase1After, phase1Before, "original Phase 1 file changed during execution")
  emit("readonly-verification.json", { algorithm: "sha256-raw-bytes", before: readonlyBefore, after: readonlyAfter, changed: [],
    phase1: { before: phase1Before, after: phase1After, changed: [] } })
  emit("inputs/spec-execution-snapshot.md", read(spec))
  emit("inputs/plan-execution-snapshot.md", read(plan))
  const formatFiles = [...walk("packages/ui-ir/src/layout-phase2a"), ...walk("packages/ui-ir/tests/fixtures/layout-phase2a"),
    ...tests.filter(f => path.basename(f).startsWith("phase2a-")), spec, plan]
  const formatIssues = formatFiles.flatMap(file => {
    const text = read(file), issues = text.includes("\r") ? [{ file, kind: "CR" }] : []
    text.split("\n").forEach((line, i) => { if (/[ \t]+$/.test(line)) issues.push({ file, line: i + 1, kind: "trailing-whitespace" }) })
    return issues
  })
  assert.deepEqual(formatIssues, [], "source format gate")
  emit("format-check.json", { files: formatFiles, issues: formatIssues })
  emit("summary.md", ["# Phase 2A final evidence (Task 10)", "", "Counters are derived from matrix.json and complete gate logs.", "",
    "- Positive slots: " + counters.positivePass + "; independently replayed steps: " + counters.replayedSteps + ".",
    "- Negative executable slots: " + counters.negativePass + "; unavailable slots: " + counters.unavailable.map(r => r.caseId + " (" + r.reason + ")").join(", ") + ".",
    "- Executable decoy controls: " + counters.decoyControls + "; separate mechanism controls: " + counters.mechanismControls + "; cross-viewport passes: " + counters.crossViewportPass + ".",
    ...gates.filter(g => g.totals).map(g => "- " + g.log + ": " + g.totals.passed + "/" + g.totals.tests + ", skipped=" + g.totals.skipped + "."),
    "", "## Spec section 11 acceptance", "",
    "1. Nine positives converge; S1 takes exactly two rounds. Ten accepted steps independently replay with strict lexicographic checks.",
    "2. U1-U9 stop without proposing. U10 is unavailable, not a historical classification success; U10-mechanism is synthetic and separate.",
    "3. Executable decoys hit their named guards and preserve selected fingerprints. L0-rejected candidates invoke no candidate Oracle. C-L2a is structurally unavailable; its real Chromium mechanism is not a cross-viewport pass.",
    "4. Identity projection and locator consistency gates run in phase2a-layout.log; G3 is static identity, not another browser replay claim.",
    "5. Full regression and focused gates pass; before/after frozen LF baseline contains " + after.length + " unchanged files. Native instances remain static controls, not repair loops.",
    "6. Offline injected/scripted Proposers only; Hosted calls=0. New archive; no prior archive overwrite, no commit.",
    "", "## Explicit reservations", "",
    "- U10: historical pre-revision structured result missing; U10-mechanism uses archived N9b plus a synthetic consistent integrity report, not a P2 historical failure or fresh browser proof.",
    "- C-L2a: frozen viewport-invariant certification subset; mechanism-only p_c-loss is separate.",
    "- I2 uses F3 explicit anchor (not F4 overlap); I3 is three-environment anchor violation, not single-viewport responsive geometry.",
    "- Local Chromium " + browserVersion + " only; no model quality, Native runtime, screenshot equivalence or production generalization claim.",
    "- CP4 is a subsequent independent review of this sealed execution snapshot, recorded separately; review does not rewrite captured inputs.", ""].join("\n"))
  const archiveDigests = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, shaLF(text)]))
  const manifest = { version: "uiir.phase2a.final-archive.v1", status: "execution-validated-awaiting-cp4",
    baselineCommit: "09cdf43", head: head.text.trim(), branch: branch.text.trim(), nodeVersion: process.version,
    chromiumVersion: browserVersion, platform: process.platform, architecture: process.arch, timezone: "Asia/Singapore",
    hostedCalls: 0, nativeRepairLoops: 0, destination, counters, gates, frozenFiles: after.length,
    sourceDigestAlgorithm: "sha256-utf8-lf", requiredDependencyFiles: dependencyFiles, sourceDigests, archiveDigests,
    documentationSnapshots: { [spec]: "inputs/spec-execution-snapshot.md", [plan]: "inputs/plan-execution-snapshot.md" },
    reviewPolicy: "CP4 is appended to spec section 12 after sealing. Documentation digests identify captured execution snapshots, not later append-only review records.",
    digestExclusions: [{ file: "manifest.json", reason: "self-reference; manifest LF digest is stored in manifest.sha256" },
      { file: "manifest.sha256", reason: "checksum anchor cannot hash itself" }],
    excludedPaths: ["visual-*.png", "outputs/research-ui-ir-v2-paired-harness-hosted-smoke/"],
    reservations: counters.unavailable, supersededAttempts: [
      { path: "attempt-20261127-phase2a-01", reason: "historical incremental RED/GREEN; not final archive, unchanged" },
      { path: "attempt-20261130-phase2a-final", reason: "prior CP4 FAIL: four P1 and three P2 findings; retained read-only, excluded from final acceptance" },
      { path: "attempt-20261130-phase2a-final-02", reason: "prior CP4 FAIL: P1-A, P1-B, P2-A and P2-B; retained read-only, excluded from final acceptance" },
      { path: "attempt-20261130-phase2a-final-03", reason: "prior CP4 FAIL: Turing P1-1, P2-1 and P2-2; retained read-only, excluded from final acceptance" },
      { path: "attempt-20261201-phase2a-final-04", reason: "prior CP4 FAIL: Newton P1-1, P2-1 and P2-2; retained read-only, excluded from final acceptance" },
      { path: "attempt-20261201-phase2a-final-05", reason: "prior CP4 FAIL: Euclid P1-1, P2-1 and P2-2; retained read-only, excluded from final acceptance" },
      { path: "attempt-20261201-phase2a-final-06", reason: "prior CP4 FAIL: Mill P1-1 and P2-1 through P2-4; retained read-only, excluded from final acceptance" }],
    reproduction: "node packages/ui-ir/tests/fixtures/layout-phase2a/archive-runner.mjs; output is an apply_patch file-map envelope; refuses existing destination" }
  emit("manifest.json", manifest)
  emit("manifest.sha256", shaLF(files["manifest.json"]) + "  manifest.json\n")
  process.stdout.write(JSON.stringify({ destination, files }) + "\n")
}

main().catch(error => { console.error(error.stack ?? String(error)); process.exitCode = 1 })
