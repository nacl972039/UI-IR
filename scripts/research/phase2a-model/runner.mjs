import { chromium } from "playwright"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { loadModelConfig, parseModelArgs, credentials, repositoryRoot } from "./config.mjs"
import { transportAllowed } from "./proposer.mjs"
import { runModelCase } from "./cases.mjs"
import { summarizeModelRuns } from "./summary.mjs"
import { evidenceDestination, writeModelEvidence } from "./evidence.mjs"

export async function runModelExperiment({ stage, config, transport = "mock", browser, wallclockMs, onCase } = {}) {
  if (!["preflight", "smoke", "formal"].includes(stage)) throw new TypeError("invalid experiment stage")
  const unavailable = reason => ({ status: "unavailable", reason, runs: [], config: config?.publicConfig ?? null })
  if (config?.status !== "pass" || !transportAllowed(config, transport)) return unavailable("configuration-or-transport-unavailable")
  const secret = credentials(config)
  try {
    const response = await fetch(secret.baseURL + "/models", { redirect: "error", signal: AbortSignal.timeout(config.requestTimeoutMs),
      headers: { authorization: "Bearer " + secret.apiKey } })
    const payload = await response.json()
    if (!response.ok || !Array.isArray(payload.data) || !payload.data.some(entry => entry.id === secret.model))
      return unavailable("requested-model-unavailable")
  } catch { return unavailable("model-list-unavailable") }
  let owned = false
  try {
    if (!browser) { browser = await chromium.launch({ headless: true }); owned = true }
    if (!browser.isConnected()) return unavailable("chromium-unavailable")
    const manifest = { version: "phase2a-model-stage0-v1", stage, transport,
      config: config.publicConfig, wallclockMs: wallclockMs ?? config.wallclockMs,
      requestTimeoutMs: config.requestTimeoutMs, chromiumVersion: browser.version(),
      arms: stage === "formal" ? ["full", "no-attribution"] : ["full"],
      reservations: ["U10 unavailable: pre-revision-structured-result-missing", "C-L2a unavailable: phase1-frozen-viewport-invariant"],
      crossViewportPass: 0, modelQualityClaim: false }
    const runs = []
    if (stage !== "preflight") for (const mode of manifest.arms) {
      const positives = stage === "smoke" ? ["A1", "I1"] : ["A1", "A2", "A3", "A4", "A5", "I1", "I2", "I3", "S1"]
      const cases = mode === "full" && stage === "formal" ? [...positives, "U1", "U2", "U3", "U4", "U5", "U6", "U7", "U8", "U9"] : positives
      for (const caseId of cases) {
        if (onCase) await onCase(caseId)
        runs.push(await runModelCase({ caseId, browser, config, mode, transport, wallclockMs: manifest.wallclockMs }))
      }
    }
    return { status: "pass", manifest, runs, summary: summarizeModelRuns(runs) }
  } catch { return unavailable("experiment-runtime-unavailable") }
  finally { if (owned) await browser.close().catch(() => {}) }
}

export async function modelCli(argv) {
  const args = parseModelArgs(argv)
  // Mock is the default. Real configuration use and live transport require a later explicit authorization.
  const outputRoot = path.join(repositoryRoot, "outputs/research-ui-ir-phase2a-model")
  const destination = path.resolve(args.output ?? path.join(outputRoot, args.stage + "-" + Date.now()))
  evidenceDestination(destination)
  const config = await loadModelConfig(args)
  const result = await runModelExperiment({ ...args, config })
  await writeModelEvidence({ output: destination, files: { "experiment.json": result }, secret: credentials(config)?.apiKey })
  process.stdout.write(JSON.stringify({ status: result.status, cases: result.runs.length }) + "\n")
  return result.status === "pass" ? 0 : 2
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  modelCli(process.argv.slice(2)).then(code => { process.exitCode = code }).catch(() => {
    process.stderr.write("model experiment unavailable\n"); process.exitCode = 2
  })
}
