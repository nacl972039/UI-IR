// Phase 2A Task 4 test inputs. Every view here is derived in memory from the frozen Phase 1 fixtures or built by hand;
// no Phase 1 fixture file is modified.
import { readdirSync, readFileSync } from "node:fs"
import { loadLayoutCases } from "../layout-2d/index.mjs"
import { phase2aApplyOverlay, phase2aInitEpistemicMap } from "../../../src/layout-phase2a/epistemic-map.js"

export const CASES = Object.fromEntries(loadLayoutCases().map((fixture) => [fixture.caseId, fixture]))

const ARCHIVE = new URL("../../../../../outputs/research-ui-ir-layout-phase1/attempt-20261127-phase1-05/cases/", import.meta.url)
export const archived = (caseId) => JSON.parse(readFileSync(new URL(caseId + ".json", ARCHIVE), "utf8"))

// Sidecar overlay weakening the given paths (default: to inferred), each with its own test evidence.
export function overlayMap(view, paths) {
  const entries = paths.map((item) => {
    const [path, status] = Array.isArray(item) ? item : [item, "inferred"]
    return { path, status, provenance: { source: "test-overlay", evidence: ["test:" + path] } }
  })
  const result = phase2aApplyOverlay(phase2aInitEpistemicMap(view), entries)
  if (!result.ok) throw new Error("overlay rejected: " + JSON.stringify(result.issues))
  return result.map
}

export function conflictRecord(recordId, locus) {
  return { recordId, patchable: true, repairClass: "inferred-conflict", locus }
}

// Frozen inputs of R4, taken from the fixture as plain JSON.
export function frozenOf(fixture) {
  const plain = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))
  return {
    measurementPacks: plain(fixture.input.measurementPacks),
    environments: plain(fixture.input.view.environments),
    toleranceProfile: plain(fixture.toleranceProfile),
    capability: plain(fixture.input.capability),
    lossBudget: plain(fixture.input.lossBudget),
    expected: plain(fixture.expected),
    adapters: [plain(fixture.adapter)],
  }
}

// R7 source set: the frozen Oracle (layout-internal), the Phase 1 fixtures and the Phase 2A guard sources.
export function sourceFiles() {
  const files = {}
  const add = (label, url, pattern) => {
    for (const item of readdirSync(url, { withFileTypes: true })) {
      if (item.isFile() && pattern.test(item.name)) files[label + "/" + item.name] = new URL(item.name, url)
    }
  }
  add("layout-internal", new URL("../../../src/layout-internal/", import.meta.url), /\.js$/)
  add("layout-phase2a", new URL("../../../src/layout-phase2a/", import.meta.url), /\.js$/)
  add("fixtures/layout-2d", new URL("../layout-2d/", import.meta.url), /\.(mjs|js|json)$/)
  return files
}

const fixed = (valueLu) => ({ state: "explicit", value: { kind: "fixed", valueLu } })
const visible = () => ({ inline: { state: "explicit", value: "visible" }, block: { state: "explicit", value: "visible" } })

// root (Overlay) > ov (Overlay, anchored to root) > a, b (anchored to ov). ov is the F4 Overlay parent of the pair a, b
// and also carries its own anchor.insets, which position ov inside root, not the pair.
export function nestedOverlayView() {
  const leaf = (nodeId, inline) => ({
    nodeId, parentId: "ov", primitive: { state: "explicit", value: { kind: "Leaf" } }, children: [],
    size: { inline: fixed(20), block: fixed(20) },
    anchor: { targetId: "ov", edge: "inline-start", insets: { inline, block: 0 } },
  })
  return {
    environments: structuredClone(CASES.P4.input.view.environments),
    candidates: [{
      candidateId: "candidate-a",
      nodes: [
        { nodeId: "root", primitive: { state: "explicit", value: { kind: "Overlay", layerOrder: ["ov"] } }, children: ["ov"],
          size: { inline: fixed(200), block: fixed(100) }, overflow: visible() },
        { nodeId: "ov", parentId: "root", primitive: { state: "explicit", value: { kind: "Overlay", layerOrder: ["a", "b"] } },
          children: ["a", "b"], size: { inline: fixed(100), block: fixed(40) }, overflow: visible(),
          anchor: { targetId: "root", edge: "inline-start", insets: { inline: 5, block: 0 } } },
        leaf("a", 0),
        leaf("b", 10),
      ],
      constraints: [],
    }],
  }
}
