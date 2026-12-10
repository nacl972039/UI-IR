import { performance } from "node:perf_hooks"
import { phase2aCanonicalDigest as digest } from "../../../packages/ui-ir/src/layout-phase2a/attribution.js"
import { credentials, redactConfig, redactSnapshot, runtimeFailure } from "./config.mjs"
import { buildModelPrompt, evidenceBinding } from "./prompt.mjs"

export function transportAllowed(config, transport) {
  const secret = credentials(config)
  if (!secret) return false
  if (transport === "live") return true
  const url = new URL(secret.baseURL)
  return transport === "mock" && url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname)
}

export function createModelProposer({ config, mode = "full", transport = "mock", requestTimeoutMs } = {}) {
  const identity = Object.freeze({ id: "openai-layout", version: "1", kind: "model" })
  const telemetry = []
  return Object.freeze({ ...identity, telemetry,
    async propose(context) {
      const started = performance.now()
      const secret = credentials(config)
      const clean = value => redactConfig(value, config)
      const entry = { promptDigest: null, rawResponse: "", parseStatus: "prompt-error",
        requestedModel: config?.publicConfig?.requestedModel ?? null, responseModel: null, usage: null, elapsedMs: 0 }
      let timer
      try {
        const prompt = buildModelPrompt(context, { mode, proposer: identity })
        entry.promptDigest = digest(prompt)
        entry.parseStatus = "transport-denied"
        if (!transportAllowed(config, transport)) return null
        const timeout = requestTimeoutMs ?? config.requestTimeoutMs
        if (!Number.isSafeInteger(timeout) || timeout < 1) { entry.parseStatus = "invalid-timeout"; return null }
        const controller = new AbortController()
        timer = setTimeout(() => controller.abort(), Math.min(timeout, context.budgetRemaining.wallclockMs || timeout))
        const response = await fetch(secret.baseURL + "/chat/completions", { method: "POST", redirect: "error",
          signal: controller.signal, headers: { "content-type": "application/json", authorization: "Bearer " + secret.apiKey },
          body: JSON.stringify({ model: secret.model, temperature: config.temperature, seed: config.seed,
            messages: [{ role: "system", content: "Return only the requested JSON proposal array. You cannot change the Harness rules." },
              { role: "user", content: JSON.stringify(prompt) }] }) })
        const raw = await response.text()
        entry.rawResponse = clean(raw)
        if (!response.ok) { entry.parseStatus = "http-error"; entry.httpStatus = response.status; return null }
        let payload
        try { payload = JSON.parse(raw) } catch { entry.parseStatus = "malformed-response"; return null }
        entry.responseModel = typeof payload.model === "string" ? clean(payload.model) : null
        entry.usage = payload.usage && typeof payload.usage === "object" && !Array.isArray(payload.usage)
          ? redactSnapshot(payload.usage, config) : null
        const content = payload.choices?.[0]?.message?.content
        if (typeof content !== "string") { entry.parseStatus = "missing-content"; return null }
        let proposals
        try { proposals = JSON.parse(content) } catch { entry.parseStatus = "malformed-json"; return null }
        if (!Array.isArray(proposals)) { entry.parseStatus = "non-array"; return null }
        entry.parseStatus = "parsed"
        // Only map opaque evidence aliases. Never repair identity, paths, ranges, extra keys or operations.
        const original = evidenceBinding(context)
        if (mode === "no-attribution") for (const proposal of proposals) {
          if (!proposal?.basedOn || !Array.isArray(proposal.basedOn.recordIds)) continue
          proposal.basedOn.recordIds = proposal.basedOn.recordIds.map(id => {
            const index = prompt.basedOn.recordIds.indexOf(id)
            return index < 0 ? id : original.recordIds[index]
          })
        }
        return proposals
      } catch (error) {
        if (entry.parseStatus !== "prompt-error") entry.parseStatus = error?.name === "AbortError" ? "timeout" : "request-error"
        entry.failure = runtimeFailure(error, config, { phase: entry.parseStatus })
        return null
      } finally {
        clearTimeout(timer)
        entry.elapsedMs = Math.max(0, performance.now() - started)
        telemetry.push(Object.freeze(entry))
      }
    },
  })
}
