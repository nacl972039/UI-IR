import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdtemp, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { phase2aBuildProposalContext, phase2aInvokeProposer } from "../src/layout-phase2a/proposer-contract.js"
import { phase2aCanonicalDigest as digest } from "../src/layout-phase2a/attribution.js"
import { matrixState, phase2aMatrixCases } from "./fixtures/layout-phase2a/matrix-cases.mjs"

// A missing implementation produces an explicit assertion RED, not an import-time crash.
const api = await import("../../../scripts/research/phase2a-model/index.mjs").catch(error => {
  if (error.code !== "ERR_MODULE_NOT_FOUND") throw error
  return {}
})
const required = name => { assert.equal(typeof api[name], "function", name + " must be implemented"); return api[name] }
const identity = { id: "openai-layout", version: "1", kind: "model" }
const sample = id => phase2aMatrixCases.find(entry => entry.caseId === id)
const key = "stage0-mock-secret-not-a-real-credential"

function context() {
  const state = matrixState(sample("I1"))
  return phase2aBuildProposalContext({ round: 1, state,
    records: [{ recordId: "attr-0123456789abcdef", stage: "preflight", repairClass: "inferred-conflict",
      aggregate: "unsatisfiable", patchable: true, oracleRun: { resultDigest: digest("result") },
      evidence: { code: "private-attribution-detail" }, locus: [{ nodeId: "root", field: "gap" }] }],
    scope: { artifact: [], irInferred: ["candidate-a/root/gap"], nodes: ["root"], recordIds: ["attr-0123456789abcdef"] },
    history: {}, budgetRemaining: { proposalsPerRound: 3, wallclockMs: 5000 } })
}

async function configFile(t, value) {
  const directory = await mkdtemp(path.join(tmpdir(), "uiir-stage0-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = path.join(directory, "mock-config.json")
  await writeFile(file, typeof value === "string" ? value : JSON.stringify(value), "utf8")
  return file
}

async function mockServer(t, respond) {
  const requests = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString("utf8")
    const item = { method: req.method, url: req.url, authorization: req.headers.authorization,
      body: body ? JSON.parse(body) : null }
    requests.push(item)
    res.setHeader("content-type", "application/json")
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "group/smart-split" }] }))
    try { await respond(item, res, requests) } catch { res.statusCode = 500; res.end("mock failed") }
  })
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  return { baseURL: "http://127.0.0.1:" + server.address().port, requests }
}

function decision(body, { outside = false } = {}) {
  const prompt = JSON.parse(body.messages[1].content)
  const slot = prompt.slots.find(s => s.layer === "artifact") ?? prompt.slots.find(s => s.path?.endsWith("/gap")) ?? prompt.slots[0]
  let after
  if (slot.layer === "artifact") {
    const text = slot.current
    after = text.includes("gap:8px") ? text.replace("gap:8px", "gap:0px")
      : text.includes("flex:2") ? text.replace("flex:2", "flex:1")
      : text.includes("repeat(3,") ? text.replace("repeat(3,", "repeat(2,")
      : text.includes("left:40px") ? text.replace("left:40px", "left:10px")
      : (text.endsWith(";") ? text : text + ";") + "overflow-x:clip"
  } else {
    // Mock decisions are controlled policies, not claims about any actual model.
    const gap = slot.path.endsWith("/gap")
    const isS1 = prompt.context.stateSlice.explicit["candidate-a/root/constraints"] !== undefined
    after = gap ? (slot.current === 30 && isS1 ? 10 : slot.current === 10 ? 20 : 0) : 0
  }
  return [{ patchId: "mock-" + prompt.context.round, proposer: prompt.proposer, basedOn: prompt.basedOn,
    layer: slot.layer, ops: [{ op: slot.layer === "artifact" ? "replace-range" : "set",
      ...(slot.layer === "artifact" ? { traceRange: slot.traceRange } : { path: outside ? "candidate-a/root/size.inline" : slot.path }),
      beforeDigest: slot.beforeDigest, after }] }]
}

function complete(res, proposals, model = "mock/model-a", usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }) {
  res.end(JSON.stringify({ model, ...(usage === null ? {} : { usage }),
    choices: [{ message: { content: typeof proposals === "string" ? proposals : JSON.stringify(proposals) } }] }))
}

async function loaded(t, overrides = {}) {
  const file = await configFile(t, { baseURL: "http://127.0.0.1:1", model: "group/smart-split", apiKey: key, ...overrides })
  const result = await required("loadModelConfig")({ configPath: file, env: {} })
  assert.equal(result.status, "pass")
  return result
}

test("Stage0: JSON credentials, model override and named environment fallback preserve precedence", async t => {
  const load = required("loadModelConfig")
  const file = await configFile(t, { baseURL: "http://127.0.0.1:1234", model: "json/model", apiKey: key,
    baseURLEnv: "MOCK_URL", modelEnv: "MOCK_MODEL", apiKeyEnv: "MOCK_KEY" })
  const result = await load({ configPath: file, model: "cli/model", env: { MOCK_MODEL: "env/model", MOCK_KEY: "env-secret" } })
  assert.equal(result.status, "pass")
  assert.equal(result.publicConfig.requestedModel, "cli/model")
  assert.equal(JSON.stringify(result).includes(key), false)
  assert.equal(JSON.stringify(result).includes("env-secret"), false)
  const envFile = await configFile(t, { baseURLEnv: "MOCK_URL", modelEnv: "MOCK_MODEL", apiKeyEnv: "MOCK_KEY" })
  const fallback = await load({ configPath: envFile,
    env: { MOCK_URL: "http://127.0.0.1:4321", MOCK_MODEL: "env/model", MOCK_KEY: key } })
  assert.equal(fallback.status, "pass")
  assert.equal(fallback.publicConfig.requestedModel, "env/model")
})

for (const [index, value] of [null, [], 7, "{", {}, { baseURL: "file:///secret", model: "m", apiKey: key }].entries()) {
  test("Stage0: invalid config fails closed: case " + (index + 1), async t => {
    const file = await configFile(t, value)
    const result = await required("loadModelConfig")({ configPath: file, env: {} })
    assert.equal(result.status, "unavailable")
    assert.equal(JSON.stringify(result).includes(key), false)
  })
}

test("Stage0: missing config fails closed without leaking its filesystem path", async () => {
  const result = await required("loadModelConfig")({ configPath: path.join(tmpdir(), "absent-uiir-stage0-config.json"), env: {} })
  assert.equal(result.status, "unavailable")
  assert.equal(result.publicConfig.configExists, false)
  assert.equal(JSON.stringify(result).includes(tmpdir()), false)
})

test("Stage0: CLI flags parse without reading configuration or starting HTTP", () => {
  const args = required("parseModelArgs")(["formal", "--config", "mock.json", "--model", "fixed/model", "--wallclock-ms", "9000"])
  assert.equal(args.stage, "formal")
  assert.equal(args.model, "fixed/model")
  assert.equal(args.wallclockMs, 9000)
  assert.throws(() => api.parseModelArgs(["formal", "--unknown", "x"]))
})

test("Stage0: prompt slots use only safe context and no-attribution removes recursive diagnostic clues", () => {
  const build = required("buildModelPrompt")
  const ctx = context()
  const full = build(ctx, { mode: "full", proposer: identity })
  const blind = build(ctx, { mode: "no-attribution", proposer: identity })
  assert.match(JSON.stringify(full), /inferred-conflict/)
  for (const key of ["repairClass", "stage", "aggregate", "locus", "evidence", "epistemic", "terminal"])
    assert.equal(JSON.stringify(blind).includes('"' + key + '"'), false, key)
  assert.equal(JSON.stringify(blind).includes("private-attribution-detail"), false)
  for (const key of ["expected", "restoredOriginal", "A*"]) assert.equal(JSON.stringify(full).includes(key), false)
  assert.deepEqual(blind.basedOn, { resultDigest: digest("result"), recordIds: ["attr-0123456789abcdef"] })
  assert.deepEqual(full.slots, blind.slots)
  assert.deepEqual(blind.slots[0], { slotId: "slot-1", layer: "ir-inferred", path: "candidate-a/root/gap",
    current: 30, traceRange: null, beforeDigest: digest(30) })
  assert.ok(Object.isFrozen(blind))
})

test("Stage0: readable record identifiers never enter the blind prompt", () => {
  const ctx = JSON.parse(JSON.stringify(context()))
  ctx.records[0].recordId = "attr-preflight-inferred-conflict-root-gap"
  ctx.scope.recordIds = [ctx.records[0].recordId]
  const prompt = required("buildModelPrompt")(ctx, { mode: "no-attribution", proposer: identity })
  assert.equal(JSON.stringify(prompt).includes("attr-preflight"), false)
  assert.deepEqual(prompt.basedOn.recordIds, ["record-1"])
})

test("Stage0: read-only Harness proxy, authorization and routed telemetry work end to end", async t => {
  const server = await mockServer(t, (request, res) => complete(res, decision(request.body)))
  const config = await loaded(t, { baseURL: server.baseURL })
  const proposer = required("createModelProposer")({ config, mode: "no-attribution", transport: "mock" })
  const result = await phase2aInvokeProposer(proposer, context())
  assert.equal(result.status, "proposed")
  assert.equal(result.proposals[0].status, "well-formed")
  assert.equal(server.requests[0].authorization, "Bearer " + key)
  assert.equal(proposer.kind, "model")
  assert.equal(proposer.telemetry[0].responseModel, "mock/model-a")
  assert.equal(proposer.telemetry[0].parseStatus, "parsed")
  assert.match(proposer.telemetry[0].promptDigest, /^sha256:/)
  assert.ok(proposer.telemetry[0].elapsedMs >= 0)
  assert.equal(JSON.stringify(proposer.telemetry).includes(key), false)
})

for (const failure of ["http", "timeout", "json", "object", "missing-content"]) {
  test("Stage0: " + failure + " is an audited malformed rejection, never an uncaught error", async t => {
    const server = await mockServer(t, (_request, res) => {
      if (failure === "http") { res.statusCode = 503; return res.end(key) }
      if (failure === "timeout") return new Promise(resolve => setTimeout(() => { res.end("{}"); resolve() }, 80))
      if (failure === "missing-content") return res.end(JSON.stringify({ model: key }))
      complete(res, failure === "json" ? "{" : "{}")
    })
    const config = await loaded(t, { baseURL: server.baseURL })
    const proposer = required("createModelProposer")({ config, mode: "full", transport: "mock", requestTimeoutMs: failure === "timeout" ? 10 : 2000 })
    const outcome = await phase2aInvokeProposer(proposer, context())
    assert.equal(outcome.status, "malformed")
    assert.equal(outcome.rejections, 1)
    assert.equal(JSON.stringify(proposer.telemetry).includes(key), false)
    assert.notEqual(proposer.telemetry[0].parseStatus, "parsed")
  })
}

test("Stage0: key echo, URL credentials/query and raw HTTP responses are redacted everywhere", async t => {
  const server = await mockServer(t, (_request, res) => complete(res, [{ rationale: key }], key, null))
  const config = await loaded(t, { baseURL: server.baseURL + "/v1?token=" + key })
  assert.equal(JSON.stringify(config).includes(key), false)
  const proposer = required("createModelProposer")({ config, mode: "full", transport: "mock" })
  await proposer.propose(context())
  assert.equal(JSON.stringify(proposer.telemetry).includes(key), false)
  assert.equal(proposer.telemetry[0].usage, null)
  assert.match(proposer.telemetry[0].rawResponse, /REDACTED/)
})

test("Stage0: mock transport refuses non-loopback routes before fetching", async t => {
  const config = await loaded(t, { baseURL: "https://example.invalid" })
  const proposer = required("createModelProposer")({ config, mode: "full", transport: "mock" })
  assert.equal(await proposer.propose(context()), null)
  assert.equal(proposer.telemetry[0].parseStatus, "transport-denied")
})

test("Stage0: routed model shares and missing token usage are derived, never fabricated", () => {
  const result = required("summarizeModelRuns")([
    { mode: "full", caseId: "I1", out: { progressOutcome: "repaired-pass", stopReason: "converged", rounds: 1, oracleRuns: 2,
      history: { accepted: [], rejected: [{ rule: "R6", code: "outside-scope" }] } },
      telemetry: [{ responseModel: "mock/a", usage: { total_tokens: 15 } }, { responseModel: "mock/b", usage: null }], replay: [] },
  ])
  assert.equal(result.full.llmRequests, 2)
  assert.equal(result.full.responseModels["mock/a"].share, 0.5)
  assert.equal(result.full.responseModels["mock/b"].share, 0.5)
  assert.equal(result.full.tokens.total, 15)
  assert.equal(result.full.tokens.missingUsageRequests, 1)
  assert.equal(result.full.convergenceRate, 1)
  assert.equal(result.full.averageRounds, 1)
})

test("Stage0: real Chromium + mock model repairs A1/I1/S1, independently replays, and blocks U1 without HTTP", { timeout: 120000 }, async t => {
  const run = required("runModelCase")
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  let s1 = false
  const server = await mockServer(t, (request, res) => {
    const proposals = decision(request.body)
    if (s1) proposals[0].ops[0].after = JSON.parse(request.body.messages[1].content).context.round === 1 ? 10 : 20
    complete(res, proposals)
  })
  const config = await loaded(t, { baseURL: server.baseURL })
  for (const id of ["A1", "I1", "S1"]) {
    s1 = id === "S1"
    const result = await run({ caseId: id, browser, config, mode: "full", transport: "mock", wallclockMs: 30000 })
    assert.equal(result.out.progressOutcome, "repaired-pass", id)
    assert.equal(result.out.stopReason, "converged", id)
    assert.equal(result.out.rounds, id === "S1" ? 2 : 1)
    assert.equal(result.out.budgets.wallclockMs, 30000)
    assert.equal(result.replay.length, result.out.history.accepted.length)
    assert.ok(result.replay.every(row => row.verified))
  }
  const before = server.requests.length
  const negative = await run({ caseId: "U1", browser, config, mode: "full", transport: "mock" })
  assert.equal(negative.out.stopReason, "non-patchable:explicit-conflict")
  assert.equal(negative.telemetry.length, 0)
  assert.equal(server.requests.length, before)
})

test("Stage0: out-of-scope edits survive the client unchanged and L0 rejects without a candidate Oracle", { timeout: 60000 }, async t => {
  const run = required("runModelCase")
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const server = await mockServer(t, (request, res) => complete(res, decision(request.body, { outside: true })))
  const config = await loaded(t, { baseURL: server.baseURL })
  const result = await run({ caseId: "I1", browser, config, mode: "full", transport: "mock" })
  assert.equal(result.proposals[0].ops[0].path, "candidate-a/root/size.inline")
  assert.equal(result.out.history.accepted.length, 0)
  assert.equal(result.out.finalFingerprint, result.out.initialFingerprint)
  assert.equal(result.out.oracleRuns, 1)
  assert.ok(result.out.audit.some(r => r.kind === "reject" && ["R1", "R6"].includes(r.rule)))
})

test("Stage0: mock preflight/smoke/formal execute fixed arms and derive independent-replay summaries", { timeout: 240000 }, async t => {
  const batch = required("runModelExperiment")
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  let selected = ""
  const server = await mockServer(t, (request, res) => {
    const proposals = decision(request.body)
    if (selected === "S1") proposals[0].ops[0].after = JSON.parse(request.body.messages[1].content).context.round === 1 ? 10 : 20
    complete(res, proposals, request.body.model === "group/smart-split" ? "mock/routed" : request.body.model)
  })
  const config = await loaded(t, { baseURL: server.baseURL })
  const preflight = await batch({ stage: "preflight", config, transport: "mock", browser })
  assert.equal(preflight.status, "pass")
  assert.equal(server.requests.filter(r => r.url === "/v1/chat/completions").length, 0)
  const smoke = await batch({ stage: "smoke", config, transport: "mock", browser })
  assert.deepEqual(smoke.runs.map(r => r.caseId), ["A1", "I1"])
  assert.ok(smoke.runs.every(r => r.out.stopReason === "converged"))
  const formal = await batch({ stage: "formal", config, transport: "mock", browser, wallclockMs: 30000,
    onCase: id => { selected = id } })
  assert.equal(formal.runs.length, 27)
  assert.equal(formal.runs.filter(r => r.mode === "no-attribution").length, 9)
  assert.ok(formal.runs.filter(r => /^U/.test(r.caseId)).every(r => r.telemetry.length === 0))
  assert.ok(formal.runs.filter(r => !/^U/.test(r.caseId)).every(r => r.out.stopReason === "converged"))
  assert.equal(formal.runs.reduce((sum, r) => sum + r.replay.length, 0), 20)
  assert.equal(formal.manifest.wallclockMs, 30000)
  assert.equal(formal.manifest.transport, "mock")
  assert.equal(JSON.stringify(formal).includes(key), false)
  assert.equal(formal.summary.full.positiveCases, 9)
  assert.equal(formal.summary["no-attribution"].positiveCases, 9)
})

test("Stage0: blind evidence aliases are restored without correcting illegal operation fields", async t => {
  const server = await mockServer(t, (request, res) => complete(res, decision(request.body, { outside: true })))
  const config = await loaded(t, { baseURL: server.baseURL })
  const ctx = JSON.parse(JSON.stringify(context()))
  ctx.records[0].recordId = "attr-readable-stage-and-class"
  ctx.scope.recordIds = [ctx.records[0].recordId]
  const proposer = required("createModelProposer")({ config, mode: "no-attribution", transport: "mock" })
  const proposals = await proposer.propose(ctx)
  assert.deepEqual(proposals[0].basedOn.recordIds, ["attr-readable-stage-and-class"])
  assert.equal(proposals[0].ops[0].path, "candidate-a/root/size.inline")
  assert.equal(JSON.stringify(server.requests[0].body).includes("attr-readable"), false)
})

test("Stage0: API Key echoes cannot escape through proposed rationales or experiment artifacts", async t => {
  const run = required("runModelCase")
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const server = await mockServer(t, (request, res) => {
    const proposals = decision(request.body)
    proposals[0].rationale = key
    complete(res, proposals, key)
  })
  const config = await loaded(t, { baseURL: server.baseURL })
  const result = await run({ caseId: "I1", browser, config, transport: "mock" })
  assert.equal(result.out.stopReason, "converged")
  assert.equal(JSON.stringify(result).includes(key), false)
})

test("Stage0: Chromium preflight failure is unavailable, not a rejected Promise", async t => {
  const server = await mockServer(t, (_request, res) => res.end("{}"))
  const config = await loaded(t, { baseURL: server.baseURL })
  const result = await required("runModelExperiment")({ stage: "preflight", config, transport: "mock",
    browser: { isConnected() { throw new Error("mock browser unavailable") } } })
  assert.equal(result.status, "unavailable")
})

test("Stage0: actual CLI uses mock config and creates a new isolated output directory", { timeout: 30000 }, async t => {
  const server = await mockServer(t, (request, res) => complete(res, decision(request.body)))
  const file = await configFile(t, { baseURL: server.baseURL, model: "group/smart-split", apiKey: key })
  const root = fileURLToPath(new URL("../../../", import.meta.url))
  const destination = path.join(root, "outputs/research-ui-ir-phase2a-model", "mock-cli-" + process.pid + "-" + Date.now())
  t.after(() => rm(destination, { recursive: true, force: true }))
  const child = spawn(process.execPath, ["scripts/research/phase2a-model/runner.mjs", "preflight", "--config", file,
    "--model", "group/smart-split", "--transport", "mock", "--output", destination], { cwd: root })
  let output = ""
  child.stdout.on("data", data => { output += data })
  child.stderr.on("data", data => { output += data })
  const code = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve) })
  assert.equal(code, 0, output)
  const result = JSON.parse(await readFile(path.join(destination, "experiment.json"), "utf8"))
  assert.equal(result.status, "pass")
  assert.equal(output.includes(key), false)
  assert.equal(JSON.stringify(result).includes(key), false)
})

test("Stage0: routing distribution comes from distinct server responses over HTTP", async t => {
  let calls = 0
  const server = await mockServer(t, (request, res) => complete(res, decision(request.body),
    ++calls === 1 ? "mock/first" : "mock/second", calls === 1 ? { total_tokens: 7 } : null))
  const config = await loaded(t, { baseURL: server.baseURL })
  const proposer = required("createModelProposer")({ config, transport: "mock" })
  await proposer.propose(context())
  await proposer.propose(context())
  const summary = required("summarizeModelRuns")([{ caseId: "I1", mode: "full", telemetry: proposer.telemetry,
    out: { stopReason: "converged", rounds: 1, oracleRuns: 2, history: { rejected: [] } } }])
  assert.equal(summary.full.responseModels["mock/first"].share, 0.5)
  assert.equal(summary.full.responseModels["mock/second"].share, 0.5)
  assert.equal(summary.full.tokens.missingUsageRequests, 1)
})

test("Stage0: even a secret-shaped invalid operation is transmitted unchanged to the Harness", async t => {
  const server = await mockServer(t, (request, res) => {
    const proposals = decision(request.body)
    proposals[0].ops[0].path = key
    complete(res, proposals)
  })
  const config = await loaded(t, { baseURL: server.baseURL })
  const proposer = required("createModelProposer")({ config, transport: "mock" })
  const proposals = await proposer.propose(context())
  assert.equal(proposals[0].ops[0].path, key)
  assert.equal(JSON.stringify(proposer.telemetry).includes(key), false)
})

test("Stage0: rejection layers and wholly missing usage remain distinct", () => {
  const result = required("summarizeModelRuns")([{ caseId: "I1", mode: "full",
    telemetry: [{ responseModel: "__proto__", usage: null }],
    out: { stopReason: "budget-exhausted:consecutiveRejections", rounds: 3, oracleRuns: 2,
      audit: [{ kind: "reject", rule: "proposer", code: "malformed", oracleCalls: 0 },
        { kind: "reject", rule: "R2a", code: "live-obligation-loss", oracleCalls: 0 },
        { kind: "reject", rule: "p_c-loss", oracleCalls: 1 }], history: { rejected: [] } } }])
  assert.deepEqual(result.full.l0Rejections, { "R2a:live-obligation-loss": 1 })
  assert.deepEqual(result.full.l2Rejections, { "p_c-loss:unknown": 1 })
  assert.deepEqual(result.full.otherRejections, { "proposer:malformed": 1 })
  assert.equal(result.full.tokens.total, null)
  assert.equal(result.full.tokens.prompt, null)
  assert.equal(result.full.responseModels["__proto__"].count, 1)
})

test("Stage0: invalid CLI output fails before any mock HTTP request", async t => {
  const server = await mockServer(t, (request, res) => complete(res, decision(request.body)))
  const file = await configFile(t, { baseURL: server.baseURL, model: "group/smart-split", apiKey: key })
  await assert.rejects(() => required("modelCli")(["preflight", "--config", file, "--output", tmpdir()]),
    /output outside experiment root/)
  assert.equal(server.requests.length, 0)
})

test("Retention: a second-case failure preserves completed runs, manifest and partial summary", { timeout: 60000 }, async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const server = await mockServer(t, (request, res) => complete(res, decision(request.body)))
  const querySecret = "mock-query-credential-retention"
  const config = await loaded(t, { baseURL: server.baseURL + "/v1?token=" + querySecret })
  const result = await required("runModelExperiment")({ stage: "smoke", config, browser, transport: "mock",
    onCase: id => { if (id === "I1") throw new TypeError("mock case failed " + key + " " + querySecret) } })
  assert.equal(result.status, "unavailable")
  assert.equal(result.reason, "experiment-runtime-unavailable")
  assert.deepEqual(result.runs.map(run => run.caseId), ["A1"])
  assert.equal(result.runs[0].out.stopReason, "converged")
  assert.ok(result.runs[0].replay.every(row => row.verified))
  assert.equal(result.manifest.stage, "smoke")
  assert.equal(result.summary.full.cases, 1)
  assert.equal(result.summary.full.llmRequests, 1)
  assert.deepEqual({ ...result.failure, message: undefined, stack: undefined }, {
    caseId: "I1", mode: "full", stage: "smoke", phase: "before-case", errorName: "TypeError",
    message: undefined, stack: undefined })
  assert.match(result.failure.message, /mock case failed/)
  assert.match(result.failure.stack, /TypeError/)
  for (const token of [key, encodeURIComponent(key), querySecret]) assert.equal(JSON.stringify(result).includes(token), false)
})

test("Retention: replay exceptions keep the interrupted case loop, proposals and telemetry", { timeout: 60000 }, async t => {
  const actual = await chromium.launch({ headless: true })
  t.after(() => actual.close())
  let replay = false
  const browser = { isConnected: () => true, version: () => actual.version(), browserType: () => chromium,
    newContext: (...args) => {
      if (replay) throw new Error("mock replay unavailable")
      return actual.newContext(...args)
    } }
  const server = await mockServer(t, (request, res) => complete(res, decision(request.body)))
  const config = await loaded(t, { baseURL: server.baseURL })
  const result = await required("runModelExperiment")({ stage: "smoke", config, browser, transport: "mock",
    onPhase: phase => { if (phase === "replay") replay = true } })
  assert.equal(result.status, "unavailable")
  assert.equal(result.failure.caseId, "A1")
  assert.equal(result.failure.phase, "replay")
  assert.equal(result.runs.length, 0)
  assert.equal(result.partialRun.caseId, "A1")
  assert.equal(result.partialRun.out.stopReason, "converged")
  assert.equal(result.partialRun.telemetry.length, 1)
  assert.equal(result.partialRun.proposals.length, 1)
  assert.equal(result.partialRun.replay, null)
  assert.equal(result.summary.full.cases, 0)
})

test("Retention: runtime failure archives and CLI output redact mock keys and query credentials", { timeout: 30000 }, async t => {
  const server = await mockServer(t, (_request, res) => res.end("{}"))
  const querySecret = "mock-cli-query-credential"
  const file = await configFile(t, { baseURL: server.baseURL + "/v1?token=" + querySecret + "&counter=120000",
    model: "group/smart-split", apiKey: key })
  const root = fileURLToPath(new URL("../../../", import.meta.url))
  const destination = path.join(root, "outputs/research-ui-ir-phase2a-model", "mock-failure-" + process.pid + "-" + Date.now())
  t.after(() => rm(destination, { recursive: true, force: true }))
  const script = `import { chromium } from "playwright";
    import { modelCli } from "./scripts/research/phase2a-model/runner.mjs";
    chromium.launch = async () => { const error = new Error(${JSON.stringify("mock launch " + key + " " + querySecret)});
      error.stack += ${JSON.stringify("\nencoded " + encodeURIComponent(key) + " " + JSON.stringify(key).slice(1, -1))}; throw error };
    process.exitCode = await modelCli(process.argv.slice(1));`
  const child = spawn(process.execPath, ["--input-type=module", "-e", script, "preflight", "--config", file,
    "--transport", "mock", "--output", destination], { cwd: root })
  let output = ""
  child.stdout.on("data", data => { output += data })
  child.stderr.on("data", data => { output += data })
  const code = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve) })
  assert.equal(code, 2)
  const text = await readFile(path.join(destination, "experiment.json"), "utf8")
  const result = JSON.parse(text)
  assert.equal(result.reason, "experiment-runtime-unavailable")
  assert.equal(result.failure.phase, "chromium-launch")
  assert.equal(result.failure.errorName, "Error")
  assert.match(result.failure.message, /mock launch/)
  const manifest = await readFile(path.join(destination, "evidence-manifest.json"), "utf8")
  for (const token of [key, encodeURIComponent(key), JSON.stringify(key).slice(1, -1), querySecret])
    assert.equal((output + text + manifest).includes(token), false)
  assert.match(output, /unavailable/)
})

test("Retention: an owned-browser close failure cannot erase completed preflight evidence", async t => {
  const original = chromium.launch
  t.after(() => { chromium.launch = original })
  chromium.launch = async () => ({ isConnected: () => true, version: () => "mock/chromium",
    close: async () => { throw new Error("mock close failure") } })
  const server = await mockServer(t, (_request, res) => res.end("{}"))
  const config = await loaded(t, { baseURL: server.baseURL })
  const result = await required("runModelExperiment")({ stage: "preflight", config, transport: "mock" })
  assert.equal(result.status, "unavailable")
  assert.equal(result.manifest.chromiumVersion, "mock/chromium")
  assert.equal(result.failure.phase, "chromium-close")
  assert.match(result.failure.message, /mock close failure/)
})

test("Retention: prompt construction errors produce a redacted diagnostic without HTTP or an uncaught rejection", async t => {
  const querySecret = "mock-prompt-query-credential"
  const config = await loaded(t, { baseURL: "http://127.0.0.1:1/v1?token=" + querySecret })
  const proposer = required("createModelProposer")({ config, transport: "mock" })
  const ctx = { get round() { throw new TypeError("mock context access " + key + " " + querySecret) } }
  assert.equal(await proposer.propose(ctx), null)
  assert.equal(proposer.telemetry.length, 1)
  assert.equal(proposer.telemetry[0].parseStatus, "prompt-error")
  assert.equal(proposer.telemetry[0].promptDigest, null)
  assert.equal(proposer.telemetry[0].failure.errorName, "TypeError")
  assert.match(proposer.telemetry[0].failure.message, /mock context access/)
  for (const token of [key, querySecret]) assert.equal(JSON.stringify(proposer.telemetry).includes(token), false)
})

test("Retention: numeric query credentials cannot corrupt JSON budgets during error redaction", async t => {
  const server = await mockServer(t, (_request, res) => res.end("{}"))
  const config = await loaded(t, { baseURL: server.baseURL + "/v1?token=480000" })
  const result = await required("runModelExperiment")({ stage: "smoke", config, transport: "mock", wallclockMs: 480000,
    browser: { isConnected: () => true, version: () => "mock/chromium" },
    onCase: () => { throw new Error("mock query 480000") } })
  assert.equal(result.status, "unavailable")
  assert.equal(result.manifest.wallclockMs, 480000)
  assert.equal(result.failure.message, "mock query [REDACTED]")
  assert.equal(result.runs.length, 0)
  assert.equal(result.summary.full.cases, 0)
})

for (const scenario of ["rejected-round", "same-round", "accepted-rounds"]) {
  test("Replay identity: duplicate patch IDs select exact accepted proposals: " + scenario, { timeout: 60000 }, async t => {
    const browser = await chromium.launch({ headless: true })
    t.after(() => browser.close())
    const caseId = scenario === "accepted-rounds" ? "S1" : "A5"
    const server = await mockServer(t, (request, res) => {
      const proposals = decision(request.body)
      const round = JSON.parse(request.body.messages[1].content).context.round
      proposals[0].patchId = "p-dup"
      if (scenario === "accepted-rounds") proposals[0].ops[0].after = round === 1 ? 10 : 20
      if (scenario === "rejected-round" && round === 1) proposals[0].proposer = "openai-layout"
      if (scenario === "same-round") {
        const rejected = structuredClone(proposals[0])
        rejected.proposer = "openai-layout"
        proposals.unshift(rejected)
      }
      complete(res, proposals)
    })
    const config = await loaded(t, { baseURL: server.baseURL })
    const result = await required("runModelCase")({ caseId, browser, config, transport: "mock", wallclockMs: 30000 })
      .catch(error => { assert.fail(JSON.stringify(error.caseFailure ?? { message: error.message })) })
    assert.equal(result.out.stopReason, "converged")
    assert.equal(result.out.rounds, scenario === "same-round" ? 1 : 2)
    assert.equal(result.proposals.length, 2, "raw rejected and accepted proposals must both remain")
    assert.ok(result.proposals.every(p => p.patchId === "p-dup"), "never rename raw proposal IDs")
    assert.ok(result.out.history.accepted.every(p => p.patchId === "p-dup"), "never rewrite loop history")
    assert.equal(result.replay.length, scenario === "accepted-rounds" ? 2 : 1)
    assert.ok(result.replay.every(row => row.verified && row.patchId === "p-dup"))
    const selections = result.out.audit.filter(row => row.kind === "select")
    assert.deepEqual(result.replay.map(row => row.round), selections.map(row => row.round))
    assert.deepEqual(result.replay.map(row => row.proposalIndex), scenario === "same-round" ? [1] : result.replay.map(() => 0))
    if (scenario !== "accepted-rounds") {
      assert.equal(result.proposals[0].proposer, "openai-layout")
      assert.deepEqual(result.proposals[1].proposer, identity)
      assert.ok(result.out.audit.some(row => row.kind === "reject" && row.rule === "schema"))
    } else {
      assert.deepEqual(result.proposals.map(p => p.ops[0].after), [10, 20])
    }
  })
}
