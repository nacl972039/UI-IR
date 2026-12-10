// Phase 2B CP4 offline deterministic archive runner. One headless Chromium launch, scripted injected proposers only, no
// local model configuration, no model listing request and globalThis.fetch disabled for the whole run. It writes exactly
// experiment.json and evidence-manifest.json into a fresh attempt directory with wx and reads both back.
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { deriveCrossViewportMetrics } from "../../../packages/ui-ir/src/layout-phase2b/replay.js"
import { redactFailureMessage } from "../../../packages/ui-ir/src/layout-phase2b/loop.js"
import { CP4_ARCHIVE_ROOT, CP4_EXPERIMENT_SCHEMA, CP4_MANIFEST_SCHEMA, archiveDestination, canonicalJson, dependencyDigests,
  groupMetricCases, negativeControlPass, repositoryRoot, writeCp4Archive } from "./archive.mjs"
import { runCp4Controls } from "./cases.mjs"

export const CP4_ATTEMPT = CP4_ARCHIVE_ROOT + "/attempt-20261209-phase2b-cp4-01"
export const CP4_DEPENDENCY_ENTRIES = Object.freeze([
  "scripts/research/phase2b/run-cp4.mjs",
  "packages/ui-ir/tests/phase2b-cp1.test.mjs",
  "packages/ui-ir/tests/phase2b-cp2.test.mjs",
  "packages/ui-ir/tests/phase2b-cp3.test.mjs",
  "packages/ui-ir/tests/phase2b-cp4.test.mjs",
])

const git = (...args) => execFileSync("git", args, { cwd: repositoryRoot, encoding: "utf8" }).trim()

async function packageVersions(names) {
  const out = {}
  for (const name of names) {
    try {
      out[name] = JSON.parse(await readFile(path.join(repositoryRoot, "node_modules", name, "package.json"), "utf8")).version ?? null
    } catch {
      out[name] = null
    }
  }
  return out
}

export async function runCp4({ output = CP4_ATTEMPT } = {}) {
  const destination = archiveDestination(output)
  if (existsSync(destination)) throw new Error("phase2b-cp4:destination-exists")
  const baselineCommit = git("rev-parse", "HEAD")
  const branch = git("branch", "--show-current")
  const dependencies = await dependencyDigests(CP4_DEPENDENCY_ENTRIES)
  const versions = await packageVersions(dependencies.packages)
  const network = { calls: 0 }
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => { network.calls += 1; throw new Error("phase2b-cp4:network-disabled") }
  let controls, chromiumVersion
  try {
    const browser = await chromium.launch({ headless: true })
    try {
      chromiumVersion = browser.version()
      controls = await runCp4Controls(browser)
    } finally {
      await browser.close()
    }
  } finally {
    globalThis.fetch = originalFetch
  }
  const after = await dependencyDigests(CP4_DEPENDENCY_ENTRIES)
  if (canonicalJson(after) !== canonicalJson(dependencies)) throw new Error("phase2b-cp4:dependencies-changed-during-run")
  const attemptId = path.basename(destination)
  const environment = { node: process.version, platform: process.platform, arch: process.arch, chromium: chromiumVersion,
    playwright: versions.playwright ?? null }
  const experiment = {
    schema: CP4_EXPERIMENT_SCHEMA, attemptId, baselineCommit, branch, environment,
    execution: { mode: "offline-scripted", llmRequests: network.calls, httpRequests: network.calls, configLoaded: false,
      networkGuard: "globalThis.fetch", proposerKinds: ["injected"], browserLaunches: 1 },
    dependencies, packageVersions: versions,
    cases: controls.cases, orderInvariance: controls.orderInvariance, negatives: controls.negatives,
    historical: controls.historical,
    crossViewport: { metrics: structuredClone(deriveCrossViewportMetrics(groupMetricCases(controls.cases))) },
    negativeControls: { pass: controls.negatives.filter(negativeControlPass).length, total: controls.negatives.length },
    partB: { ...controls.partB, attachments: {} },
  }
  const manifest = {
    schema: CP4_MANIFEST_SCHEMA, attemptId, baselineCommit, branch, environment, dependencies, packageVersions: versions,
    plans: [...controls.cases, ...controls.negatives].map(c => ({ caseId: c.caseId, label: c.label, order: [...c.order],
      planDigest: c.plan.digest, toleranceDigest: c.plan.toleranceDigest, frameBindingDigest: c.frameBindingDigest })),
    attachments: {},
  }
  const report = await writeCp4Archive({ destination, experiment, manifest })
  return { report, experiment }
}

function summaryOf({ report, experiment }) {
  const short = v => (typeof v === "string" ? v.slice(0, 19) : v)
  return {
    destination: path.relative(repositoryRoot, report.destination).split(path.sep).join("/"),
    files: report.files, scan: report.scan, verification: report.verification, baselineCommit: experiment.baselineCommit,
    branch: experiment.branch, environment: experiment.environment, execution: experiment.execution,
    dependencyFiles: experiment.dependencies.files.length, packageVersions: experiment.packageVersions,
    cases: experiment.cases.map(c => ({ caseId: c.caseId, label: c.label, status: c.run.status, stopReason: c.run.stopReason,
      proposerCalls: c.run.proposerCalls, viewportEvaluations: c.run.viewportEvaluations, oracleCalls: c.oracleCalls,
      accepted: c.run.accepted.length, proposals: c.run.proposals.map(p => [p.round, p.proposalIndex, p.patchId, p.outcome,
        p.rule + ":" + p.code, p.environmentId]), initialJointPhi: c.run.initialJointPhi, finalJointPhi: c.run.finalJointPhi,
      fingerprints: [short(c.run.initialFingerprint), short(c.run.finalFingerprint)], frameBindingDigest: short(c.frameBindingDigest),
      replay: { ok: c.replay.ok, code: c.replay.code, acceptedTransactions: c.replay.acceptedTransactions,
        viewportChecks: c.replay.viewportChecks, finalFingerprintMatch: c.replay.finalFingerprint === c.run.finalFingerprint } })),
    orderInvariance: experiment.orderInvariance,
    negatives: experiment.negatives.map(n => ({ name: n.name, status: n.run.status, stopReason: n.run.stopReason, gate: n.run.gate,
      blocking: n.run.blocking, proposerCalls: n.run.proposerCalls, scriptedProposerCalls: n.scriptedProposerCalls.length,
      oracleCalls: n.oracleCalls, pass: negativeControlPass(n) })),
    historical: experiment.historical, metrics: experiment.crossViewport.metrics, negativeControls: experiment.negativeControls,
    partB: { slots: experiment.partB.slots, hookCalls: experiment.partB.hookCalls, oracleCalls: experiment.partB.oracleCalls,
      attachments: experiment.partB.attachments },
  }
}

function parseArgs(argv) {
  const options = {}
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--output" && typeof argv[i + 1] === "string") {
      options.output = argv[i + 1]
      i += 1
    } else {
      throw new Error("phase2b-cp4:unsupported-argument")
    }
  }
  return options
}

const self = fileURLToPath(import.meta.url)
const invokedDirectly = typeof process.argv[1] === "string" && path.resolve(process.argv[1]).toLowerCase() === self.toLowerCase()
if (invokedDirectly) {
  try {
    console.log("CP4_ARCHIVE " + JSON.stringify(summaryOf(await runCp4(parseArgs(process.argv.slice(2))))))
  } catch (error) {
    console.error("CP4_FAILED " + redactFailureMessage((error?.name ?? "Error") + ": " + (error?.message ?? error)))
    process.exitCode = 1
  }
}
