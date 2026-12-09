// Phase 2B CP4 archive (offline). Canonical LF JSON, a sensitive-content scan, a fixed destination policy,
// verification that re-derives every reported count from the serialized per-case evidence, the real static import
// closure with SHA-256 digests, and a two-file wx writer with raw-byte readback. It never reads local model
// configuration and shares no code with the Phase 2A model scripts.
import { createHash } from "node:crypto"
import { existsSync, statSync } from "node:fs"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { builtinModules } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { deriveCrossViewportMetrics } from "../../../packages/ui-ir/src/layout-phase2b/replay.js"

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
export const CP4_ARCHIVE_ROOT = "outputs/research-ui-ir-layout-phase2b"
export const CP4_EXPERIMENT_SCHEMA = "ui-ir-phase2b-cp4-experiment/v1"
export const CP4_MANIFEST_SCHEMA = "ui-ir-phase2b-cp4-manifest/v1"
const FILES = Object.freeze(["evidence-manifest.json", "experiment.json"])
const ATTEMPT = /^attempt-\d{8}-[a-z0-9]+(?:-[a-z0-9]+)*$/
const BUILTINS = new Set(builtinModules)
// Credential shapes and the local model configuration name; a hit reports only the pattern name and its count.
const SENSITIVE = Object.freeze([
  ["sk-key", /\bsk-[A-Za-z0-9_-]{8,}/g],
  ["api-key", /api[_-]?key/gi],
  ["bearer", /\bbearer\s+[A-Za-z0-9._~+\/=-]{8,}/gi],
  ["authorization", /authorization/gi],
  ["password", /password/gi],
  ["secret", /secret/gi],
  ["access-token", /access[_-]?token/gi],
  ["local-config", /llm-uiir-hosted\.local\.json/gi],
])
const IMPORTS = Object.freeze([
  /(?:^|[\n;])[ \t]*(?:import|export)\b[^'"`;]*?\bfrom[ \t]*(["'])([^"'\n]+)\1/g,
  /(?:^|[\n;])[ \t]*import[ \t]*(["'])([^"'\n]+)\1/g,
  /\bimport\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g,
])

const fail = reason => { throw new TypeError("phase2b-archive:" + reason) }
const isRecord = v => v !== null && typeof v === "object" && !Array.isArray(v)
const emptyRecord = v => isRecord(v) && Object.getPrototypeOf(v) === Object.prototype && Reflect.ownKeys(v).length === 0
const sha = bytes => "sha256:" + createHash("sha256").update(bytes).digest("hex")
const byPath = (l, r) => (l.path < r.path ? -1 : l.path > r.path ? 1 : 0)
const packageOf = spec => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0])

function normalize(value, seen) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value
  if (typeof value === "number") return Number.isFinite(value) ? value : fail("non-finite-number")
  if (typeof value !== "object") fail("non-json-" + typeof value)
  if (seen.has(value)) fail("cycle")
  seen.add(value)
  let out
  if (Array.isArray(value)) {
    out = []
    for (let i = 0; i < value.length; i += 1) {
      if (!Object.hasOwn(value, i)) fail("sparse-array")
      out.push(normalize(value[i], seen))
    }
  } else {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) fail("non-plain-object")
    out = {}
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) fail("undefined-value")
      Object.defineProperty(out, key, { value: normalize(value[key], seen), enumerable: true, writable: true, configurable: true })
    }
  }
  seen.delete(value)
  return out
}

// Key-sorted, two-space indented, LF-only JSON with exactly one trailing newline; non-JSON values fail closed.
export function canonicalJson(value) {
  return JSON.stringify(normalize(value, new Set()), null, 2) + "\n"
}

export function scanSensitive(input) {
  const text = Buffer.isBuffer(input) ? input.toString("utf8") : String(input)
  const hits = []
  for (const [pattern, re] of SENSITIVE) {
    const count = (text.match(re) ?? []).length
    if (count > 0) hits.push({ pattern, count })
  }
  return hits
}

// Only a fresh attempt-YYYYMMDD-name directory directly under the Phase 2B archive root is accepted.
export function archiveDestination(relative, { root = repositoryRoot } = {}) {
  const prefix = CP4_ARCHIVE_ROOT + "/"
  const rel = typeof relative === "string" ? relative.replace(/\\/g, "/") : ""
  const name = rel.startsWith(prefix) ? rel.slice(prefix.length) : ""
  if (!ATTEMPT.test(name)) fail("destination")
  return path.join(root, CP4_ARCHIVE_ROOT, name)
}

// Metric groups come only from per-case evidence; cases without a metric kind (patchId reuse) are replayed, not counted.
export function groupMetricCases(cases) {
  if (!Array.isArray(cases) || cases.length === 0) fail("cases")
  const groups = new Map()
  for (const c of cases) {
    if (!isRecord(c) || typeof c.caseId !== "string" || !isRecord(c.run)) fail("case-shape")
    if (c.metricKind === null || c.metricKind === undefined) continue
    if (typeof c.metricCase !== "string" || !c.metricCase) fail("metric-case")
    const group = groups.get(c.metricCase) ?? { caseId: c.metricCase, kind: c.metricKind, runs: [] }
    if (group.kind !== c.metricKind) fail("metric-kind")
    group.runs.push({ run: c.run, replay: c.replay ?? null })
    groups.set(c.metricCase, group)
  }
  return [...groups.values()]
}

export function negativeControlPass(entry) {
  const run = isRecord(entry) ? entry.run : null
  return isRecord(run) && run.status === "blocked" && run.proposerCalls === 0
    && Array.isArray(run.accepted) && run.accepted.length === 0 && Array.isArray(run.proposals) && run.proposals.length === 0
    && typeof run.initialFingerprint === "string" && run.finalFingerprint === run.initialFingerprint
    && (entry.scriptedProposerCalls === undefined
      || (Array.isArray(entry.scriptedProposerCalls) && entry.scriptedProposerCalls.length === 0))
}

export function verifyExperiment(experiment) {
  const e = experiment
  if (!isRecord(e) || e.schema !== CP4_EXPERIMENT_SCHEMA) fail("experiment-schema")
  const x = e.execution
  if (!isRecord(x) || x.mode !== "offline-scripted" || x.llmRequests !== 0 || x.httpRequests !== 0 || x.configLoaded !== false) {
    fail("execution")
  }
  let derived
  try {
    derived = deriveCrossViewportMetrics(groupMetricCases(e.cases))
  } catch (error) {
    if (String(error?.message).startsWith("phase2b-archive:")) throw error
    fail("metrics-derivation")
  }
  if (!isRecord(e.crossViewport) || !isRecord(e.crossViewport.metrics)) fail("metrics-missing")
  if (canonicalJson(derived) !== canonicalJson(e.crossViewport.metrics)) fail("metrics-mismatch")
  if (!Array.isArray(e.negatives) || e.negatives.length === 0) fail("negatives")
  if (e.negatives.some(n => !isRecord(n) || n.name === "U10" || n.caseId === "U10")) fail("u10-in-negatives")
  const negativePass = e.negatives.filter(negativeControlPass).length
  if (!isRecord(e.negativeControls) || e.negativeControls.pass !== negativePass || e.negativeControls.total !== e.negatives.length) {
    fail("negative-count")
  }
  const u10 = Array.isArray(e.historical) ? e.historical.filter(h => isRecord(h) && h.caseId === "U10") : []
  if (u10.length !== 1 || u10[0].availability !== "unavailable" || u10[0].countedAsNegativePass !== false
    || u10[0].oracleCalls !== 0 || u10[0].proposerCalls !== 0) fail("u10")
  const b = e.partB
  if (!isRecord(b) || !Array.isArray(b.slots) || b.slots.length === 0) fail("part-b-slots")
  if (b.slots.some(s => !isRecord(s) || s.visual !== null || (Object.hasOwn(s, "instanceVisual") && s.instanceVisual !== null))) {
    fail("part-b-visual")
  }
  if (b.hookCalls !== undefined && (!Array.isArray(b.hookCalls) || b.hookCalls.some(h => !isRecord(h) || h.returned !== null))) {
    fail("part-b-hook")
  }
  if (!emptyRecord(b.attachments)) fail("part-b-attachments")
  const replays = e.cases.filter(c => isRecord(c.replay))
  const total = key => replays.reduce((sum, c) => sum + (Number.isSafeInteger(c.replay[key]) ? c.replay[key] : 0), 0)
  return {
    crossViewportFalsificationPass: derived.crossViewportFalsificationPass,
    crossViewportConvergencePass: derived.crossViewportConvergencePass,
    crossViewportPass: derived.crossViewportPass,
    metricCases: derived.cases.map(c => ({ ...c })),
    negativeControlPass: negativePass, negativeControlTotal: e.negatives.length,
    replayedRuns: replays.length, replayOk: replays.filter(c => c.replay.ok === true).length,
    acceptedTransactions: total("acceptedTransactions"), viewportChecks: total("viewportChecks"),
    u10: u10[0].availability, partBSlots: b.slots.length,
  }
}

// Exactly experiment.json and evidence-manifest.json, created with wx in a directory that must not exist yet, then read
// back as raw bytes: SHA-256, LF-only, one trailing newline, sensitive scan, manifest binding and re-verification.
export async function writeCp4Archive({ destination, experiment, manifest } = {}) {
  if (typeof destination !== "string" || !path.isAbsolute(destination)) fail("destination")
  const parent = path.dirname(destination)
  if (!ATTEMPT.test(path.basename(destination)) || path.basename(parent) !== path.basename(CP4_ARCHIVE_ROOT)
    || path.basename(path.dirname(parent)) !== path.dirname(CP4_ARCHIVE_ROOT)) fail("destination")
  const verification = verifyExperiment(experiment)
  if (!isRecord(manifest) || manifest.schema !== CP4_MANIFEST_SCHEMA) fail("manifest-schema")
  if (Object.hasOwn(manifest, "attachments") && !emptyRecord(manifest.attachments)) fail("manifest-attachments")
  if (Object.hasOwn(manifest, "files") || Object.hasOwn(manifest, "verification")) fail("manifest-reserved")
  const experimentBytes = Buffer.from(canonicalJson(experiment), "utf8")
  const manifestBytes = Buffer.from(canonicalJson({ ...manifest, attachments: {},
    files: [{ name: "experiment.json", bytes: experimentBytes.length, sha256: sha(experimentBytes) }], verification }), "utf8")
  const planned = new Map([["experiment.json", experimentBytes], ["evidence-manifest.json", manifestBytes]])
  for (const [name, bytes] of planned) if (scanSensitive(bytes).length > 0) fail("sensitive:" + name)
  if (existsSync(destination)) fail("exists")
  await mkdir(parent, { recursive: true })
  try {
    await mkdir(destination)
  } catch (error) {
    if (error?.code === "EEXIST") fail("exists")
    throw error
  }
  for (const [name, bytes] of planned) await writeFile(path.join(destination, name), bytes, { flag: "wx" })
  const listing = (await readdir(destination)).sort()
  if (canonicalJson(listing) !== canonicalJson([...FILES])) fail("readback-listing")
  const files = []
  let hits = 0
  for (const [name, bytes] of planned) {
    const back = await readFile(path.join(destination, name))
    const readbackSha256 = sha(back)
    const match = back.equals(bytes) && readbackSha256 === sha(bytes) && !back.includes(13)
      && back[back.length - 1] === 10 && back[back.length - 2] !== 10
    hits += scanSensitive(back).reduce((sum, h) => sum + h.count, 0)
    files.push({ name, bytes: back.length, sha256: sha(bytes), readbackSha256, match })
  }
  const experimentBack = await readFile(path.join(destination, "experiment.json"))
  const manifestBack = JSON.parse((await readFile(path.join(destination, "evidence-manifest.json"))).toString("utf8"))
  if (manifestBack.files?.[0]?.sha256 !== sha(experimentBack) || !emptyRecord(manifestBack.attachments)) fail("readback-manifest")
  const reverified = verifyExperiment(JSON.parse(experimentBack.toString("utf8")))
  if (canonicalJson(reverified) !== canonicalJson(verification)) fail("readback-verification")
  if (hits > 0 || files.some(f => !f.match)) fail("readback")
  return { destination, files, scan: { files: files.length, hits }, verification }
}

function specifiers(text) {
  const code = text.replace(/^[ \t]*\/\/.*$/gm, "")
  const found = new Set()
  for (const re of IMPORTS) for (const m of code.matchAll(re)) found.add(m[2])
  return [...found].sort()
}

// Real static import closure from the given entries: every reached repository file with its raw-byte SHA-256, plus
// the bare package names. A missing relative target, a path outside the repository or any config file fails closed.
export async function dependencyDigests(entries, { root = repositoryRoot } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) fail("dependency-entries")
  const files = new Map(), packages = new Set()
  const queue = entries.map(e => path.resolve(root, e))
  while (queue.length > 0) {
    const file = queue.shift()
    const rel = path.relative(root, file).split(path.sep).join("/")
    if (!rel || rel === ".." || rel.startsWith("../") || path.isAbsolute(rel)) fail("dependency-outside-root")
    if (rel.startsWith("config/") || /local\.json$/i.test(rel)) fail("dependency-config")
    if (files.has(rel)) continue
    if (!existsSync(file) || !statSync(file).isFile()) fail("dependency-missing:" + rel)
    const bytes = await readFile(file)
    files.set(rel, sha(bytes))
    if (!/\.(?:mjs|cjs|js)$/.test(rel)) continue
    for (const spec of specifiers(bytes.toString("utf8"))) {
      if (spec.startsWith(".")) queue.push(path.resolve(path.dirname(file), spec))
      else if (!spec.startsWith("node:") && !BUILTINS.has(spec) && !BUILTINS.has(packageOf(spec))) packages.add(packageOf(spec))
    }
  }
  return { files: [...files].map(([p, s]) => ({ path: p, sha256: s })).sort(byPath), packages: [...packages].sort() }
}
