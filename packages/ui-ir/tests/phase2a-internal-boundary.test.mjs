import test from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"

// G0b failed, so Phase 2A lives in src/layout-phase2a/ and is guarded here instead of in the frozen Phase 1 boundary test.
const SRC = new URL("../src/", import.meta.url)
const PHASE2A_DIR = new URL("layout-phase2a/", SRC)
const PUBLIC_ENTRIES = (() => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
  return Object.entries(pkg.exports).map(([subpath, entry]) => ({ subpath, js: entry.import, types: entry.types }))
})()

async function phase2aExportNames() {
  const files = readdirSync(PHASE2A_DIR).filter((name) => name.endsWith(".js"))
  const names = new Set()
  for (const file of readdirSync(PHASE2A_DIR).filter(name => name.endsWith(".js"))) {
    Object.keys(await import(new URL(file, PHASE2A_DIR))).forEach((name) => names.add(name))
  }
  return { files, names: [...names] }
}

function detectPhase2aLeaks({ exports = [], sources = "" }, names) {
  const terms = ["layout-phase2a", ...names]
  return [
    ...exports.filter((name) => terms.some((term) => name.includes(term)) || /phase2a/i.test(name)).map((name) => "export:" + name),
    ...terms.filter((term) => sources.includes(term)).map((term) => "source:" + term),
  ]
}

test("package exports map has the five expected public entries", () => {
  assert.deepEqual(PUBLIC_ENTRIES.map((entry) => entry.subpath).sort(),
    [".", "./native-runtime", "./visual-web", "./web-evidence", "./workflow-web"])
})

test("no public entry or declaration exposes layout-phase2a or its exports", async () => {
  const { files, names } = await phase2aExportNames()
  assert.ok(files.length >= 2, "phase2a modules are discovered dynamically")
  assert.ok(names.length > 0)
  // The literal basename set proves the dynamic import stays under SRC; package entries must match it exactly.
  const publicFiles = ["index.js", "native-runtime.js", "visual-web.js", "web-evidence.js", "workflow-web.js"]
  assert.deepEqual(PUBLIC_ENTRIES.map(e => e.js).sort(), publicFiles.map(name => "./src/" + name).sort())
  const modules = await Promise.all(["index.js", "native-runtime.js", "visual-web.js", "web-evidence.js", "workflow-web.js"]
    .map(name => import(new URL(name, SRC))))
  for (const entry of PUBLIC_ENTRIES) {
    const module = modules[publicFiles.indexOf(entry.js.slice("./src/".length))]
    const sources = readFileSync(new URL(entry.js.replace(/^\.\/src\//, ""), SRC), "utf8")
      + "\n" + readFileSync(new URL(entry.types.replace(/^\.\/src\//, ""), SRC), "utf8")
    assert.deepEqual(detectPhase2aLeaks({ exports: Object.keys(module), sources }, names), [], entry.subpath)
  }
})

test("no non-phase2a source module imports layout-phase2a", () => {
  const offenders = []
  const walk = (dir, rel) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (item.isDirectory()) {
        if (item.name !== "layout-phase2a") walk(new URL(item.name + "/", dir), rel + item.name + "/")
      } else if (/\.(js|ts|mjs)$/.test(item.name) && readFileSync(new URL(item.name, dir), "utf8").includes("layout-phase2a")) {
        offenders.push(rel + item.name)
      }
    }
  }
  // Keep the computed-import proof URL from escaping into a local traversal helper.
  walk(new URL("../src/", import.meta.url), "")
  assert.deepEqual(offenders, [])
})

test("phase2a leak detector rejects export, prefixless symbol and source leaks", async () => {
  const { names } = await phase2aExportNames()
  assert.deepEqual(detectPhase2aLeaks({ exports: ["publicApi", "layout-phase2a-x"], sources: "import './layout-phase2a/x.js'" }, names),
    ["export:layout-phase2a-x", "source:layout-phase2a"])
  for (const name of names) {
    assert.ok(detectPhase2aLeaks({ exports: [name] }, names).includes("export:" + name), name)
    assert.ok(detectPhase2aLeaks({ sources: "export const " + name + ": unknown" }, names).includes("source:" + name), name)
  }
})
