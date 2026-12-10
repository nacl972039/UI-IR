import { spawnSync } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  createNativeEvidenceObservation,
  createNativeEvidenceRun,
  createNativeMetricVector,
  compareNativeSemanticTree,
  compareNativeScreenshot,
  NATIVE_UI_IR_TARGETS,
} from "../../packages/ui-ir/src/native-runtime.js"
import { fnv1a32 } from "../../packages/ui-ir/src/protocol.js"

export const NATIVE_RUNNER_VERSION = "1.0"
export const NATIVE_TOOL_REQUIREMENTS = Object.freeze({
  compose: Object.freeze(["gradle", "adb"]),
  flutter: Object.freeze(["flutter", "adb"]),
  swiftui: Object.freeze(["xcodebuild", "xcrun"]),
})
const EXECUTION_CHANNELS = ["compile", "runtime", "semanticTree", "screenshot"]

function decodeBase64(value) {
  if (value == null) return null
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Buffer.from(value)
  if (typeof value !== "string") return null
  const match = value.match(/^data:[^;]+;base64,(.*)$/s)
  try { return Buffer.from(match ? match[1] : value, "base64") }
  catch { return null }
}

async function expectedSemanticTree(input, outputDir) {
  const inline = input.expectedSemanticTree || input.expectedSemanticObservations || input.benchmarkManifest?.expectedSemanticTree || input.benchmarkManifest?.expectedSemanticObservations
  if (inline) return inline
  const file = input.expectedSemanticTreePath || input.benchmarkManifest?.expectedSemanticTreePath
  if (!file) return null
  try { return JSON.parse(await readFile(path.resolve(input.referenceBaseDir || outputDir || process.cwd(), file), "utf8")) }
  catch { return null }
}

async function referenceScreenshot(input, outputDir) {
  const inline = decodeBase64(input.referenceScreenshotBase64 || input.referenceScreenshot || input.benchmarkManifest?.referenceScreenshotBase64 || input.benchmarkManifest?.referenceScreenshot)
  if (inline) return inline
  const file = input.referenceScreenshotPath || input.benchmarkManifest?.referenceScreenshotPath
  if (!file) return null
  try { return await readFile(path.resolve(input.referenceBaseDir || outputDir || process.cwd(), file)) }
  catch { return null }
}

async function artifactPayload(result, outputDir) {
  if (result?.semanticTree != null) return result.semanticTree
  if (result?.semanticTreeObservation != null) return result.semanticTreeObservation
  if (result?.screenshot != null) return decodeBase64(result.screenshot) || result.screenshot
  if (result?.screenshotPngBase64 != null) return decodeBase64(result.screenshotPngBase64)
  if (result?.artifact?.path) {
    try { return await readFile(result.artifact.path) }
    catch { return null }
  }
  if (typeof result?.stdout === "string" && !/^\[binary output omitted;/i.test(result.stdout)) return result.stdout
  return null
}

function resolveBehaviorFixture(input, runtimeResult) {
  const fixture = input.behaviorFixture && typeof input.behaviorFixture === "object"
    ? { ...input.behaviorFixture }
    : { status: "unavailable", reason: "required behavior fixture was not supplied" }
  const requiresMarker = fixture.required === true || typeof fixture.marker === "string"
  if (!requiresMarker) return { ...fixture, status: fixture.status || "unavailable" }
  if (runtimeResult?.status === "fail") return { ...fixture, status: "fail", reason: "behavior fixture command failed" }
  if (runtimeResult?.status !== "pass") return { ...fixture, status: "unavailable", reason: "behavior fixture command was unavailable" }
  const marker = String(fixture.marker || "")
  if (marker && !String(runtimeResult.stdout || "").includes(marker)) {
    return { ...fixture, status: "fail", reason: "behavior fixture marker was not observed" }
  }
  return { ...fixture, status: "pass", observed: true }
}

async function evaluateStrictEvidence(input, channelResults, commandLog, outputDir) {
  const expectedTree = await expectedSemanticTree(input, outputDir)
  const semanticResult = channelResults.semanticTree || {}
  const actualTree = await artifactPayload(semanticResult, outputDir)
  const semanticComparison = expectedTree == null
    ? { status: "unavailable", reason: "semantic expectations were not supplied", failures: [] }
    : compareNativeSemanticTree(actualTree, expectedTree)
  const expectedPng = await referenceScreenshot(input, outputDir)
  const screenshotResult = channelResults.screenshot || {}
  const actualPng = await artifactPayload(screenshotResult, outputDir)
  const visualComparison = expectedPng == null
    ? { status: "unavailable", reason: "reference screenshot was not supplied" }
    : compareNativeScreenshot(actualPng, expectedPng, {
      threshold: input.threshold,
      regions: input.visualRegions || input.regions,
    })
  const behaviorFixture = resolveBehaviorFixture(input, channelResults.runtime)
  const comparisonArtifacts = []
  if (outputDir) {
    await mkdir(outputDir, { recursive: true })
    if (Buffer.isBuffer(actualPng) || actualPng instanceof Uint8Array) {
      const actualPath = path.join(outputDir, "visual-actual.png")
      await writeFile(actualPath, actualPng)
      comparisonArtifacts.push({ path: actualPath, kind: "visual-actual", mime: "image/png" })
    }
    if (Buffer.isBuffer(expectedPng) || expectedPng instanceof Uint8Array) {
      const referencePath = path.join(outputDir, "visual-reference.png")
      await writeFile(referencePath, expectedPng)
      comparisonArtifacts.push({ path: referencePath, kind: "visual-reference", mime: "image/png" })
    }
    if (visualComparison.diffPngBase64) {
      const diffPath = path.join(outputDir, "visual-diff.png")
      await writeFile(diffPath, Buffer.from(visualComparison.diffPngBase64, "base64"))
      comparisonArtifacts.push({ path: diffPath, kind: "visual-diff", mime: "image/png" })
    }
  }
  commandLog.push({ channel: "semanticComparison", status: semanticComparison.status, failures: semanticComparison.failures || [], reason: semanticComparison.reason || null })
  commandLog.push({ channel: "screenshotComparison", status: visualComparison.status, changedPixels: visualComparison.changedPixels ?? null, pixelDiffRate: visualComparison.pixelDiffRate ?? null, reason: visualComparison.reason || null })
  commandLog.push({ channel: "behaviorFixture", status: behaviorFixture.status, reason: behaviorFixture.reason || null, marker: behaviorFixture.marker || null })
  return { semanticComparison, visualComparison, behaviorFixture, artifacts: comparisonArtifacts }
}

function commandAvailable(command) {
  const lookup = process.platform === "win32" ? "where.exe" : "which"
  return spawnSync(lookup, [command], { stdio: "ignore" }).status === 0
}

export function inspectNativeToolchain(target, options = {}) {
  const platform = String(target || "")
  if (!NATIVE_UI_IR_TARGETS.includes(platform)) throw new Error("unsupported native target: " + platform)
  const required = [...NATIVE_TOOL_REQUIREMENTS[platform]]
  const check = typeof options.commandAvailable === "function" ? options.commandAvailable : commandAvailable
  const available = required.filter((command) => Boolean(check(command)))
  return { target: platform, required, available, missing: required.filter((command) => !available.includes(command)) }
}

function normalizeCommand(value) {
  if (typeof value === "string" && value.trim()) return { command: value.trim(), args: [] }
  if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.command !== "string" || !value.command.trim()) return null
  return {
    command: value.command.trim(),
    args: Array.isArray(value.args) ? value.args.map(String) : [],
    cwd: value.cwd,
    timeoutMs: Number(value.timeoutMs) || 120000,
    artifactPath: typeof value.artifactPath === "string" && value.artifactPath.trim() ? value.artifactPath.trim() : null,
    artifactSourcePath: typeof value.artifactSourcePath === "string" && value.artifactSourcePath.trim() ? value.artifactSourcePath.trim() : null,
    artifactKind: typeof value.artifactKind === "string" && value.artifactKind.trim() ? value.artifactKind.trim() : null,
    artifactMime: typeof value.artifactMime === "string" && value.artifactMime.trim() ? value.artifactMime.trim() : null,
  }
}

function resolveArtifactPath(commandSpec, outputDir) {
  if (!commandSpec?.artifactPath) return null
  return path.isAbsolute(commandSpec.artifactPath)
    ? commandSpec.artifactPath
    : path.resolve(outputDir || process.cwd(), commandSpec.artifactPath)
}

function resolveArtifactSourcePath(commandSpec, outputDir) {
  if (!commandSpec?.artifactSourcePath) return null
  const baseDir = commandSpec.cwd || outputDir || process.cwd()
  return path.isAbsolute(commandSpec.artifactSourcePath)
    ? commandSpec.artifactSourcePath
    : path.resolve(baseDir, commandSpec.artifactSourcePath)
}

function artifactMime(commandSpec, channel) {
  if (commandSpec?.artifactMime) return commandSpec.artifactMime
  if (channel === "screenshot") return "image/png"
  if (channel === "semanticTree") return "application/xml"
  return "text/plain"
}

function commandOutputText(buffer, commandSpec, channel) {
  const mime = artifactMime(commandSpec, channel)
  if (mime.startsWith("image/")) return `[binary output omitted; ${buffer.length} bytes]`
  return buffer.toString("utf8")
}

async function defaultExecute(commandSpec, context = {}) {
  const result = spawnSync(commandSpec.command, commandSpec.args, {
    cwd: commandSpec.cwd || process.cwd(),
    encoding: null,
    timeout: commandSpec.timeoutMs || 120000,
    windowsHide: true,
  })
  const stdout = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(String(result.stdout || ""), "utf8")
  const stderr = Buffer.isBuffer(result.stderr) ? result.stderr : Buffer.from(String(result.stderr || ""), "utf8")
  const commandUnavailable = result.error?.code === "ENOENT"
  const outputPath = resolveArtifactPath(commandSpec, context.outputDir)
  let artifact = null
  if (outputPath) {
    const sourcePath = resolveArtifactSourcePath(commandSpec, context.outputDir)
    let payload = result.status === 0 ? stdout : Buffer.concat([
      stdout,
      stderr,
      result.error?.message ? Buffer.from(String(result.error.message), "utf8") : Buffer.alloc(0),
    ])
    if (sourcePath && result.status === 0) {
      try {
        payload = await readFile(sourcePath)
      } catch (error) {
        return {
          status: "fail",
          exitCode: result.status,
          stdout: stdout.toString("utf8"),
          stderr: stderr.toString("utf8"),
          signal: result.signal || null,
          error: error?.message || "native artifact source is unavailable",
          artifact: null,
        }
      }
    }
    await mkdir(path.dirname(outputPath), { recursive: true })
    await writeFile(outputPath, payload)
    artifact = { path: outputPath, kind: commandSpec.artifactKind || context.channel || "command-output", mime: artifactMime(commandSpec, context.channel) }
  }
  return {
    status: commandUnavailable ? "unavailable" : result.status === 0 ? "pass" : "fail",
    exitCode: result.status,
    stdout: commandOutputText(stdout, commandSpec, context.channel),
    stderr: stderr.toString("utf8"),
    stdoutBytes: stdout.length,
    stderrBytes: stderr.length,
    signal: result.signal || null,
    error: result.error?.message || null,
    artifact,
  }
}

function environmentDigest(platform, input, toolchain) {
  return fnv1a32(JSON.stringify({
    platform,
    toolchain,
    toolchainVersion: input.toolchainVersion || null,
    declaredEnvironment: input.environment || null,
    actualEnvironment: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
    },
  }))
}

function executionEnvironment(platform, input, toolchain) {
  return {
    target: platform,
    declared: input.environment || null,
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    toolchain,
    toolchainVersion: input.toolchainVersion || null,
  }
}

function retryMetadata(input) {
  if (input?.retryAttempt == null && input?.retryCount == null) return null
  const attempt = Math.max(0, Math.floor(Number(input.retryAttempt ?? input.retryCount ?? 0)))
  const maxAttempts = Math.min(2, Math.max(1, Math.floor(Number(input.maxRetryAttempts || 2))))
  return { attempt, maxAttempts }
}

function attachUnifiedEvidence(result, input) {
  const manifest = input?.benchmarkManifest
  if (!manifest || typeof manifest !== "object") return result
  try {
    const evidenceRun = createNativeEvidenceRun(manifest, result)
    return {
      ...result,
      evidenceRun,
      metrics: createNativeMetricVector(evidenceRun, result),
      evidenceAdapter: { status: "pass", protocolVersion: evidenceRun.version },
    }
  } catch (error) {
    return {
      ...result,
      evidenceAdapter: { status: "fail", reason: error?.message || "native evidence adapter failed" },
    }
  }
}

function withRunnerMetadata(observation, platform, input, baseEvidence, failureArtifacts = [], artifacts = []) {
  const commandLog = baseEvidence.commandLog || []
  const toolchainVersion = input.toolchainVersion || null
  const digest = environmentDigest(platform, input, baseEvidence.toolchain)
  const environment = executionEnvironment(platform, input, baseEvidence.toolchain)
  const metadata = {
    compile: observation.channels.compile,
    runtime: observation.channels.runtime,
    semanticTree: observation.channels.semanticTree,
    screenshot: observation.channels.screenshot,
    targetSpecificRuntimeRetained: observation.targetSpecificRuntimeRetained,
    toolchainVersion,
    commandLog: [...commandLog],
    failureArtifacts: [...failureArtifacts],
    artifacts: [...artifacts],
    retry: retryMetadata(input),
    environment,
    environmentDigest: digest,
  }
  const result = {
    ...observation,
    caseId: input.caseId || null,
    ...metadata,
    evidence: {
      ...baseEvidence,
      toolchainVersion,
      environment,
      environmentDigest: digest,
      failureArtifacts: [...failureArtifacts],
      artifacts: [...artifacts],
      retry: retryMetadata(input),
    },
  }
  return attachUnifiedEvidence(result, input)
}

function strictUnavailableResult(result, reason) {
  return {
    ...result,
    semanticComparison: { status: "unavailable", reason },
    visualComparison: { status: "unavailable", reason },
    behaviorFixture: { status: "unavailable", reason },
  }
}

export async function runNativeEvidenceCase(target, input = {}, options = {}) {
  const platform = String(target || input.target || "")
  const toolchain = inspectNativeToolchain(platform, options)
  const baseEvidence = {
    source: "native-evidence-runner",
    runnerVersion: NATIVE_RUNNER_VERSION,
    toolchain,
    commandLog: [],
  }
  if (input.enabled === false) {
    const observation = createNativeEvidenceObservation(platform)
    const result = withRunnerMetadata(observation, platform, input, { ...baseEvidence, reason: "native evidence lane is disabled by input" }, input.failureArtifacts)
    return input.strictEvidence === true ? strictUnavailableResult(result, "native evidence lane is disabled by input") : result
  }
  if (toolchain.missing.length) {
    const observation = createNativeEvidenceObservation(platform)
    const result = withRunnerMetadata(observation, platform, input, { ...baseEvidence, reason: "required toolchain is unavailable" }, input.failureArtifacts)
    return input.strictEvidence === true ? strictUnavailableResult(result, "required toolchain is unavailable") : result
  }
  if (options.execute !== true) {
    const observation = createNativeEvidenceObservation(platform)
    const result = withRunnerMetadata(observation, platform, input, { ...baseEvidence, reason: "native command execution is disabled" }, input.failureArtifacts)
    return input.strictEvidence === true ? strictUnavailableResult(result, "native command execution is disabled") : result
  }

  const outputDir = options.outputDir || options.artifactRootDir || process.cwd()
  const execute = typeof options.executeCommand === "function"
    ? options.executeCommand
    : (commandSpec, channel) => defaultExecute(commandSpec, { channel, outputDir })
  const statuses = {}
  const channelResults = {}
  const failureArtifacts = Array.isArray(input.failureArtifacts) ? [...input.failureArtifacts] : []
  const artifacts = []
  for (const channel of EXECUTION_CHANNELS) {
    const commandSpec = normalizeCommand(input.commands?.[channel])
    if (!commandSpec) {
      statuses[channel] = "unavailable"
      continue
    }
    const result = await execute(commandSpec, channel, platform)
    channelResults[channel] = result || {}
    statuses[channel] = result?.status === "pass" ? "pass" : result?.status === "fail" ? "fail" : "unavailable"
    if (Array.isArray(result?.failureArtifacts)) failureArtifacts.push(...result.failureArtifacts)
    if (result?.artifact && statuses[channel] !== "pass") failureArtifacts.push(result.artifact)
    if (result?.artifact) artifacts.push(result.artifact)
    baseEvidence.commandLog.push({
      channel,
      command: commandSpec.command,
      args: commandSpec.args,
      status: statuses[channel],
      exitCode: result?.exitCode ?? null,
      stdout: result?.stdout || "",
      stderr: result?.stderr || "",
      stdoutBytes: Number.isFinite(result?.stdoutBytes) ? result.stdoutBytes : Buffer.byteLength(String(result?.stdout || ""), "utf8"),
      stderrBytes: Number.isFinite(result?.stderrBytes) ? result.stderrBytes : Buffer.byteLength(String(result?.stderr || ""), "utf8"),
      error: result?.error || null,
      artifactPath: result?.artifact?.path || resolveArtifactPath(commandSpec, outputDir),
      artifactSourcePath: commandSpec.artifactSourcePath || null,
    })
  }
  let strictEvidence = null
  if (input.strictEvidence === true) {
    strictEvidence = await evaluateStrictEvidence(input, channelResults, baseEvidence.commandLog, outputDir)
    statuses.semanticTree = channelResults.semanticTree?.status === "fail" ? "fail" : strictEvidence.semanticComparison.status
    statuses.screenshot = channelResults.screenshot?.status === "fail" ? "fail" : strictEvidence.visualComparison.status
    artifacts.push(...(strictEvidence.artifacts || []))
    if ([strictEvidence.semanticComparison, strictEvidence.visualComparison, strictEvidence.behaviorFixture].some((check) => check?.status !== "pass")) {
      failureArtifacts.push(...(strictEvidence.artifacts || []))
    }
  }
  const observation = createNativeEvidenceObservation(platform, statuses, {
    strict: input.strictEvidence === true,
    semanticComparison: strictEvidence?.semanticComparison,
    visualComparison: strictEvidence?.visualComparison,
    behaviorFixture: strictEvidence?.behaviorFixture,
  })
  const result = withRunnerMetadata(observation, platform, input, baseEvidence, failureArtifacts, artifacts)
  return strictEvidence ? {
    ...result,
    semanticComparison: strictEvidence.semanticComparison,
    visualComparison: strictEvidence.visualComparison,
    behaviorFixture: strictEvidence.behaviorFixture,
  } : result
}

export function nativeEvidenceExitCode(result) {
  return result?.status === "fail" && result?.targetSpecificRuntimeRetained !== true ? 1 : 0
}

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    if (!value.startsWith("--")) continue
    const key = value.slice(2)
    args[key] = argv[index + 1]?.startsWith("--") || argv[index + 1] == null ? true : argv[++index]
  }
  return args
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  if (!args.target || !NATIVE_UI_IR_TARGETS.includes(String(args.target))) throw new Error("--target must be compose, flutter, or swiftui")
  if (!args.input) throw new Error("--input is required")
  const inputPath = path.resolve(String(args.input))
  const input = JSON.parse(await readFile(inputPath, "utf8"))
  input.referenceBaseDir = input.referenceBaseDir || path.dirname(inputPath)
  if (args["retry-attempt"] != null) input.retryAttempt = Number(args["retry-attempt"])
  if (args["strict-evidence"] === true) input.strictEvidence = true
  const result = await runNativeEvidenceCase(String(args.target), input, {
    execute: args.execute === true,
    outputDir: args.output ? path.dirname(path.resolve(String(args.output))) : process.cwd(),
  })
  const text = JSON.stringify(result, null, 2) + "\n"
  if (args.output) {
    const outputPath = path.resolve(String(args.output))
    await mkdir(path.dirname(outputPath), { recursive: true })
    await writeFile(outputPath, text, "utf8")
  }
  else process.stdout.write(text)
  if (args.execute === true) process.exitCode = nativeEvidenceExitCode(result)
  return result
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ""
if (invokedPath && invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(String(error?.message || error) + "\n")
    process.exitCode = 1
  })
}
