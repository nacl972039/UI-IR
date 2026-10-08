import test from "node:test"
import assert from "node:assert/strict"
import { access, readFile } from "node:fs/promises"

test("native CI defines independent Compose, Flutter, and SwiftUI lanes", async () => {
  const workflow = await readFile(".github/workflows/ui-ir-native.yml", "utf8")
  assert.match(workflow, /matrix:/)
  assert.match(workflow, /compose/)
  assert.match(workflow, /flutter/)
  assert.match(workflow, /swiftui/)
  assert.match(workflow, /native-evidence-runner\.mjs/)
  assert.match(workflow, /compile/)
  assert.match(workflow, /semanticTree/)
  assert.match(workflow, /screenshot/)
  assert.match(workflow, /if: always\(\)/)
  assert.match(workflow, /retry/i)
  assert.match(workflow, /--strict-evidence/)
  assert.match(workflow, /selected_attempt=0/)
  assert.match(workflow, /attempt-\$1/)
  assert.match(workflow, /retry-summary\.json/)
  assert.match(workflow, /selected_path=/)
  assert.doesNotMatch(workflow, /evidence-run-\\\"\$\(/)
  assert.doesNotMatch(workflow, /Generate Flutter Android host project[\s\S]*continue-on-error/)
  assert.match(workflow, /Archive native case manifest/)
})

test("native case inputs define an explicit fixture cwd and archive artifact for every execution channel", async () => {
  for (const target of ["compose", "flutter", "swiftui"]) {
    const input = JSON.parse(await readFile(`docs/research/native/${target}.json`, "utf8"))
    for (const channel of ["compile", "runtime", "semanticTree", "screenshot"]) {
      assert.equal(typeof input.commands[channel].cwd, "string", `${target}.${channel} cwd`)
      assert.equal(typeof input.commands[channel].artifactPath, "string", `${target}.${channel} artifactPath`)
    }
    assert.equal(typeof input.expectedSemanticTreePath, "string", `${target}.expectedSemanticTreePath`)
    assert.equal(typeof input.referenceScreenshotPath, "string", `${target}.referenceScreenshotPath`)
    await access(`docs/research/native/${input.expectedSemanticTreePath}`)
    await access(`docs/research/native/${input.referenceScreenshotPath}`)
    assert.equal(input.referenceProvenance?.status, "provisional-until-device-calibrated")
    if (target === "swiftui") assert.equal(input.enabled, false)
  }
})

test("Flutter runtime evidence executes its integration fixture on the Android emulator", async () => {
  const input = JSON.parse(await readFile("docs/research/native/flutter.json", "utf8"))
  const runtime = input.commands.runtime
  assert.equal(runtime.command, "bash")
  assert.ok(runtime.args.includes("-lc"))
  const script = runtime.args[runtime.args.indexOf("-lc") + 1]
  assert.match(script, /flutter test integration_test -d emulator-5554/)
})

test("Compose and Flutter manifests require an observed behavior fixture marker", async () => {
  for (const target of ["compose", "flutter"]) {
    const input = JSON.parse(await readFile(`docs/research/native/${target}.json`, "utf8"))
    assert.equal(input.behaviorFixture.required, true)
    assert.equal(input.behaviorFixture.marker, "UI_IR_BEHAVIOR_FIXTURE=pass")
  }
})
