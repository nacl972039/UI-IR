// Phase 2B joint acceptance (CP2): joint Phi over a certified viewport plan and the per-viewport strict
// non-regression L2 guard. Pure and static: it reads the per-viewport summaries built by evaluation.js, never runs an
// Oracle (oracleCalls is always 0), and never folds an unavailable or inconclusive viewport into a joint value.
const AVAILABILITY = new Set(["available", "unavailable", "inconclusive"])
const MAX_RANK = 5

const fail = reason => { throw new TypeError("viewport-acceptance:" + reason) }
const isRecord = v => v !== null && typeof v === "object" && !Array.isArray(v)
const nat = v => Number.isSafeInteger(v) && v >= 0
const strings = v => Array.isArray(v) && v.every(x => typeof x === "string")
// 0 - x keeps every Phi component free of negative zero.
const neg = x => 0 - x

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value
  for (const child of Object.values(value)) deepFreeze(child)
  return Object.freeze(value)
}

function lexLess(left, right) {
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return left[i] < right[i]
  return false
}

function checkOrder(order) {
  if (!Array.isArray(order) || !order.length || order.some(id => typeof id !== "string" || !id)
    || new Set(order).size !== order.length) fail("order")
}

function checkEpsilon(epsilonLu6) {
  if (!Number.isSafeInteger(epsilonLu6) || epsilonLu6 <= 0) fail("epsilon")
}

function checkSummary(s) {
  if (!isRecord(s) || typeof s.environmentId !== "string" || !s.environmentId) fail("summary-shape")
  const at = ":" + s.environmentId
  if (!(s.planDigest === null || typeof s.planDigest === "string")) fail("plan-digest" + at)
  if (!AVAILABILITY.has(s.availability)) fail("availability" + at)
  if (!(s.terminal === null || typeof s.terminal === "string")) fail("terminal" + at)
  if (!Number.isInteger(s.rank) || s.rank < 0 || s.rank > MAX_RANK) fail("rank" + at)
  if (!strings(s.Pc) || new Set(s.Pc).size !== s.Pc.length) fail("pc" + at)
  if (!Array.isArray(s.Pi) || s.Pi.some(e => !isRecord(e) || typeof e.key !== "string" || !strings(e.nodes))) fail("pi" + at)
  if (!strings(s.scopeNodes)) fail("scope" + at)
  if (!nat(s.violationCount) || !nat(s.residualLu6)) fail("phi-inputs" + at)
  if (!Array.isArray(s.assertions) || s.assertions.some(a => !isRecord(a) || typeof a.key !== "string"
    || typeof a.status !== "string" || !nat(a.excessLu6))) fail("assertions" + at)
  if (new Set(s.assertions.map(a => a.key)).size !== s.assertions.length) fail("assertion-key-collision" + at)
}

// Exactly one summary per planned viewport: no missing, duplicate, extra or renamed viewport.
function bySet(order, list) {
  if (!Array.isArray(list) || list.length !== order.length) return null
  const map = new Map()
  for (const s of list) {
    const id = isRecord(s) ? s.environmentId : undefined
    if (!order.includes(id) || map.has(id)) return null
    map.set(id, s)
  }
  return map
}

const idsOf = list => (Array.isArray(list) ? list.map(s => (isRecord(s) && typeof s.environmentId === "string" ? s.environmentId : null)) : null)

// Phi_v = (-rank, -|P_c|, |V|, floor(r / epsilon)): the per-viewport measure, only for an available viewport.
export function viewportPhi(summary, { epsilonLu6 = 1 } = {}) {
  checkSummary(summary)
  checkEpsilon(epsilonLu6)
  if (summary.availability !== "available") fail("viewport-phi-unavailable:" + summary.environmentId)
  return [neg(summary.rank), neg(summary.Pc.length), summary.violationCount, Math.floor(summary.residualLu6 / epsilonLu6)]
}

// Phi_joint = (-min r_v, -sum r_v, -sum c_v, sum n_v, sum q_v), q_v = floor(r_v / epsilon) per viewport.
export function measureJointPhi({ order, views, epsilonLu6 = 1 } = {}) {
  checkOrder(order)
  checkEpsilon(epsilonLu6)
  const map = bySet(order, views)
  if (!map) fail("viewport-set-mismatch")
  const phis = order.map(id => {
    const s = map.get(id)
    checkSummary(s)
    if (s.availability !== "available") fail("joint-phi-unavailable:" + id)
    return viewportPhi(s, { epsilonLu6 })
  })
  const sum = index => phis.reduce((total, phi) => total + phi[index], 0)
  return [neg(Math.min(...order.map(id => map.get(id).rank))), sum(0), sum(1), sum(2), sum(3)]
}

function piOut(summary, scopeNodes) {
  return summary.Pi.filter(e => e.nodes.every(n => !scopeNodes.has(n))).map(e => e.key).sort()
}

// NR_v(S, S'): rank, P_c, P_i^out (own scope), Phi_v, passed-assertion retention and same-stage residual excess.
function regressionOf(id, s, t, epsilonLu6) {
  const scope = new Set(s.scopeNodes)
  const phiBefore = viewportPhi(s, { epsilonLu6 })
  const unavailable = t.availability === "available" ? null : t.availability
  const phiAfter = unavailable ? null : viewportPhi(t, { epsilonLu6 })
  const phiWorse = phiAfter !== null && lexLess(phiBefore, phiAfter)
  const afterPc = new Set(t.Pc)
  const lostPc = s.Pc.filter(k => !afterPc.has(k)).sort()
  const outAfter = new Set(piOut(t, scope))
  const lostPiOut = piOut(s, scope).filter(k => !outAfter.has(k))
  const afterAssertions = new Map(t.assertions.map(a => [a.key, a]))
  const lostAssertions = s.assertions.filter(a => a.status === "pass")
    .map(a => ({ key: a.key, before: "pass", after: afterAssertions.get(a.key)?.status ?? null }))
    .filter(a => a.after !== "pass")
  const residualIncreases = []
  if (t.rank === s.rank) {
    for (const a of s.assertions.filter(x => x.status === "violated")) {
      const b = afterAssertions.get(a.key)
      if (!b) residualIncreases.push({ key: a.key, beforeLu6: a.excessLu6, afterLu6: null, after: null })
      else if (b.status === "violated" && b.excessLu6 > a.excessLu6) {
        residualIncreases.push({ key: a.key, beforeLu6: a.excessLu6, afterLu6: b.excessLu6, after: "violated" })
      } else if (b.status !== "violated" && b.status !== "pass") {
        residualIncreases.push({ key: a.key, beforeLu6: a.excessLu6, afterLu6: null, after: b.status })
      }
    }
  }
  const regressed = unavailable !== null || t.terminal !== null || t.rank < s.rank || phiWorse
    || lostPc.length > 0 || lostPiOut.length > 0 || lostAssertions.length > 0 || residualIncreases.length > 0
  return regressed ? { environmentId: id, rankBefore: s.rank, rankAfter: t.rank, phiBefore, phiAfter, phiWorse, unavailable,
    terminal: t.terminal, lostPc, lostPiOut, lostAssertions, residualIncreases } : null
}

// L2 = for every viewport NR_v(S, S') and Phi_joint(S') <_lex Phi_joint(S). A stage advance exempts nothing.
// Regressions are reported sorted by environmentId so the verdict does not depend on the evaluation order.
export function checkCrossViewportL2({ order, planDigest = null, before, after, epsilonLu6 = 1 } = {}) {
  checkOrder(order)
  checkEpsilon(epsilonLu6)
  const decide = (ok, rule, code, extra = {}) => deepFreeze({ ok, rule, code, oracleCalls: 0, environmentId: null, ...extra })
  const b = bySet(order, before), a = bySet(order, after)
  if (!b || !a) {
    return decide(false, "evidence", "viewport-set-mismatch", { detail: { order: [...order], before: idsOf(before), after: idsOf(after) } })
  }
  if (planDigest !== null && typeof planDigest !== "string") fail("plan-digest")
  for (const id of order) {
    const bound = b.get(id).planDigest === a.get(id).planDigest && (planDigest === null || b.get(id).planDigest === planDigest)
    if (!bound) return decide(false, "evidence", "viewport-binding-mismatch", { environmentId: id, reason: "plan-digest" })
  }
  for (const id of order) {
    checkSummary(b.get(id))
    checkSummary(a.get(id))
  }
  for (const id of order) {
    if (b.get(id).availability !== "available") return decide(false, "evidence", "baseline-unavailable", { environmentId: id })
  }
  const regressions = [...order].sort().map(id => regressionOf(id, b.get(id), a.get(id), epsilonLu6)).filter(Boolean)
  const jointBefore = measureJointPhi({ order, views: before, epsilonLu6 })
  const jointAfter = order.every(id => a.get(id).availability === "available") ? measureJointPhi({ order, views: after, epsilonLu6 }) : null
  if (regressions.length > 0) {
    return decide(false, "l2", "cross-viewport-regression", { environmentId: regressions[0].environmentId,
      detail: { regressions, jointBefore, jointAfter } })
  }
  if (!lexLess(jointAfter, jointBefore)) {
    return decide(false, "l2", "joint-phi-not-decreasing", { detail: { regressions: [], jointBefore, jointAfter } })
  }
  return decide(true, "l2", "joint-phi-decrease", { detail: { regressions: [], jointBefore, jointAfter } })
}
