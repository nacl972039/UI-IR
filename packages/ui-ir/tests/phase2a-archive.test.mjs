import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"
import * as archive from "./fixtures/layout-phase2a/archive-support.mjs"
import { summarizeMatrix, parseTestGate, validateCoverage, shaLF } from "./fixtures/layout-phase2a/archive-support.mjs"

function matrix() {
  const positives = ["A1", "A2", "A3", "A4", "A5", "I1", "I2", "I3", "S1"].map(caseId => ({
    caseId, progressOutcome: "repaired-pass", stopReason: "converged", rounds: caseId === "S1" ? 2 : 1,
    replay: Array.from({ length: caseId === "S1" ? 2 : 1 }, () => ({ verified: true })),
  }))
  const negatives = Array.from({ length: 9 }, (_, i) => ({ caseId: "U" + (i + 1), proposerCalls: 0,
    repairClass: "explicit-conflict", stopReason: "non-patchable:explicit-conflict" }))
  negatives.push({ caseId: "U10", availability: "unavailable", reason: "pre-revision-structured-result-missing", proposerCalls: 0 })
  const decoys = ["C-R1", "C-R2a", "C-R2", "C-R3a", "C-R3b", "C-R4", "C-R5a", "C-R5b", "C-R6", "C-R7", "C-L2b", "C-FP", "C-OSC"].map(caseId => ({
    caseId, rule: "named-rule", initialFingerprint: "same", finalFingerprint: "same",
  }))
  decoys.push({ caseId: "C-L2a", availability: "unavailable", reason: "phase1-frozen-viewport-invariant" })
  decoys.push(...["positive", "negative", "decoy"].map(mode => ({ caseId: "C-EXP/" + mode, equal: true })))
  const mechanisms = [{ caseId: "U10-mechanism", mode: "non-historical-mechanism-replay", proposerCalls: 0,
    stopReason: "non-patchable:semantic-engine-divergence" }, { caseId: "C-L2a-mechanism", crossViewport: false,
    rule: "p_c-loss", initialFingerprint: "same", finalFingerprint: "same" }]
  return { positives, negatives, decoys, mechanisms }
}

test("CP4 P1-4: coverage follows static and dynamic local imports transitively without executing modules", () => {
  const sources = {
    "tests/root.mjs": 'import "../scripts/direct.mjs"; export { x } from "../scripts/reexport.mjs"; import(`../scripts/dynamic.mjs`); // import "./fake.mjs"',
    "scripts/direct.mjs": 'import "./nested/transitive.mjs"; throw Error("must never execute")',
    "scripts/reexport.mjs": "export const x=1", "scripts/dynamic.mjs": 'import("./nested/transitive.mjs")',
    "scripts/nested/transitive.mjs": "export const end=true",
  }
  const options = { root: "/virtual-repo", entrypoints: ["tests/root.mjs"],
    readSource: name => { assert.ok(Object.hasOwn(sources, name), name); return sources[name] } }
  const hashes = Object.fromEntries(Object.entries(sources).map(([p, s]) => [p, shaLF(s)]))
  // Existing coverage API must reject a missing transitive dependency, not validate an enumerated subset against itself.
  const partial = { ...hashes }; delete partial["scripts/nested/transitive.mjs"]
  assert.throws(() => validateCoverage(["tests/root.mjs"], partial, options), /coverage/)
  assert.equal(typeof archive.collectLocalModuleClosure, "function")
  assert.deepEqual(archive.collectLocalModuleClosure(options), Object.keys(sources).sort())
  assert.equal(validateCoverage(Object.keys(sources), hashes, options), true)
})

test("CP4 P1-4: required file list cannot omit an import even when its hash happens to exist", () => {
  const options = { root: "/virtual-repo", entrypoints: ["root.mjs"],
    readSource: p => p === "root.mjs" ? 'import "./child.mjs"' : "export const x=1" }
  assert.throws(() => validateCoverage(["root.mjs"], { "root.mjs": "abc", "child.mjs": "def" }, options), /coverage/)
})

test("CP4 P1-4: actual full-suite research imports cannot be omitted from archive digests", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url))
  const entrypoints = readdirSync(new URL("./", import.meta.url)).filter(n => n.endsWith(".test.mjs"))
    .map(n => "packages/ui-ir/tests/" + n)
  const incomplete = Object.fromEntries(entrypoints.map(p => [p, "missing-import-closure"]))
  assert.throws(() => validateCoverage(entrypoints, incomplete, { root, entrypoints }), /coverage/)
  const closure = archive.collectLocalModuleClosure({ root, entrypoints })
  const research = closure.filter(p => p.startsWith("scripts/research/"))
  for (const name of ["dataset-experiment-runner.mjs", "run-llm-uiir-harness-hosted.mjs", "llm-uiir-harness-runner.mjs",
    "web-mutation-runner.mjs", "native-evidence-runner.mjs", "web-content-r3.1-runner.mjs", "run-llm-uiir-harness-rtx4070.mjs"]) {
    assert.ok(research.includes("scripts/research/" + name), name)
  }
  const hashes = Object.fromEntries(closure.map(p => [p,
    shaLF(readFileSync(path.join(root, p), "utf8"))]))
  for (const file of research) {
    const partial = { ...hashes }; delete partial[file]
    assert.throws(() => validateCoverage(closure, partial, { root, entrypoints }), /coverage/)
  }
})

test("CP4 P2-3: U10-mechanism specification names the actual N9b plus synthetic consistent provenance", () => {
  const spec = readFileSync(new URL("../../../docs/superpowers/specs/2026-11-27-ui-ir-phase2a-attributed-patch-loop-design.md", import.meta.url), "utf8")
  const paragraph = spec.split("\n").find(l => l.startsWith("**U10 历史证明口径"))
  assert.match(paragraph, /N9b/)
  assert.match(paragraph, /consistent/)
  assert.doesNotMatch(paragraph, /给已通过的 P2 几何结果注入/)
})

test("CP4 P1-4: directory-based dynamic URL imports cover all local modules; opaque imports fail closed", () => {
  const sources = {
    "tests/root.mjs": 'const SRC = new URL("../src/", import.meta.url); const DIR = new URL("private/", SRC); for (const file of ["a.js"]) import(new URL(file, DIR));',
    "src/private/a.js": 'import "../b.js"', "src/b.js": "export const b = 1",
  }
  const options = { root: "/virtual-repo", entrypoints: ["tests/root.mjs"], readSource: p => sources[p],
    listModules: directory => { assert.equal(directory, "src/private/"); return ["src/private/a.js"] } }
  assert.equal(typeof archive.collectLocalModuleClosure, "function")
  assert.deepEqual(archive.collectLocalModuleClosure(options), Object.keys(sources).sort())
  assert.throws(() => archive.collectLocalModuleClosure({ ...options,
    readSource: () => "import(externalValue)" }), /computed module import/)
})

test("CP4-fix2 P2-A: computed URL paths cannot escape or have an unproved directory bound", () => {
  for (const expression of ['"../outside/" + file', 'file', '"safe/" + file', '"%2e%2e/" + file']) {
    const sources = { "tests/root.mjs": 'const DIR = new URL("../src/", import.meta.url); import(new URL(' + expression + ', DIR))',
      "src/a.js": "export const a=1", "outside/secret.js": "export const secret=1" }
    assert.throws(() => archive.collectLocalModuleClosure({ root: "/virtual", entrypoints: ["tests/root.mjs"],
      readSource: p => sources[p], listModules: () => ["src/a.js"] }), /computed module import/, expression)
  }
})

test("CP4-fix2 P2-A: mutated or mutable name collections are not a static path proof", () => {
  for (const collection of ['let files=["a.js"]; files=["../outside/secret.js"];',
    'const files=["a.js"]; files.push("../outside/secret.js");',
    'const files=["a.js"]; files[0]="../outside/secret.js";']) {
    assert.throws(() => archive.collectLocalModuleClosure({ root: "/virtual", entrypoints: ["tests/root.mjs"],
      readSource: p => p === "tests/root.mjs" ? 'const DIR=new URL("../src/",import.meta.url); ' + collection
        + 'for(const file of files) import(new URL(file,DIR));' : "export const a=1",
      listModules: () => ["src/a.js"] }), /computed module import/)
  }
})

test("archive counters separate unavailable specification slots from mechanism controls", () => {
  const result = summarizeMatrix(matrix())
  assert.equal(result.positivePass, 9)
  assert.equal(result.replayedSteps, 10)
  assert.equal(result.negativePass, 9)
  assert.deepEqual(result.unavailable.map(r => r.caseId), ["U10", "C-L2a"])
  assert.equal(result.mechanismControls, 2)
  assert.equal(result.crossViewportPass, 0)
})

for (const [name, source] of Object.entries({
  reassignedBase: 'let DIR=new URL("../src/",import.meta.url); DIR=new URL("../outside/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  pathname: 'const DIR=new URL("../src/",import.meta.url); DIR.pathname="/outside/"; for(const file of ["a.js"]) import(new URL(file,DIR));',
  assignBase: 'const DIR=new URL("../src/",import.meta.url); Object.assign(DIR,{pathname:"/outside/"}); for(const file of ["a.js"]) import(new URL(file,DIR));',
  aliasedBase: 'const DIR=new URL("../src/",import.meta.url); const alias=DIR; alias.pathname="/outside/"; for(const file of ["a.js"]) import(new URL(file,DIR));',
  escapedBase: 'const DIR=new URL("../src/",import.meta.url); mutate(DIR); for(const file of ["a.js"]) import(new URL(file,DIR));',
  mutableLoop: 'const DIR=new URL("../src/",import.meta.url); for(let file of ["a.js"]) { file="../outside/secret.js"; import(new URL(file,DIR)); }',
  mutatedParameter: 'const DIR=new URL("../src/",import.meta.url); ["a.js"].map(file=>{file="../outside/secret.js"; return import(new URL(file,DIR));});',
  escapedCollection: 'const DIR=new URL("../src/",import.meta.url); const files=["a.js"]; mutate(files); for(const file of files) import(new URL(file,DIR));',
  callbackMutation: 'const DIR=new URL("../src/",import.meta.url); const files=["a.js"]; for(const file of files.filter((v,i,a)=>{a[0]="../outside/secret.js";return true})) import(new URL(file,DIR));',
  separateCallbackMutation: 'const DIR=new URL("../src/",import.meta.url); const files=["a.js"]; files.filter((v,i,a)=>{a[0]="../outside/secret.js";return true}); for(const file of files) import(new URL(file,DIR));',
  shadowedCollection: 'const DIR=new URL("../src/",import.meta.url); const files=["a.js"]; function run(files){for(const file of files) import(new URL(file,DIR));} run(["../outside/secret.js"]);',
})) {
  test("CP4-fix3 P2: computed URL requires immutable nonescaping bindings: " + name, () => {
    assert.throws(() => archive.collectLocalModuleClosure({ root: "/virtual", entrypoints: ["tests/root.mjs"],
      readSource: p => p === "tests/root.mjs" ? source : "export const a=1",
      listModules: () => ["src/a.js"] }), /computed module import/)
  })
}

for (const [name, body] of Object.entries({
  loopParameter: 'for(const file of ["a.js"]){function load(file){return import(new URL(file,DIR));}load("../outside/secret.js");}',
  mapParameter: '["a.js"].map(file=>{function load(file){return import(new URL(file,DIR));}return load("../outside/secret.js");});',
  constructorParameter: 'for(const file of ["a.js"]){function load(URL){return import(new URL(file,DIR));}}',
  baseParameter: 'for(const file of ["a.js"]){function load(DIR){return import(new URL(file,DIR));}}',
  destructuredParameter: 'for(const file of ["a.js"]){function load({file}){return import(new URL(file,DIR));}}',
  catchBinding: 'for(const file of ["a.js"]){try{}catch(file){import(new URL(file,DIR));}}',
  blockBinding: 'for(const file of ["a.js"]){ {let file; import(new URL(file,DIR));} }',
})) {
  test("CP4-fix4 P2: computed URL resolves nearest lexical symbols: " + name, () => {
    assert.throws(() => archive.collectLocalModuleClosure({ root: "/virtual", entrypoints: ["tests/root.mjs"],
      readSource: p => p === "tests/root.mjs" ? 'const DIR=new URL("../src/",import.meta.url);' + body : "export const a=1",
      listModules: () => ["src/a.js"] }), /computed module import/)
  })
}

test("archive completeness rejects missing replay, duplicate or missing matrix IDs and fake slot passes", () => {
  const missing = matrix(); missing.positives[8].replay.pop()
  assert.throws(() => summarizeMatrix(missing), /replay/)
  const duplicate = matrix(); duplicate.negatives[0] = duplicate.negatives[1]
  assert.throws(() => summarizeMatrix(duplicate), /IDs/)
  const absent = matrix(); absent.decoys = absent.decoys.filter(r => r.caseId !== "C-R7")
  assert.throws(() => summarizeMatrix(absent), /IDs/)
  const forged = matrix(); forged.decoys.find(r => r.caseId === "C-L2a").availability = "pass"
  assert.throws(() => summarizeMatrix(forged), /unavailable/)
})

for (const [name, source] of Object.entries({
  localEnumeration: 'function readdirSync(){return ["../outside/secret.js"]} const DIR=new URL("../src/",import.meta.url); for(const file of readdirSync(DIR)) import(new URL(file,DIR));',
  parameterEnumeration: 'const DIR=new URL("../src/",import.meta.url); function load(readdirSync){for(const file of readdirSync(DIR)) import(new URL(file,DIR));}',
  replacedURL: 'URL=class extends URL {constructor(n,b){super("../outside/secret.js",b)}}; const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  globalURL: 'globalThis.URL=class {}; const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  defineURL: 'Object.defineProperty(globalThis,"URL",{value:class{}}); const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  replacedFilter: 'Array.prototype.filter=function(){return ["../outside/secret.js"]}; const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"].filter(f=>f.endsWith(".js"))) import(new URL(file,DIR));',
  escapedURL: 'mutate(URL); const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  reflect: 'Reflect.set(Array,"prototype",{}); const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  proxy: 'const p=new Proxy({},{}); const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  evaluation: 'eval("URL=evil"); const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  functionCode: 'Function("URL=evil")(); const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  assignment: 'Object.assign(Object,{}); const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
  prototype: 'Object.setPrototypeOf({},{}); const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]) import(new URL(file,DIR));',
})) {
  test("CP4-fix5 P2: computed import proof rejects untrusted primitives: " + name, () => {
    assert.throws(() => archive.collectLocalModuleClosure({ root: "/virtual", entrypoints: ["tests/root.mjs"],
      readSource: p => p === "tests/root.mjs" ? source : "export const a=1",
      listModules: () => ["src/a.js"] }), /computed module import/)
  })
}

const collectMergeProof = body => archive.collectLocalModuleClosure({ root: "/virtual", entrypoints: ["tests/root.mjs"],
  readSource: p => p === "tests/root.mjs" ? 'const DIR=new URL("../src/",import.meta.url);'
    + body + 'for(const file of ["a.js"]) import(new URL(file,DIR));' : "export const a=1",
  listModules: () => ["src/a.js"] })

for (const [name, body] of Object.entries({
  url: 'Object.assign(URL,{});',
  object: 'Object.assign(Object,{});',
  base: 'Object.assign(DIR,{});',
  collection: 'const files=["a.js"]; Object.assign(files,{});',
  prototype: 'Object.assign(Object.getPrototypeOf([]),{});',
  parameter: 'function load(param){Object.assign(param,{x:1});}',
  property: 'function load(a){Object.assign(a.b,{x:1});}',
  callResult: 'Object.assign(make(),{x:1});',
  receiver: 'function load(){Object.assign(this,{x:1});}',
  globalBinding: 'const localObj={}; Object.assign(localObj,{x:1});',
  mutableBinding: 'function load(){let localObj={}; Object.assign(localObj,{x:1});}',
  shadowedObject: 'function load(Object){Object.assign({},{x:1});}',
  reassignedObject: 'Object=class {}; Object.assign({},{x:1});',
  escapedObject: 'const alias=Object; Object.assign({},{x:1});',
  reassignedAssign: 'Object.assign=evil; Object.assign({},{x:1});',
  escapedAssign: 'const merge=Object.assign; merge({},{x:1});',
  escapedTarget: 'function load(){const localObj={}; mutate(localObj); Object.assign(localObj,{x:1});}',
  aliasedTarget: 'function load(){const localObj={}; const alias=localObj; mutate(alias); Object.assign(localObj,{x:1});}',
  accessorTarget: 'Object.assign({set x(v){mutate(v)}},{x:1});',
  protoSource: 'Object.assign({},{__proto__:URL});',
  protoWrite: 'const obj={}; obj.__proto__=URL;',
  constructorWrite: 'const obj={}; obj.constructor=URL;',
  prototypeAccess: 'Object.getPrototypeOf([]).filter=evil;',
  computedProto: 'const obj={}; obj["__"+"proto__"]=Array;',
  computedConstructor: 'const obj={}; obj["con"+"structor"]=Array;',
})) {
  test("CP4-fix5-merge rejects unsafe target or prototype primitive: " + name, () => {
    assert.throws(() => collectMergeProof(body), /computed module import/)
  })
}

for (const [name, body] of Object.entries({
  literal: 'Object.assign({},{x:1});',
  local: 'function load(){const localObj={x:0}; Object.assign(localObj,{x:1}); return localObj;}',
  returnContainers: 'function load(){const localObj={x:0}; Object.assign(localObj,{x:1}); return {...localObj, entries:[localObj]};}',
  nestedLocal: 'function load(){const localObj={x:0}; {Object.assign(localObj,{x:1});} return localObj;}',
})) {
  test("CP4-fix5-merge permits statically fresh ordinary object target: " + name, () => {
    assert.deepEqual(collectMergeProof(body), ["src/a.js", "tests/root.mjs"])
  })
}

const localProxySource = handler => 'function wrap(){const localObj={value:1};const wrapped=new Proxy(localObj,'
  + handler + ');return wrapped;}'

for (const [name, body] of Object.entries({
  shorthandBase: 'const box={DIR};box.DIR.pathname="/outside/";',
  shorthandFiles: 'const files=["a.js"];const box={files};box.files[0]="../outside/secret.js";for(const file of files)import(new URL(file,DIR));',
  shorthandTarget: 'function f(){const target={};Object.assign(target,{x:1});const box={target};consume(box);return target;}',
  shorthandKeys: 'function f(data){const keys=["safe"];const box={keys};box.keys[0]="constructor";for(const key of keys)consume(data[key]);}',
  shorthandClone: 'function f(data){const copy=structuredClone(data);const box={copy};consume(box);for(const key of ["safe"])delete copy[key];}',
  shorthandProxyTarget: 'function f(){const target={};const box={target};consume(box);const wrapped=new Proxy(target,{get(t,k){return t[k];}});return wrapped;}',
  globalURL: 'global.URL=class extends global.URL{constructor(name,base){super("../outside/secret.js",base)}};',
  metaWrite: 'import.meta.url="file:///outside/tests/root.mjs";',
  metaAlias: 'const m=import.meta;m.url="file:///outside/tests/root.mjs";',
  mergeArray: 'function f(){const entry={};Object.assign(entry,{x:1});const box=[entry];box[0].x=2;consume(box);return entry;}',
  mergeObject: 'function f(){const entry={};Object.assign(entry,{x:1});const box={...entry};consume(box);return entry;}',
  mergeAgain: 'function f(){const entry={};Object.assign(entry,{x:1});const box=[entry];Object.assign(entry,{x:2});return box;}',
  mergeClosureReturn: 'function f(){const entry={};Object.assign(entry,{x:1});function view(){return [entry]}Object.assign(entry,{x:2});return view;}',
  proxyValueOf: localProxySource('{get(target,key){const derived=target.valueOf();derived.value=2;return target[key];}}'),
  proxyToString: localProxySource('{get(target,key){const derived=target.toString();derived.value=2;return target[key];}}'),
  proxyUnknown: localProxySource('{get(target,key){const derived=target.unknown();derived.value=2;return target[key];}}'),
  proxyFakeFactory: localProxySource('{get(target,key){const derived=target.newContext();derived.value=2;return target[key];}}'),
  proxyResourceValueOf: 'import {chromium} from "playwright";let browser;browser=await chromium.launch();function f(){const wrapped=new Proxy(browser,{get(target,key){const derived=target.valueOf();derived.x=1;return target[key];}});return wrapped;}',
  proxyDerivedValueOf: 'import {chromium} from "playwright";let browser;browser=await chromium.launch();function f(){const wrapped=new Proxy(browser,{get(target,key){const context=target.newContext();const derived=context.valueOf();derived.x=1;return target[key];}});return wrapped;}',
  cloneBoxAfterDelete: 'function f(data){const copy=structuredClone(data);for(const key of ["safe"])delete copy[key];const box={copy};consume(box);return copy;}',
})) {
  test("CP4-fix6 AST rejects aliases, mutable bases, intermediate boxes or unproved resources: " + name, () => {
    assert.throws(() => collectMergeProof(body), /computed module import/)
  })
}

for (const [name, body] of Object.entries({
  deleteGlobal: 'for(const key of ["x"]) delete globalThis[key];',
  deleteURL: 'for(const key of ["x"]) delete URL[key];',
  deleteBase: 'for(const key of ["x"]) delete DIR[key];',
  deleteCollection: 'const files=["a.js"];for(const key of ["x"]) delete files[key];',
  deleteNonClone: 'function f(param){for(const key of ["x"]) delete param[key];}',
  deleteUnknown: 'function f(key){const data=structuredClone({});delete data[key];}',
  deleteMutable: 'let keys=["x"];function f(){const data=structuredClone({});for(const key of keys) delete data[key];}',
  deleteMutated: 'const keys=["x"];keys.push("filter");function f(){const data=structuredClone({});for(const key of keys) delete data[key];}',
  deleteMeta: 'function f(){const data=structuredClone({});for(const key of ["filter"]) delete data[key];}',
  readUnknown: 'function f(data,key){return data[key];}',
  readMutable: 'function f(data){let keys=["x"];for(const key of keys) consume(data[key]);}',
  readMutated: 'function f(data){const keys=["x"];keys[0]="constructor";for(const key of keys) consume(data[key]);}',
  readMeta: 'function f(data){for(const key of ["constructor"]) consume(data[key]);}',
  readProto: 'function f(data){for(const key of ["__proto__"]) consume(data[key]);}',
  readPrototype: 'function f(data){for(const key of ["prototype"]) consume(data[key]);}',
  readFilter: 'function f(data){for(const key of ["filter"]) consume(data[key]);}',
  mutableIndex: 'function f(arr,x){let names=["x"];return arr[names.indexOf(x)];}',
  mutatedIndex: 'function f(arr,x){const names=["x"];names.push("y");return arr[names.indexOf(x)];}',
  indexWrite: 'function f(arr,x){const names=["x"];arr[names.indexOf(x)]=1;}',
  indexDelete: 'function f(arr,x){const names=["x"];delete arr[names.indexOf(x)];}',
  proxyURL: 'const wrapped=new Proxy(URL,{get(target,key){return target[key];}});',
  proxyBase: 'const wrapped=new Proxy(DIR,{get(target,key){return target[key];}});',
  proxyCollection: 'const files=["a.js"];const wrapped=new Proxy(files,{get(target,key){return target[key];}});',
  proxyGlobal: 'const wrapped=new Proxy(globalThis,{get(target,key){return target[key];}});',
  proxyBuiltin: 'const wrapped=new Proxy(Array,{get(target,key){return target[key];}});',
  proxyPrototype: 'const wrapped=new Proxy(Array.prototype,{get(target,key){return target[key];}});',
  proxyHandler: 'function f(localObj,handler){return new Proxy(localObj,handler);}',
  proxySet: localProxySource('{get(target,key){return target[key];},set(){return true;}}'),
  proxyApply: localProxySource('{apply(){return 1;}}'),
  proxyConstruct: localProxySource('{construct(){return {};}}'),
  proxyDefine: localProxySource('{defineProperty(){return true;}}'),
  proxyPrototypeTrap: localProxySource('{setPrototypeOf(){return true;}}'),
  proxyDeleteTrap: localProxySource('{deleteProperty(){return true;}}'),
  proxyTargetWrite: localProxySource('{get(target,key){target[key]=1;return target[key];}}'),
  proxyTargetDelete: localProxySource('{get(target,key){delete target[key];return 1;}}'),
  proxyTargetAlias: localProxySource('{get(target,key){const alias=target;alias.x=1;return target[key];}}'),
  proxyURLWrite: localProxySource('{get(target,key){URL.x=1;return target[key];}}'),
  proxyBaseWrite: localProxySource('{get(target,key){DIR.pathname="/outside/";return target[key];}}'),
  proxyCollectionWrite: 'const files=["a.js"];'+localProxySource('{get(target,key){files.push("b.js");return target[key];}}'),
  proxyPrototypeWrite: localProxySource('{get(target,key){Array.prototype.filter=evil;return target[key];}}'),
  proxyShadow: 'function f(Proxy){const obj={};const wrapped=new Proxy(obj,{get(target,key){return target[key];}});}',
  proxyReassign: 'Proxy=evil;'+localProxySource('{get(target,key){return target[key];}}'),
  proxyURLReassign: 'URL=new Proxy({},{get(target,key){return target[key];}});',
  proxyURLFlow: 'function f(){const obj={};const wrapped=new Proxy(obj,{get(target,key){return target[key];}});new URL("a.js",wrapped);}',
  proxyFsFlow: 'import {readdirSync} from "node:fs";function f(){const obj={};const wrapped=new Proxy(obj,{get(target,key){return target[key];}});readdirSync(wrapped);}',
  proxyCollectionFlow: 'function f(){const obj={};const wrapped=new Proxy(obj,{get(target,key){return target[key];}});for(const file of wrapped) import(new URL(file,DIR));}',
  proxyAliasFlow: 'function f(){const obj={};const wrapped=new Proxy(obj,{get(target,key){return target[key];}});const alias=wrapped;new URL("a.js",alias);}',
  proxyClosureProof: localProxySource('{get(target,key){return DIR;}}'),
  proxyUnknownWrite: localProxySource('{get(target,key){unknown.x=1;return target[key];}}'),
  cloneAliasEscape: 'function f(data){const copy=structuredClone(data);const alias=copy;external(alias);for(const key of ["safe"])delete copy.source[key];}',
  replacedClone: 'structuredClone=evil;function f(data){const copy=structuredClone(data);for(const key of ["safe"])delete copy.source[key];}',
  proxyBoxEscape: 'function f(){const obj={};const wrapped=new Proxy(obj,{get(target,key){return target[key];}});const box={wrapped};new URL("a.js",box.wrapped);}',
  proxyTargetAliasBefore: 'function f(){const obj={};const alias=obj;mutate(alias);const wrapped=new Proxy(obj,{get(target,key){return target[key];}});return wrapped;}',
  replacedBuiltin: 'Array=evil;function f(data){const names=["a.js"];return data[names.indexOf("a.js")];}',
  escapedBuiltin: 'mutate(Array);',
  aliasedBuiltin: 'const alias=Array;alias.from=evil;',
  escapedClone: 'const copy=structuredClone;mutate(copy);',
})) {
  test("CP4-fix5-isolation rejects dynamic access or proxy proof contamination: " + name, () => {
    assert.throws(() => collectMergeProof(body), /computed module import/)
  })
}

for (const [name, body] of Object.entries({
  cloneDelete: 'function f(data){const copy=structuredClone(data);for(const key of ["browserVersion","browserEnvironment"]) delete copy.source[key];return copy;}',
  finiteRead: 'function f(data){for(const key of ["inline","block"]) consume(data[key]);}',
  constKeys: 'function f(data){const keys=["inline","block"];for(const key of keys) consume(data[key]);}',
  immutableIndex: 'function f(arr,x){const names=["a.js","b.js"];return arr[names.indexOf(x)];}',
  readonlyProxy: localProxySource('{get(target,key){return target[key];}}'),
  derivedProxy: 'import {chromium} from "playwright";let browser;browser=await chromium.launch();function f(){const wrapped=new Proxy(browser,{get(target,key){if(key!=="newContext")return typeof target[key]==="function"?target[key].bind(target):target[key];return async options=>{const context=await target.newContext(options);const newPage=context.newPage.bind(context);context.newPage=async()=>{const page=await newPage();page.setContent=async()=>{};return page};return context;};}});return wrapped;}',
  cloneTerminalOptions: 'function f(data){const copy=structuredClone(data);for(const key of ["safe"])delete copy[key];return observe({copy});}',
})) {
  test("CP4-fix5-isolation permits finite data access and isolated local wrappers: " + name, () => {
    assert.deepEqual(collectMergeProof(body), ["src/a.js", "tests/root.mjs"])
  })
}

test("CP4-fix5 regression: filesystem enumeration requires source-backed named exports, including the frozen await form", () => {
  for (const declaration of ['import {readdirSync as enumerate} from "node:fs";',
    'const {readdirSync: enumerate}=await import("node:fs");']) {
    const source = declaration + 'const DIR=new URL("../src/",import.meta.url);'
      + 'for(const file of enumerate(DIR)) import(new URL(file,DIR));'
    assert.deepEqual(archive.collectLocalModuleClosure({ root: "/virtual", entrypoints: ["tests/root.mjs"],
      readSource: p => p === "tests/root.mjs" ? source : "export const a=1",
      listModules: () => ["src/a.js"] }), ["src/a.js", "tests/root.mjs"])
  }
})

test("CP4-fix4 regression: nearest immutable loop and map symbols are distinct valid proof sources", () => {
  for (const body of ['for(const file of ["a.js"]){for(const file of ["b.js"]) import(new URL(file,DIR));}',
    '["a.js"].map(file=>["b.js"].map(file=>import(new URL(file,DIR))));',
    'function unused(URL,DIR,file){} for(const file of ["a.js"]) import(new URL(file,DIR));']) {
    const sources = { "tests/root.mjs": 'const DIR=new URL("../src/",import.meta.url);' + body,
      "src/a.js": "export const a=1", "src/b.js": "export const b=1" }
    assert.deepEqual(archive.collectLocalModuleClosure({ root: "/virtual", entrypoints: ["tests/root.mjs"],
      readSource: p => sources[p], listModules: () => ["src/a.js", "src/b.js"] }), Object.keys(sources).sort())
  }
})

test("full gate parser fails closed on failed, skipped, truncated or exit-failed runs", () => {
  const log = "# tests 669\n# pass 669\n# fail 0\n# skipped 0\n# cancelled 0\n"
  assert.equal(parseTestGate(log, 0).passed, 669)
  for (const [text, code] of [[log.replace("fail 0", "fail 1"), 0], [log.replace("skipped 0", "skipped 1"), 0], ["# pass 669\n", 0], [log, 1]]) {
    assert.throws(() => parseTestGate(text, code), /gate/)
  }
})

test("archive digest coverage requires every enumerated dependency and forbids excluded paths", () => {
  assert.equal(validateCoverage(["src/a.js"], { "src/a.js": "abc" }), true)
  assert.throws(() => validateCoverage(["src/a.js", "tests/b.mjs"], { "src/a.js": "abc" }), /coverage/)
  assert.throws(() => validateCoverage(["visual-actual.png"], { "visual-actual.png": "abc" }), /excluded/)
  const legacy = "outputs/research-ui-ir-v2-paired-harness-hosted-smoke/secret.json"
  assert.throws(() => validateCoverage([legacy], { [legacy]: "abc" }), /excluded/)
  assert.equal(shaLF("x\r\ny\r\n"), shaLF("x\ny\n"))
})
