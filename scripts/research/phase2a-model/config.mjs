import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
export const defaultConfigPath = path.join(repositoryRoot, "config/llm-uiir-hosted.local.json")
const privateConfig = new WeakMap()
const record = value => value !== null && typeof value === "object" && !Array.isArray(value)

export function redact(value, secret = "") {
  let text = String(value ?? "")
  const secrets = Array.isArray(secret) ? secret : [secret]
  const tokens = secrets.filter(Boolean).flatMap(token => [token, encodeURIComponent(token), JSON.stringify(token).slice(1, -1)])
  for (const token of [...new Set(tokens)].sort((a, b) => b.length - a.length)) {
    if (token) text = text.split(token).join("[REDACTED]")
  }
  return text.replace(/Bearer\s+[^\s"\\]+/gi, "Bearer [REDACTED]")
}

export function credentials(config) {
  return privateConfig.get(config) ?? null
}

export function redactConfig(value, config) {
  return redact(value, credentials(config)?.redactionTokens ?? [])
}

// Redact JSON strings and keys before serialization; never replace numeric JSON syntax.
export function redactValue(value, secret = "") {
  if (typeof value === "string") return redact(value, secret)
  if (Array.isArray(value)) return value.map(item => redactValue(item, secret))
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .map(([key, item]) => [redact(key, secret), redactValue(item, secret)]))
  return value
}

export function redactSnapshot(value, config) {
  return redactValue(value, credentials(config)?.redactionTokens ?? [])
}

export function runtimeFailure(error, config, context) {
  return { ...context, errorName: redactConfig(error?.name ?? "Error", config),
    message: redactConfig(error?.message ?? String(error), config),
    stack: typeof error?.stack === "string" ? redactConfig(error.stack, config) : null }
}

// Preserve the hosted JSON names, adding support for its direct apiKey field.
// Secret-bearing transport settings are never enumerable or serializable.
export async function loadModelConfig({ configPath = defaultConfigPath, env = process.env, model, wallclockMs } = {}) {
  let exists = false
  const unavailable = () => Object.freeze({ status: "unavailable", reason: "invalid-or-missing-model-config",
    publicConfig: Object.freeze({ configExists: exists, baseUrl: null, requestedModel: null }) })
  try {
    const text = await readFile(configPath, "utf8")
    exists = true
    const input = JSON.parse(text)
    if (!record(input)) return unavailable()
    const choose = (cli, direct, name, fallback) => cli ?? direct ?? env[name ?? fallback]
    const base = choose(undefined, input.baseURL, input.baseURLEnv, "LLM_BASE_URL")
    const requested = choose(model, input.model, input.modelEnv, "LLM_MODEL")
    const secret = choose(undefined, input.apiKey, input.apiKeyEnv, "LLM_API_KEY")
    if (![base, requested, secret].every(v => typeof v === "string" && v.trim())) return unavailable()
    const url = new URL(base)
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return unavailable()
    const redactionTokens = [secret, ...url.searchParams.values()].filter(Boolean)
    url.search = ""; url.hash = ""
    const pathname = url.pathname.replace(/\/+$/, "")
    url.pathname = pathname.endsWith("/v1") ? pathname : pathname + "/v1"
    const timeout = input.requestTimeoutMs ?? 30000
    const clock = wallclockMs ?? input.wallclockMs ?? 120000
    if (![timeout, clock].every(v => Number.isSafeInteger(v) && v > 0)) return unavailable()
    if (input.temperature !== undefined && (!Number.isFinite(input.temperature) || input.temperature < 0)) return unavailable()
    if (input.seed !== undefined && !Number.isSafeInteger(input.seed)) return unavailable()
    const result = Object.freeze({ status: "pass", publicConfig: Object.freeze({ configExists: true,
      baseUrl: redact(url.href.replace(/\/$/, ""), redactionTokens), requestedModel: redact(requested.trim(), redactionTokens) }),
      requestTimeoutMs: timeout, wallclockMs: clock, temperature: input.temperature ?? 0, seed: input.seed ?? 7 })
    privateConfig.set(result, { baseURL: url.href.replace(/\/$/, ""), model: requested.trim(), apiKey: secret, redactionTokens })
    return result
  } catch { return unavailable() }
}

export function parseModelArgs(argv) {
  const [stage, ...flags] = argv
  if (!["preflight", "smoke", "formal"].includes(stage)) throw new TypeError("invalid experiment stage")
  const result = { stage, configPath: defaultConfigPath, transport: "mock" }
  const names = { "--config": "configPath", "--model": "model", "--wallclock-ms": "wallclockMs",
    "--output": "output", "--transport": "transport" }
  for (let i = 0; i < flags.length; i += 2) {
    const name = names[flags[i]], value = flags[i + 1]
    if (!name || !value || value.startsWith("--")) throw new TypeError("invalid experiment arguments")
    result[name] = name === "wallclockMs" ? Number(value) : value
  }
  if (result.wallclockMs !== undefined && (!Number.isSafeInteger(result.wallclockMs) || result.wallclockMs < 1))
    throw new TypeError("invalid wallclock budget")
  if (!["mock", "live"].includes(result.transport)) throw new TypeError("invalid transport")
  return result
}
