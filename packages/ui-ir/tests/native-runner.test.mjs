import test from "node:test"
import assert from "node:assert/strict"
import { deflateSync } from "node:zlib"
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  NATIVE_RUNNER_VERSION,
  nativeEvidenceExitCode,
  inspectNativeToolchain,
  main,
  runNativeEvidenceCase,
} from "../../../scripts/research/native-evidence-runner.mjs"
import { createBenchmarkManifest } from "../src/protocol.js"

function png(red = 255) {
  const crc32 = (buffer) => {
    let crc = 0xffffffff
    for (const byte of buffer) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
    return (crc ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, checksum])
  }
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from([0, red, 0, 0, 255]))), chunk("IEND", Buffer.alloc(0))])
}

test("native runner reports unavailable when required tools are missing", async () => {
  const result = await runNativeEvidenceCase("compose", { caseId: "compose-demo" }, {
    commandAvailable: () => false,
  })

  assert.equal(result.version, NATIVE_RUNNER_VERSION)
  assert.equal(result.status, "unavailable")
  assert.equal(result.targetSpecificRuntimeRetained, false)
  assert.equal(result.channels.compile, "unavailable")
  assert.ok(result.evidence.toolchain.missing.includes("gradle"))
  assert.ok(result.losses.every((loss) => loss.severity === "warn"))
})

test("native runner checks xcrun for SwiftUI runtime evidence", () => {
  const result = inspectNativeToolchain("swiftui", { commandAvailable: (command) => command === "xcodebuild" })
  assert.ok(result.missing.includes("xcrun"))
})

test("native runner preserves an explicitly disabled native lane as unavailable", async () => {
  const result = await runNativeEvidenceCase("swiftui", { caseId: "swiftui-disabled", enabled: false }, {
    commandAvailable: () => true,
    execute: true,
  })
  assert.equal(result.status, "unavailable")
  assert.equal(result.targetSpecificRuntimeRetained, false)
  assert.match(result.evidence.reason, /disabled/i)
})

test("native runner does not claim pass without explicit execution", async () => {
  const toolchain = inspectNativeToolchain("flutter", { commandAvailable: () => true })
  assert.deepEqual(toolchain.missing, [])

  const result = await runNativeEvidenceCase("flutter", { caseId: "flutter-demo" }, {
    commandAvailable: () => true,
    execute: false,
  })
  assert.equal(result.status, "unavailable")
  assert.equal(result.targetSpecificRuntimeRetained, false)
  assert.match(result.evidence.reason, /execution/i)
})

test("native runner archives four execution channels and deterministic environment metadata", async () => {
  const result = await runNativeEvidenceCase("compose", {
    caseId: "compose-executed",
    toolchainVersion: { gradle: "8.7", adb: "35.0.2" },
    environment: { os: "linux", device: "android-emulator" },
    commands: {
      compile: "gradle assembleDebug",
      runtime: "adb shell am instrument",
      semanticTree: "adb shell uiautomator dump",
      screenshot: "adb exec-out screencap -p",
    },
  }, {
    commandAvailable: () => true,
    execute: true,
    executeCommand: async (_command, channel) => ({
      status: "pass",
      exitCode: 0,
      stdout: channel + " stdout",
      stderr: "",
      artifact: channel === "screenshot" ? { path: "artifacts/screenshot.png" } : null,
    }),
  })

  assert.equal(result.status, "pass")
  assert.equal(result.targetSpecificRuntimeRetained, true)
  assert.deepEqual({ compile: result.compile, runtime: result.runtime, semanticTree: result.semanticTree, screenshot: result.screenshot }, {
    compile: "pass", runtime: "pass", semanticTree: "pass", screenshot: "pass",
  })
  assert.deepEqual(result.toolchainVersion, { gradle: "8.7", adb: "35.0.2" })
  assert.ok(Array.isArray(result.commandLog))
  assert.equal(result.commandLog[0].stdout, "compile stdout")
  assert.ok(Array.isArray(result.failureArtifacts))
  assert.deepEqual(result.failureArtifacts, [])
  assert.match(result.environmentDigest, /^fnv1a32-/)
  assert.equal(result.environment.platform, process.platform)
  assert.equal(result.environment.arch, process.arch)
  assert.equal(result.environment.nodeVersion, process.version)
  assert.deepEqual(result.environment.declared, { os: "linux", device: "android-emulator" })
})

test("native runner captures cwd and binary command artifacts under the evidence output directory", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-native-artifacts-"))
  try {
    const input = {
      caseId: "compose-artifacts",
      toolchainVersion: { gradle: "8.7", adb: "35.0.2" },
      commands: Object.fromEntries([
        ["compile", { command: process.execPath, args: ["-e", "process.stdout.write(process.cwd())"], cwd: root, artifactPath: "compile.cwd.txt" }],
        ["runtime", { command: process.execPath, args: ["-e", "process.stdout.write('runtime')"], cwd: root }],
        ["semanticTree", { command: process.execPath, args: ["-e", "process.stdout.write('<hierarchy />')"], cwd: root, artifactPath: "semantic-tree.xml" }],
        ["screenshot", { command: process.execPath, args: ["-e", "process.stdout.write(Buffer.from([1,2,3,4,5,6,7,8,9,10,11,12,13]))"], cwd: root, artifactPath: "screenshot.png", artifactSourcePath: "fixture-screenshot.png" }],
      ]),
    }
    await writeFile(path.join(root, "fixture-screenshot.png"), Buffer.from([137, 80, 78, 71]))
    const result = await runNativeEvidenceCase("compose", input, {
      commandAvailable: () => true,
      execute: true,
      outputDir: root,
    })

    assert.equal(result.status, "pass")
    assert.equal(await readFile(path.join(root, "compile.cwd.txt"), "utf8"), root)
    assert.equal(await readFile(path.join(root, "semantic-tree.xml"), "utf8"), "<hierarchy />")
    assert.deepEqual([...await readFile(path.join(root, "screenshot.png"))], [137, 80, 78, 71])
    assert.ok(result.artifacts.some((artifact) => artifact.path.endsWith("screenshot.png")))
    assert.ok(result.commandLog.some((entry) => entry.artifactPath?.endsWith("semantic-tree.xml")))
    const screenshotLog = result.commandLog.find((entry) => entry.channel === "screenshot")
    assert.match(screenshotLog.stdout, /binary output omitted/i)
    assert.equal(screenshotLog.stdoutBytes, 13)
  } finally {
    await access(root)
    await rm(root, { recursive: true, force: true })
  }
})

test("native runner records missing source artifacts as a channel failure instead of throwing", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-native-missing-artifact-"))
  try {
    const result = await runNativeEvidenceCase("swiftui", {
      caseId: "swiftui-missing-artifact",
      commands: {
        compile: { command: process.execPath, args: ["-e", ""], cwd: root },
        runtime: { command: process.execPath, args: ["-e", ""], cwd: root },
        semanticTree: { command: process.execPath, args: ["-e", ""], cwd: root },
        screenshot: { command: process.execPath, args: ["-e", ""], cwd: root, artifactPath: "screenshot.png", artifactSourcePath: "missing.png" },
      },
    }, {
      commandAvailable: () => true,
      execute: true,
      outputDir: root,
    })

    assert.equal(result.status, "fail")
    assert.equal(result.channels.screenshot, "fail")
    assert.equal(result.targetSpecificRuntimeRetained, false)
    assert.match(result.commandLog.find((entry) => entry.channel === "screenshot").error, /missing\.png|ENOENT/i)
  } finally {
    await access(root)
    await rm(root, { recursive: true, force: true })
  }
})

test("native runner archives command diagnostics when a channel command fails", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-native-failed-command-"))
  try {
    const result = await runNativeEvidenceCase("compose", {
      caseId: "compose-failed-command",
      commands: {
        compile: {
          command: process.execPath,
          args: ["-e", "process.stdout.write('compile stdout'); process.stderr.write('compile stderr'); process.exit(3)"],
          cwd: root,
          artifactPath: "compile.log",
        },
      },
    }, {
      commandAvailable: () => true,
      execute: true,
      outputDir: root,
    })

    assert.equal(result.channels.compile, "fail")
    assert.match(await readFile(path.join(root, "compile.log"), "utf8"), /compile stdout[\\s\\S]*compile stderr/)
    assert.ok(result.failureArtifacts.some((artifact) => artifact.path.endsWith("compile.log")))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("native runner creates the requested output directory for unavailable toolchains", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-native-runner-"))
  try {
    const inputPath = path.join(root, "case.json")
    const outputPath = path.join(root, "nested", "evidence-run.json")
    await import("node:fs/promises").then(({ writeFile }) => writeFile(inputPath, JSON.stringify({ caseId: "compose-cli" }), "utf8"))
    await main(["--target", "compose", "--input", inputPath, "--output", outputPath])
    const result = JSON.parse(await readFile(outputPath, "utf8"))
    assert.equal(result.status, "unavailable")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("native runner attaches unified evidence and metrics when a benchmark manifest is supplied", async () => {
  const manifest = createBenchmarkManifest({
    caseId: "compose.unified",
    family: "interactive-form",
    target: "compose",
    document: { version: "0.1", kind: "ui-ir", screen: { id: "root", kind: "Screen", children: [] } },
    artifact: "@Composable fun UiIrScreen() {}",
    requiredRuntimeChannels: ["compile", "runtime", "semanticTree", "screenshot"],
  })
  const result = await runNativeEvidenceCase("compose", {
    caseId: "compose.unified",
    benchmarkManifest: manifest,
    commands: {
      compile: "compile",
      runtime: "runtime",
      semanticTree: "semanticTree",
      screenshot: "screenshot",
    },
  }, {
    commandAvailable: () => true,
    execute: true,
    executeCommand: async (_command, channel) => ({ status: "pass", stdout: channel, stderr: "", exitCode: 0 }),
  })

  assert.equal(result.evidenceRun.kind, "ui-ir-evidence-run")
  assert.equal(result.evidenceRun.declarationVerdict, "unknown")
  assert.equal(result.evidenceRun.runtimeVerdict.status, "pass")
  assert.equal(result.metrics.compileSuccess, "pass")
  assert.equal(result.metrics.renderSuccess, "pass")
  assert.equal(result.metrics.provenanceIntegrity, "pass")
})

test("strict native runner requires semantic and screenshot references before retaining runtime", async () => {
  const expectedSemanticTree = { nodes: [{ id: "submit", role: "button", text: "Submit", enabled: true, actions: ["click"], label: "Submit", value: "" }] }
  const referenceScreenshot = png()
  const benchmarkManifest = createBenchmarkManifest({
    caseId: "compose.strict-pass", family: "interactive-form", target: "compose",
    document: { version: "0.1", kind: "ui-ir", screen: { id: "root", kind: "Screen", children: [] } },
    artifact: "@Composable fun UiIrScreen() {}",
  })
  const result = await runNativeEvidenceCase("compose", {
    caseId: "compose.strict-pass",
    benchmarkManifest,
    strictEvidence: true,
    expectedSemanticTree,
    referenceScreenshotBase64: referenceScreenshot.toString("base64"),
    behaviorFixture: { status: "pass", steps: [{ status: "pass" }] },
    commands: { compile: "compile", runtime: "runtime", semanticTree: "semanticTree", screenshot: "screenshot" },
  }, {
    commandAvailable: () => true,
    execute: true,
    executeCommand: async (_command, channel) => channel === "semanticTree"
      ? { status: "pass", semanticTree: expectedSemanticTree }
      : channel === "screenshot" ? { status: "pass", screenshot: referenceScreenshot } : { status: "pass" },
  })

  assert.equal(result.semanticComparison.status, "pass")
  assert.equal(result.visualComparison.status, "pass")
  assert.equal(result.targetSpecificRuntimeRetained, true)
  assert.equal(result.evidenceRun.runtimeVerdict.targetSpecificRuntimeRetained, true)
})

test("strict native runner accepts a behavior fixture only after its runtime marker is observed", async () => {
  const expectedSemanticTree = { nodes: [{ id: "submit", role: "button", text: "Submit", enabled: true, actions: ["click"] }] }
  const referenceScreenshot = png()
  const result = await runNativeEvidenceCase("compose", {
    caseId: "compose.behavior-marker",
    strictEvidence: true,
    expectedSemanticTree,
    referenceScreenshotBase64: referenceScreenshot.toString("base64"),
    behaviorFixture: { status: "declared", required: true, marker: "UI_IR_BEHAVIOR_FIXTURE=pass" },
    commands: { compile: "compile", runtime: "runtime", semanticTree: "semanticTree", screenshot: "screenshot" },
  }, {
    commandAvailable: () => true,
    execute: true,
    executeCommand: async (_command, channel) => channel === "runtime"
      ? { status: "pass", stdout: "UI_IR_BEHAVIOR_FIXTURE=pass\\n" }
      : channel === "semanticTree"
        ? { status: "pass", semanticTree: expectedSemanticTree }
        : channel === "screenshot" ? { status: "pass", screenshot: referenceScreenshot } : { status: "pass" },
  })
  assert.equal(result.behaviorFixture.status, "pass")
  assert.equal(result.targetSpecificRuntimeRetained, true)
})

test("strict native runner fails a declared behavior fixture when its marker is absent", async () => {
  const expectedSemanticTree = { nodes: [{ id: "submit", role: "button", text: "Submit", enabled: true, actions: ["click"] }] }
  const referenceScreenshot = png()
  const result = await runNativeEvidenceCase("flutter", {
    caseId: "flutter.behavior-marker-missing",
    strictEvidence: true,
    expectedSemanticTree,
    referenceScreenshotBase64: referenceScreenshot.toString("base64"),
    behaviorFixture: { status: "declared", required: true, marker: "UI_IR_BEHAVIOR_FIXTURE=pass" },
    commands: { compile: "compile", runtime: "runtime", semanticTree: "semanticTree", screenshot: "screenshot" },
  }, {
    commandAvailable: () => true,
    execute: true,
    executeCommand: async (_command, channel) => channel === "runtime"
      ? { status: "pass", stdout: "fixture completed without assertion marker" }
      : channel === "semanticTree"
        ? { status: "pass", semanticTree: expectedSemanticTree }
        : channel === "screenshot" ? { status: "pass", screenshot: referenceScreenshot } : { status: "pass" },
  })
  assert.equal(result.behaviorFixture.status, "fail")
  assert.equal(result.targetSpecificRuntimeRetained, false)
})

test("strict native runner marks semantic mismatch as fail and never retains runtime", async () => {
  const result = await runNativeEvidenceCase("flutter", {
    caseId: "flutter.strict-semantic-fail",
    strictEvidence: true,
    expectedSemanticTree: { nodes: [{ id: "submit", role: "button", text: "Submit", enabled: true, actions: ["click"] }] },
    referenceScreenshotBase64: png().toString("base64"),
    behaviorFixture: { status: "pass" },
    commands: { compile: "compile", runtime: "runtime", semanticTree: "semanticTree", screenshot: "screenshot" },
  }, {
    commandAvailable: () => true,
    execute: true,
    executeCommand: async (_command, channel) => channel === "semanticTree"
      ? { status: "pass", semanticTree: { nodes: [{ id: "submit", role: "button", text: "Wrong", enabled: true, actions: ["click"] }] } }
      : channel === "screenshot" ? { status: "pass", screenshot: png() } : { status: "pass" },
  })

  assert.equal(result.semanticComparison.status, "fail")
  assert.equal(result.channels.semanticTree, "fail")
  assert.equal(result.targetSpecificRuntimeRetained, false)
  assert.ok(result.failureArtifacts.some((artifact) => artifact.kind === "visual-diff"))
})

test("strict native runner keeps missing semantic and visual references unavailable", async () => {
  const result = await runNativeEvidenceCase("compose", {
    caseId: "compose.strict-unavailable",
    strictEvidence: true,
    behaviorFixture: { status: "pass" },
    commands: { compile: "compile", runtime: "runtime", semanticTree: "semanticTree", screenshot: "screenshot" },
  }, {
    commandAvailable: () => true,
    execute: true,
    executeCommand: async () => ({ status: "pass" }),
  })

  assert.equal(result.semanticComparison.status, "unavailable")
  assert.equal(result.visualComparison.status, "unavailable")
  assert.equal(result.targetSpecificRuntimeRetained, false)
})

test("native runner archives an explicit retry attempt without hiding it", async () => {
  const result = await runNativeEvidenceCase("compose", { caseId: "compose-retry", retryAttempt: 2 }, { commandAvailable: () => false })
  assert.deepEqual(result.retry, { attempt: 2, maxAttempts: 2 })
})

test("native runner exposes fail exit codes while keeping unavailable lanes non-fatal", () => {
  assert.equal(nativeEvidenceExitCode({ status: "pass", targetSpecificRuntimeRetained: true }), 0)
  assert.equal(nativeEvidenceExitCode({ status: "unavailable", targetSpecificRuntimeRetained: false }), 0)
  assert.equal(nativeEvidenceExitCode({ status: "fail", targetSpecificRuntimeRetained: false }), 1)
})

test("strict native runner archives actual reference and diff PNGs", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-native-visual-archive-"))
  try {
    const referencePath = path.join(root, "reference.png")
    await writeFile(referencePath, png())
    const expectedSemanticTree = { nodes: [{ id: "submit", role: "button", text: "Submit", enabled: true, actions: ["click"] }] }
    const result = await runNativeEvidenceCase("compose", {
      caseId: "compose.visual-archive",
      strictEvidence: true,
      expectedSemanticTree,
      referenceScreenshotPath: referencePath,
      behaviorFixture: { status: "pass" },
      commands: { compile: "compile", runtime: "runtime", semanticTree: "semanticTree", screenshot: "screenshot" },
    }, {
      commandAvailable: () => true,
      execute: true,
      outputDir: root,
      executeCommand: async (_command, channel) => channel === "semanticTree"
        ? { status: "pass", semanticTree: expectedSemanticTree }
        : channel === "screenshot" ? { status: "pass", screenshot: png() } : { status: "pass" },
    })
    assert.equal(result.visualComparison.status, "pass")
    assert.equal(await readFile(path.join(root, "visual-actual.png")).then((value) => value.length > 0), true)
    assert.equal(await readFile(path.join(root, "visual-reference.png")).then((value) => value.length > 0), true)
    assert.equal(await readFile(path.join(root, "visual-diff.png")).then((value) => value.length > 0), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("strict native runner reads a reference screenshot from the case manifest path", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-ir-native-reference-path-"))
  try {
    const referencePath = path.join(root, "reference.png")
    await writeFile(referencePath, png())
    const expectedSemanticTree = { nodes: [{ id: "submit", role: "button", text: "Submit", enabled: true, actions: ["click"] }] }
    const result = await runNativeEvidenceCase("compose", {
      caseId: "compose.reference-path",
      strictEvidence: true,
      expectedSemanticTree,
      referenceScreenshotPath: referencePath,
      behaviorFixture: { status: "pass" },
      commands: { compile: "compile", runtime: "runtime", semanticTree: "semanticTree", screenshot: "screenshot" },
    }, {
      commandAvailable: () => true,
      execute: true,
      executeCommand: async (_command, channel) => channel === "semanticTree"
        ? { status: "pass", semanticTree: expectedSemanticTree }
        : channel === "screenshot" ? { status: "pass", screenshot: png() } : { status: "pass" },
    })
    assert.equal(result.visualComparison.status, "pass")
    assert.equal(result.targetSpecificRuntimeRetained, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
