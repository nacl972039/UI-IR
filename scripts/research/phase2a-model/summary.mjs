export function summarizeModelRuns(runs) {
  const summaries = {}
  for (const mode of ["full", "no-attribution"]) {
    const arm = runs.filter(r => r.mode === mode), positives = arm.filter(r => !/^U/.test(r.caseId))
    const requests = arm.flatMap(r => r.telemetry), responses = new Map(), l0 = {}, l2 = {}, other = {}
    let total = 0, prompt = 0, completion = 0, missing = 0, totalKnown = 0, promptKnown = 0, completionKnown = 0
    for (const request of requests) {
      const model = request.responseModel ?? "unknown"
      responses.set(model, (responses.get(model) ?? 0) + 1)
      if (request.usage === null || request.usage === undefined) { missing++; continue }
      if (Number.isFinite(request.usage.total_tokens)) { total += request.usage.total_tokens; totalKnown++ }
      if (Number.isFinite(request.usage.prompt_tokens)) { prompt += request.usage.prompt_tokens; promptKnown++ }
      if (Number.isFinite(request.usage.completion_tokens)) { completion += request.usage.completion_tokens; completionKnown++ }
    }
    for (const run of arm) for (const row of (run.out.audit?.filter(row => row.kind === "reject") ?? run.out.history.rejected)) {
      const isL2 = ["stage-regression", "p_c-loss", "p_i-out-regression", "phi-not-decreasing", "artifact-unlocatable"].includes(row.rule)
      const target = /^(R[1-7][ab]?|schema|fingerprint)$/.test(row.rule) ? l0 : isL2 ? l2 : other
      const key = row.rule + ":" + (row.code ?? "unknown")
      target[key] = (target[key] ?? 0) + 1
    }
    summaries[mode] = { cases: arm.length, positiveCases: positives.length,
      convergenceRate: positives.length ? positives.filter(r => r.out.stopReason === "converged").length / positives.length : null,
      averageRounds: positives.length ? positives.reduce((sum, r) => sum + r.out.rounds, 0) / positives.length : null,
      oracleRuns: arm.reduce((sum, r) => sum + r.out.oracleRuns, 0), llmRequests: requests.length,
      l0Rejections: l0, l2Rejections: l2, otherRejections: other,
      tokens: { total: totalKnown ? total : null, prompt: promptKnown ? prompt : null,
        completion: completionKnown ? completion : null, missingUsageRequests: missing },
      responseModels: Object.fromEntries([...responses].map(([model, count]) => [model,
        { count, share: count / requests.length }])) }
  }
  return summaries
}
