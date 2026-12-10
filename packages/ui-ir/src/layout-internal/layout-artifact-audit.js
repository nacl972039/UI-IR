import { createHash } from "node:crypto"
import { deriveLayoutObligations } from "./layout-semantics.js"
// Static restricted-source auditor. Source is data: never evaluated or regenerated.
const bad = (reason) => { throw new Error(reason) }
const requireThat = (condition, reason) => { if (!condition) bad(reason) }
const record = (x) => x !== null && typeof x === "object" && !Array.isArray(x)
const keys = (x, allowed) => requireThat(record(x) && Object.keys(x).every((k) => allowed.includes(k)), "unsupported-fields")
const finite = (x) => { requireThat(typeof x === "number" && Number.isFinite(x) && x >= 0, "invalid-number"); return x }
const id = (x) => typeof x === "string" && /^[A-Za-z][A-Za-z0-9._-]*$/.test(x)
function equal(a, b) {
  if (Object.is(a, b) || a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]))
  return record(a) && record(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
}
function match(a, b, reason = "source-parameter-mismatch") { requireThat(equal(a, b), reason) }
function field(x) {
  keys(x, ["state", "value", "evidence", "ambiguityGroupId"])
  requireThat(["explicit", "inferred"].includes(x.state) && x.value !== undefined
    && (x.state !== "inferred" || (Array.isArray(x.evidence) && x.evidence.length > 0)), "non-authoritative-field")
  return x.value
}

// Private Web Leaf content: epistemic {kind:"text",text,typography:{all TEXT_STYLE fields}}.
// The id is a profile identity, not authority for CSS. No external font/HTML/CSS loading.
const TEXT_STYLE = ["id", "fontFamily", "fontSizeLu", "lineHeightLu", "fontWeight", "letterSpacingLu", "whiteSpace", "overflowWrap"]
function checkedText(content, target, kind, readField) {
  if (content === undefined) return null
  const demand = (ok) => { if (!ok) throw new Error("unsupported-text-profile") }
  const only = (o,fields) => demand(o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).every(k => fields.includes(k)))
  demand(target === "web" && kind === "Leaf")
  const c = readField(content); only(c,["kind","text","typography"])
  demand(c.kind === "text" && typeof c.text === "string")
  demand([...c.text].every(ch => { const n=ch.codePointAt(0); return !(n >= 0xd800 && n <= 0xdfff) && (n >= 32 || [9,10,13].includes(n)) }))
  const t=c.typography; only(t,TEXT_STYLE)
  demand(typeof t.id === "string" && /^[A-Za-z][A-Za-z0-9._-]*$/.test(t.id))
  demand(["Arial","sans-serif","serif","monospace"].includes(t.fontFamily))
  demand(Number.isFinite(t.fontSizeLu) && t.fontSizeLu > 0 && Number.isFinite(t.lineHeightLu) && t.lineHeightLu > 0)
  demand(Number.isInteger(t.fontWeight) && t.fontWeight >= 100 && t.fontWeight <= 900 && t.fontWeight % 100 === 0)
  demand(Number.isFinite(t.letterSpacingLu) && t.letterSpacingLu >= 0)
  demand(["normal","pre-wrap","break-spaces"].includes(t.whiteSpace) && ["normal","break-word","anywhere"].includes(t.overflowWrap))
  return c
}
function textIdentity(nodeId, c) {
  const digest = v => "sha256:" + createHash("sha256").update(JSON.stringify(v),"utf8").digest("hex")
  return {nodeId, contentDigest:digest(c.text), styleDigest:digest(TEXT_STYLE.map(k => c.typography[k])), typographyProfileId:c.typography.id}
}

function size(x, target) {
  const s = field(x)
  keys(s,["kind",...(s.kind === "fixed" ? ["valueLu"] : s.kind === "fraction" ? ["weight"] : []),"minLu","maxLu"])
  requireThat(["fixed","hug","fraction","fill"].includes(s.kind),"unsupported-size-policy")
  if (s.minLu !== undefined) finite(s.minLu)
  if (s.maxLu !== undefined) finite(s.maxLu)
  requireThat(s.minLu === undefined || s.maxLu === undefined || s.minLu <= s.maxLu,"invalid-size-bounds")
  requireThat(target === "web" || (s.minLu === undefined && s.maxLu === undefined),"native-size-bounds-not-certified")
  if (s.kind === "fixed") finite(s.valueLu)
  if (s.kind === "fraction") requireThat(finite(s.weight)>0,"invalid-weight")
  return s.kind === "fill" ? {...s,kind:"fraction",weight:1} : s
}

const FAMILIES = ["size-policy", "size-bounds", "ordered", "gap", "alignment", "anchor", "layer-order", "track-equality",
  "cell-assignment", "grid-row-sizing", "containment", "overflow", "scroll-viewport", "content-extent", "responsive-selection", "aspect-ratio", "overlap"]
const EDGES = ["inline-start", "inline-end", "block-start", "block-end", "block-start-inline-start", "block-start-inline-end", "block-end-inline-start", "block-end-inline-end"]
const immutable = (v) => {
  if (v && typeof v === "object") { Object.values(v).forEach(immutable); Object.freeze(v) }
  return v
}
function checkedConstraints(r) {
  const demand = (ok, reason = "invalid-constraint") => { if (!ok) throw new Error(reason) }
  const ref = (v) => typeof v === "string" && r.nodes.some(n => n.nodeId === v)
  const axis = (v) => ["inline", "block"].includes(v)
  const finite = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0
  const list = (v) => Array.isArray(v) && v.length > 0 && new Set(v).size === v.length && v.every(ref)
  const seen = new Set()
  function validate(c, owner) {
    demand(c && typeof c === "object" && !Array.isArray(c))
    demand(typeof c.kind === "string" && c.kind.length > 0, "invalid-constraint-kind")
    const fields = {
      "size-bounds": ["nodeId", "axis", "minLu", "maxLu"], "aspect-ratio": ["nodeId", "ratio"],
      alignment: ["nodeId", "targetId", "axis", "value"], anchor: ["nodeId", "targetId", "edge", "insets"],
      "layer-order": ["nodeId", "childIds"], overlap: ["value"], "no-overflow": ["nodeId", "axis"],
      "scroll-extent": ["nodeId", "axis"], "responsive-selection": ["variants"],
    }
    demand(Object.hasOwn(fields, c.kind), "unknown-constraint")
    demand(Object.keys(c).every(k => ["id", "kind", "state", ...fields[c.kind]].includes(k)))
    if (c.id !== undefined) { demand(typeof c.id === "string" && /^[A-Za-z][A-Za-z0-9._-]*$/.test(c.id) && !seen.has(c.id)); seen.add(c.id) }
    demand(c.state === undefined || c.state === "explicit")
    if (c.nodeId !== undefined) demand(ref(c.nodeId))
    if (c.targetId !== undefined) demand(ref(c.targetId))
    if (c.axis !== undefined) demand(axis(c.axis))
    const nodeId = c.nodeId ?? owner
    if (!["overlap", "responsive-selection", "no-overflow"].includes(c.kind)) demand(ref(nodeId))
    if (c.kind === "size-bounds") {
      demand(c.minLu !== undefined || c.maxLu !== undefined)
      if (c.minLu !== undefined) demand(finite(c.minLu))
      if (c.maxLu !== undefined) demand(finite(c.maxLu))
      demand(c.minLu === undefined || c.maxLu === undefined || c.minLu <= c.maxLu)
    } else if (c.kind === "aspect-ratio") demand(finite(c.ratio) && c.ratio > 0)
    else if (c.kind === "alignment") demand(ref(c.targetId) && axis(c.axis) && (c.value === undefined || ["start", "center", "end"].includes(c.value)))
    else if (c.kind === "anchor") {
      demand(ref(c.targetId) && EDGES.includes(c.edge))
      if (c.insets !== undefined) demand(c.insets && Object.keys(c.insets).length === 2 && finite(c.insets.inline) && finite(c.insets.block))
    } else if (c.kind === "layer-order") demand(list(c.childIds))
    else if (c.kind === "overlap") {
      demand(c.value && Object.keys(c.value).length === 2 && list(c.value.nodeIds) && c.value.nodeIds.length === 2 && typeof c.value.allowed === "boolean")
    } else if (c.kind === "scroll-extent") demand(axis(c.axis))
    else if (c.kind === "responsive-selection") demand(Array.isArray(c.variants) && c.variants.length > 0 && new Set(c.variants).size === c.variants.length && c.variants.every(v => typeof v === "string" && /^[A-Za-z][A-Za-z0-9._-]*$/.test(v)))
  }
  const scopes = [{ owner: null, constraints: r.constraints ?? [] }, ...r.nodes.map(n => ({ owner: n.nodeId, constraints: n.constraints ?? [] }))]
  for (const scope of scopes) { demand(Array.isArray(scope.constraints)); scope.constraints.forEach(c => validate(c, scope.owner)) }
  return immutable(structuredClone({ candidate: r.constraints ?? [], nodes: r.nodes.filter(n => n.constraints !== undefined).map(n => ({ nodeId: n.nodeId, constraints: n.constraints })) }))
}
function contractDecision(input, constraints) {
  const demand = (ok, reason) => { if (!ok) throw new Error(reason) }
  const object = (v) => v && typeof v === "object" && !Array.isArray(v)
  const checkKeys = (v, allowed) => demand(object(v) && Object.keys(v).every(k => allowed.includes(k)), "unsupported-declaration-fields")
  const equal = (a,b) => {
    if (a === b) return true
    if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v,i) => equal(v,b[i]))
    return object(a) && object(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => Object.hasOwn(b,k) && equal(a[k],b[k]))
  }
  const set = (a) => { demand(Array.isArray(a) && a.length > 0 && new Set(a).size === a.length && a.every(o => FAMILIES.includes(o)), "invalid-obligation-family"); return a }
  const union = (values) => [...new Set(values.flat())]
  const d = input.declaration, composite = Array.isArray(d?.evaluations)
  demand(object(d) && d.declarationVerdict === "pass" && (d.target === undefined || d.target === input.target), "capability-not-approved")
  if (composite) checkKeys(d, ["target", "status", "declarationVerdict", "reason", "evaluations", "losses", "cumulativeLosses"])
  const decisions = composite ? d.evaluations : [d]
  demand(decisions.length > 0, "empty-capability-evaluations")
  for (const e of decisions) {
    checkKeys(e, ["target", "status", "declarationVerdict", "reason", "loweringRule", "obligations", "degradedObligations", "losses"])
    demand(e.declarationVerdict === "pass" && (e.target === undefined || e.target === input.target) && (e.reason === undefined || e.reason === null), "nested-capability-not-approved")
    set(e.obligations)
    demand(Array.isArray(e.losses), "missing-loss-records")
    if (e.status === "supported") demand(e.loweringRule === "restricted-layout-v1" && !e.losses.length && (e.degradedObligations === undefined || e.degradedObligations === null), "invalid-supported-contract")
    else {
      demand(e.status === "degraded" && e.loweringRule === "restricted-layout-no-gap-v1", "unknown-lowering-rule")
      set(e.degradedObligations)
      demand(e.obligations.includes("gap") && !e.degradedObligations.includes("gap") && e.losses.length > 0
        && equal([...e.degradedObligations].sort(), e.obligations.filter(o => o !== "gap").sort()), "invalid-effective-obligations")
    }
  }
  const degraded = decisions.some(e => e.status === "degraded")
  demand(d.status === (degraded ? "degraded" : "supported") && (d.reason === undefined || d.reason === null), "composite-status-conflict")
  const losses = decisions.flatMap(e => e.losses)
  for (const loss of losses) {
    checkKeys(loss, ["id", "field", "amount", "allowed"])
    demand(typeof loss.id === "string" && /^[A-Za-z][A-Za-z0-9._-]*$/.test(loss.id) && loss.field === "gap"
      && Number.isFinite(loss.amount) && loss.amount > 0 && loss.allowed === true, "unauthorized-loss")
  }
  let cumulativeLosses = []
  if (composite) {
    demand(equal(d.losses, losses) && Array.isArray(d.cumulativeLosses), "composite-loss-mismatch")
    const sums = new Map()
    for (const loss of losses) { const sum = sums.get(loss.id) ?? {id:loss.id, amount:0, fields:[]}; sum.amount += loss.amount; sum.fields.push(loss.field); sums.set(loss.id,sum) }
    demand(d.cumulativeLosses.length === sums.size, "cumulative-loss-count-mismatch")
    cumulativeLosses = d.cumulativeLosses
    for (const [i,sum] of [...sums.values()].entries()) {
      const receipt = cumulativeLosses[i]
      checkKeys(receipt, ["id", "amount", "fields", "allowed", "budget"])
      demand(equal({id:receipt.id,amount:receipt.amount,fields:receipt.fields},sum) && Number.isFinite(sum.amount)
        && receipt.allowed === true && Number.isFinite(receipt.budget) && receipt.budget >= sum.amount, "invalid-cumulative-loss-receipt")
      if (input.lossBudget !== undefined) demand(object(input.lossBudget) && Object.hasOwn(input.lossBudget,sum.id) && input.lossBudget[sum.id] === receipt.budget, "explicit-budget-receipt-conflict")
    }
  } else for (const loss of losses) demand(object(input.lossBudget) && Object.hasOwn(input.lossBudget,loss.id) && Number.isFinite(input.lossBudget[loss.id]) && input.lossBudget[loss.id] >= loss.amount, "loss-budget-required")
  if (degraded) {
    const linears = input.representative.nodes.filter(n => n.primitive?.value?.kind === "Linear")
    demand(linears.length === 1 && !input.representative.nodes.some(n => n.primitive?.value?.kind === "UniformGrid")
      && losses.length > 0 && losses.every(loss => loss.amount === linears[0].gap?.value), "ambiguous-gap-loss-placement")
    if (losses.length > 1) {
      const repeated = decisions.filter(e => e.status === "degraded")
      requireThat(composite && repeated.length === losses.length && repeated.every(e => e.losses.length === 1
        && equal(e.losses[0],repeated[0].losses[0]) && equal([...e.obligations].sort(),[...repeated[0].obligations].sort())
        && equal([...e.degradedObligations].sort(),[...repeated[0].degradedObligations].sort())), "ambiguous-repeated-gap-approval")
    }
    demand(!decisions.some(e => e.status === "supported" && e.obligations.includes("gap")), "conflicting-gap-rules")
    demand(![...constraints.candidate, ...constraints.nodes.flatMap(n => n.constraints)].some(c => c.kind === "gap"), "explicit-gap-degradation-conflict")
  }
  const originalObligations = union(decisions.map(e => e.obligations))
  const obligations = union(decisions.map(e => e.status === "degraded" ? e.degradedObligations : e.obligations))
  const required = union([deriveLayoutObligations({candidates:[input.representative]},input.representative.candidateId,input.environment).map(o => o.kind)])
  // Independently scope legacy omissions to a fixed Linear root and its old empty Leaf children.
  const rootsForLegacy = input.representative.nodes.filter(n => n.parentId === undefined || n.parentId === null)
  const legacyLinear = rootsForLegacy.length === 1 && rootsForLegacy[0].primitive?.value?.kind === "Linear"
    && ["inline","block"].every(axis => rootsForLegacy[0].size?.[axis]?.value?.kind === "fixed")
    && input.representative.nodes.filter(n => n !== rootsForLegacy[0]).every(n => n.primitive?.value?.kind === "Leaf"
      && ["inline","block"].every(axis => ["fixed","fill","fraction"].includes(n.size?.[axis]?.value?.kind)))
  const legacy = legacyLinear && !composite && equal([...d.obligations].sort(), ["alignment","gap","ordered","size-policy"])
    && !constraints.candidate.length && !constraints.nodes.some(n => n.constraints.length)
    && input.representative.nodes.every(n => n.content === undefined && !Object.values(n.size ?? {}).some(s => s?.value?.minLu !== undefined || s?.value?.maxLu !== undefined)
      && (!n.overflow || (n.overflow.inline?.value === n.overflow.block?.value && ["clip","visible"].includes(n.overflow.inline?.value)))
      && n.anchor === undefined)
  const needs = legacy ? required.filter(o => !["overlap","overflow","containment"].includes(o)) : required
  demand(needs.every(o => originalObligations.includes(o)) && needs.filter(o => !(degraded && o === "gap")).every(o => obligations.includes(o)), "missing-required-obligations")
  return immutable(structuredClone({ losses, cumulativeLosses, originalObligations, obligations,
    degradedObligations: degraded ? obligations : null, constraints,
    receipt: legacy ? null : { declaration:d, constraints } }))
}

function expectations(input) {
  const { representative: r, declaration: d, lowering: l, target } = input
  requireThat(["web", "compose", "swiftui", "flutter"].includes(target), "unknown-target")
  keys(r, ["candidateId", "nodes", "constraints", "responsive"])
  requireThat(typeof r.candidateId === "string" && r.candidateId.length > 0 && Array.isArray(r.nodes) && r.nodes.length > 0, "invalid-representative")
  const authorization = contractDecision(input, checkedConstraints(r)), degraded = authorization.losses.length > 0
  for (const key of ["losses", "cumulativeLosses", "originalObligations", "obligations", "degradedObligations", "constraints"]) match(l[key], authorization[key], "contract-" + key + "-mismatch")
  const byId = new Map(), visited = new Set(), textProfiles = []
  for (const n of r.nodes) {
    keys(n, ["nodeId", "parentId", "primitive", "children", "size", "gap", "padding", "overflow", "anchor", "layerOrder", "constraints", "content"])
    requireThat(id(n.nodeId) && !byId.has(n.nodeId), "unsupported-node-or-constraints")
    byId.set(n.nodeId, n)
  }
  const roots = r.nodes.filter((n) => n.parentId === undefined || n.parentId === null)
  requireThat(roots.length === 1, "single-root-required")
  let dropped = 0
  function visit(n, parent = null) {
    requireThat(n && !visited.has(n.nodeId) && (!parent || n.parentId === parent.id), "invalid-parent-or-duplicate-node")
    visited.add(n.nodeId)
    const p = field(n.primitive), kind = p.kind
    const forms = { Leaf: ["kind"], Box: ["kind"], Linear: ["kind", "axis", "alignment"], Overlay: ["kind", "layerOrder"], UniformGrid: ["kind", "columns", "rowSizing"] }
    requireThat(typeof kind === "string" && Object.hasOwn(forms, kind), "unsupported-primitive"); keys(p, forms[kind]); keys(n.size, ["inline", "block"])
    const out = { id: n.nodeId, kind, p, s: { inline: size(n.size.inline,target), block: size(n.size.block,target) }, pad: { inline: 0, block: 0 }, gap: 0, clip: false, axes:{inline:"visible",block:"visible"}, scrollAxes:{...parent?.scrollAxes}, content:checkedText(n.content,target,kind,field), anchor: null, children: [], dimensions: {} }
    if (out.content) textProfiles.push(textIdentity(out.id,out.content))
    if (n.padding !== undefined) { requireThat(["Box", "Linear", "UniformGrid"].includes(kind), "unsupported-padding-context"); out.pad = field(n.padding); keys(out.pad, ["inline", "block"]); finite(out.pad.inline); finite(out.pad.block) }
    else requireThat(!["Box", "Linear", "UniformGrid"].includes(kind), "missing-padding")
    requireThat(kind !== "Leaf" || (!out.pad.inline && !out.pad.block), "unsupported-leaf-padding")
    if (["Linear", "UniformGrid"].includes(kind)) out.gap = finite(field(n.gap))
    else requireThat(n.gap === undefined, "unexpected-gap")
    if (degraded && kind === "Linear") { dropped++; match(out.gap, authorization.losses[0].amount, "loss-amount-mismatch"); out.gap = 0 }
    requireThat(!degraded || kind !== "UniformGrid", "unsupported-grid-degradation")
    if (kind !== "Leaf" || n.overflow !== undefined) {
      keys(n.overflow, ["inline", "block"])
      const x = field(n.overflow.inline), y = field(n.overflow.block)
      requireThat([x,y].every(v => ["visible","clip","scroll"].includes(v)) && (target === "web" || (x === y && x !== "scroll")),"unsupported-overflow")
      out.axes={inline:x,block:y}; out.clip=x === "clip" && y === "clip"
    }
    for (const axis of ["inline","block"]) if (out.axes[axis] === "scroll") { requireThat(out.s[axis].kind === "fixed","finite-scroll-viewport-required"); out.scrollAxes[axis]=true }
    if (kind === "Linear") requireThat(["inline", "block"].includes(p.axis) && ["start", "center", "end"].includes(p.alignment), "unsupported-linear")
    if (n.anchor !== undefined) {
      keys(n.anchor, ["targetId", "edge", "insets"]); keys(n.anchor.insets, ["inline", "block"])
      requireThat(parent?.kind === "Overlay" && n.anchor.targetId === parent.id && EDGES.includes(n.anchor.edge) && (target === "web" || n.anchor.edge === "inline-start"), "unsupported-anchor")
      out.anchor = { inline: finite(n.anchor.insets.inline), block: finite(n.anchor.insets.block), edge:n.anchor.edge }
    }
    requireThat(n.layerOrder === undefined && Array.isArray(n.children) && new Set(n.children).size === n.children.length, "unsupported-children-or-layer-order")
    if (kind === "Leaf") requireThat(!n.children.length && (out.content || Object.values(out.s).every((s) => s.kind !== "hug")), "unsupported-leaf-measurement")
    if (kind === "Box") requireThat(n.children.length <= 1 && (target !== "flutter" || Object.values(out.s).every((s) => s.kind === "fixed")), "unsupported-box")
    for (const axis of ["inline", "block"]) {
      const s = out.s[axis]
      if (s.kind === "fixed") { out.dimensions[axis] = Math.min(Math.max(s.valueLu,s.minLu ?? 0),s.maxLu ?? Infinity); requireThat(out.dimensions[axis] >= out.pad[axis],"fixed-size-smaller-than-padding") }
      if (s.kind === "fraction") requireThat(parent?.kind === "Linear" && parent.p.axis === axis && parent.s[axis].kind === "fixed" && !parent.scrollAxes[axis] && target !== "swiftui" && (target !== "flutter" || Number.isInteger(s.weight)), "unsupported-fraction")
    }
    out.children = n.children.map((child) => visit(byId.get(child), out))
    if (kind === "Linear" && target === "web") {
      const growTotal = out.children.reduce((total, child) => total
        + (child.s[p.axis].kind === "fraction" ? child.s[p.axis].weight : 0), 0)
      requireThat(Number.isFinite(growTotal) && (growTotal === 0 || growTotal >= 1), "web-flex-grow-group-underfills")
    }
    if (kind === "Overlay") {
      requireThat(Array.isArray(p.layerOrder) && p.layerOrder.length === n.children.length && new Set(p.layerOrder).size === n.children.length
        && p.layerOrder.every((s) => n.children.includes(s)) && Object.values(out.s).every((s) => s.kind === "fixed") && !out.pad.inline && !out.pad.block, "unsupported-overlay")
      out.children.sort((a, b) => p.layerOrder.indexOf(a.id) - p.layerOrder.indexOf(b.id))
    }
    if (kind === "UniformGrid") {
      requireThat(Number.isInteger(p.columns) && p.columns > 0 && ["hug-rows", "equal-rows"].includes(p.rowSizing) && out.s.inline.kind === "fixed" && out.children.length > 0, "unsupported-grid")
      out.track = finite((out.dimensions.inline - out.pad.inline - (p.columns - 1) * out.gap) / p.columns)
      out.rows = Math.ceil(out.children.length / p.columns)
      if (target === "web") {
        let allocatedRowBlock = null
        if (p.rowSizing === "equal-rows") {
          requireThat(out.s.block.kind === "fixed","equal-rows-need-finite-block")
          allocatedRowBlock = finite((out.dimensions.block - out.pad.block - (out.rows - 1) * out.gap) / out.rows)
        }
        for (const c of out.children) {
          requireThat((c.s.inline.kind === "fixed" || (c.content && c.s.inline.kind === "hug" && p.rowSizing === "hug-rows"))
            && (c.s.inline.kind !== "fixed" || c.dimensions.inline <= out.track)
            && (allocatedRowBlock === null || c.s.block.kind !== "fixed" || c.dimensions.block <= allocatedRowBlock)
            && (c.s.block.kind === "fixed" || (c.content && c.s.block.kind === "hug" && p.rowSizing === "hug-rows")),"unsupported-grid-child")
        }
      } else {
        out.heights=Array.from({length:out.rows},(_,row)=>Math.max(...out.children.slice(row*p.columns,(row+1)*p.columns).map(c=>finite(c.dimensions.block))))
        if (p.rowSizing === "equal-rows") {
          requireThat(out.s.block.kind === "fixed","equal-rows-need-finite-block")
          out.heights.fill(finite((out.dimensions.block-out.pad.block-(out.rows-1)*out.gap)/out.rows))
        }
        requireThat(out.children.every((c,i)=>c.s.inline.kind === "fixed" && c.dimensions.inline<=out.track && c.dimensions.block<=out.heights[Math.floor(i/p.columns)]),"unsupported-grid-child")
      }
    }
    for (const axis of ["inline","block"]) if (out.s[axis].kind === "hug" && target !== "web") {
      const a=out.children.map(c=>finite(c.dimensions[axis]))
      out.dimensions[axis]=out.pad[axis]+(kind === "Linear" && p.axis === axis ? a.reduce((x,y)=>x+y,0)+Math.max(0,a.length-1)*out.gap
        : kind === "UniformGrid" && axis === "block" ? out.heights.reduce((x,y)=>x+y,0)+(out.rows-1)*out.gap : Math.max(0,...a))
    }
    return out
  }
  const root = visit(roots[0]); requireThat(visited.size === r.nodes.length && (!degraded || dropped === 1), "unreachable-node-or-unaccounted-loss")
  match(l.textProfiles,textProfiles,"text-identity-mismatch")
  return { root, count: visited.size, responsive: r.responsive, receipt: authorization.receipt ? {...authorization.receipt,textProfiles} : null }
}

// A consuming recursive-descent parser for the native expression subset.
class Parser {
  constructor(source, target) { this.source = source; this.target = target; this.offset = 0; this.markers = new Set() }
  ws() { const m = /^\s*/.exec(this.source.slice(this.offset)); this.offset += m[0].length }
  take(pattern) { this.ws(); const m = pattern.exec(this.source.slice(this.offset)); if (!m) bad("unrecognized-syntax-at-" + this.offset); this.offset += m[0].length; return m }
  eat(text) { this.ws(); if (!this.source.startsWith(text, this.offset)) return false; this.offset += text.length; return true }
  need(text) { requireThat(this.eat(text) && (!/[A-Za-z0-9_]$/.test(text) || !/[A-Za-z0-9_]/.test(this.source[this.offset] ?? "")), "expected-" + text + "-at-" + this.offset) }
  end() { this.ws(); requireThat(this.offset === this.source.length, "unconsumed-source-at-" + this.offset) }
  args() {
    this.need("("); const a = {}, pos = []
    if (!this.eat(")")) do {
      const named = (this.target === "compose" ? /^\s*([A-Za-z][A-Za-z0-9]*)\s*=(?!=|>)/ : /^\s*([A-Za-z][A-Za-z0-9]*)\s*:(?![:=])/).exec(this.source.slice(this.offset))
      if (named) { this.offset += named[0].length; requireThat(!Object.hasOwn(a, named[1]), "duplicate-argument"); a[named[1]] = this.expr() }
      else pos.push(this.expr())
      if (this.eat(")")) break
      this.need(",")
    } while (true)
    return { a, pos }
  }
  expr() {
    if (this.eat("[")) { const a = []; if (!this.eat("]")) do { a.push(this.expr()); if (this.eat("]")) break; this.need(",") } while (true); return a }
    this.ws(); let marker = null
    if (this.source.startsWith("//", this.offset)) {
      marker = this.take(/^\/\/ uiir-layout-node:([A-Za-z][A-Za-z0-9._-]*)\r?\n/)[1]
      requireThat(!this.markers.has(marker), "duplicate-marker"); this.markers.add(marker)
    }
    this.ws()
    if (/^[0-9]/.test(this.source.slice(this.offset))) {
      const n = Number(this.take(/^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/)[0]); finite(n)
      if (this.eat(".dp")) return { number: n, unit: "dp" }
      if (this.eat("f")) return { number: n, unit: "f" }
      return n
    }
    const name = this.take(/^\.?[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)*/)[0]
    let e = { name, a: {}, pos: [], mods: [], children: [], marker, called: false }
    this.ws(); if (this.source[this.offset] === "(") { Object.assign(e, this.args()); e.called = true }
    if (this.eat("{")) { requireThat(e.called, "unexpected-block-on-reference"); while (!this.eat("}")) e.children.push(this.expr()) }
    while (this.eat(".")) { const method = this.take(/^[A-Za-z][A-Za-z0-9]*/)[0]; e.mods.push({ name: method, called: true, ...this.args() }) }
    return e
  }
}
function plain(x) { if (record(x) && x.name && !x.called && !Object.keys(x.a).length && !x.pos.length && !x.mods.length && !x.children.length && !x.marker) return x.name; return x }
function call(e, name, values = {}, children = 0, pos = []) {
  requireThat(record(e) && e.name === name && e.called && !e.mods.length && e.children.length === children, "unexpected-call-" + name)
  const actual = Object.fromEntries(Object.entries(e.a).map(([k, v]) => [k, plain(v)]))
  match(actual, values, "arguments-" + name); match(e.pos, pos, "positional-arguments-" + name)
}
function method(m, name, args = {}, pos = []) { requireThat(m?.name === name && m.called, "unexpected-modifier-" + name); match(Object.fromEntries(Object.entries(m.a).map(([k, v]) => [k, plain(v)])), args); match(m.pos.map(plain), pos) }
const dp = (number) => ({ number, unit: "dp" }), weight = (number) => ({ number, unit: "f" })
function children(actual, expected, check) { requireThat(actual.length === expected.length, "child-count-mismatch"); actual.forEach((c, i) => check(c, expected[i])) }
function marker(e, n) { match(e.marker, n.id, "marker-or-order-or-parent-mismatch") }
function anonymous(e) { requireThat(e && !e.marker, "marker-attached-to-wrapper") }
function composeAudit(e, n) {
  marker(e, n)
  const m = e.a.modifier
  requireThat(record(m) && !m.marker && !m.children.length && (m.name === "Modifier" || m.name.startsWith("Modifier.")), "invalid-modifier-chain")
  const mods = m.name === "Modifier" ? [...m.mods] : [{ name: m.name.slice(9), a: m.a, pos: m.pos, called: m.called }, ...m.mods]
  for (const [axis, name, hug] of [["inline", "width", "wrapContentWidth"], ["block", "height", "wrapContentHeight"]]) {
    const s = n.s[axis]
    method(mods.shift(), s.kind === "fixed" ? name : s.kind === "hug" ? hug : "weight", {}, s.kind === "fixed" ? [dp(s.valueLu)] : s.kind === "fraction" ? [weight(s.weight)] : [])
  }
  if (n.clip) method(mods.shift(), "clipToBounds")
  if (["Linear", "Box", "UniformGrid"].includes(n.kind)) method(mods.shift(), "padding", { horizontal: dp(n.pad.inline / 2), vertical: dp(n.pad.block / 2) })
  if (n.anchor) { method(mods.shift(), "align", {}, ["Alignment.TopStart"]); method(mods.shift(), "offset", { x: dp(n.anchor.inline), y: dp(n.anchor.block) }) }
  requireThat(!mods.length, "extra-modifier")
  if (["Linear", "UniformGrid"].includes(n.kind)) {
    const row = n.kind === "Linear" && n.p.axis === "inline", spacing = row ? "horizontalArrangement" : "verticalArrangement", alignment = row ? "verticalAlignment" : "horizontalAlignment"
    const a = n.kind === "UniformGrid" ? "Start" : (row ? { start: "Top", center: "CenterVertically", end: "Bottom" } : { start: "Start", center: "CenterHorizontally", end: "End" })[n.p.alignment]
    call(e.a[spacing], "Arrangement.spacedBy", {}, 0, [dp(n.gap)])
    call(e, row ? "Row" : "Column", { modifier: m, [spacing]: e.a[spacing], [alignment]: "Alignment." + a }, e.children.length)
  } else call(e, "Box", { modifier: m, contentAlignment: "Alignment.TopStart" }, e.children.length)
  if (n.kind !== "UniformGrid") return children(e.children, n.children, composeAudit)
  requireThat(e.children.length === n.rows, "grid-row-count")
  e.children.forEach((row, ri) => {
    anonymous(row); call(row.a.modifier, "Modifier.fillMaxWidth"); call(row.a.horizontalArrangement, "Arrangement.spacedBy", {}, 0, [dp(n.gap)])
    call(row, "Row", { modifier: row.a.modifier, horizontalArrangement: row.a.horizontalArrangement, verticalAlignment: "Alignment.Top" }, n.p.columns)
    row.children.forEach((cell, ci) => {
      anonymous(cell); const cm = cell.a.modifier
      requireThat(cm?.name === "Modifier.weight" && !cm.marker && !cm.children.length && cm.mods.length === 1, "grid-zero-min-equal-weight")
      match(cm.a, {}); match(cm.pos, [weight(1)]); method(cm.mods[0], "height", {}, [dp(n.heights[ri])])
      const c = n.children[ri * n.p.columns + ci]
      call(cell, "Box", { modifier: cm, contentAlignment: "Alignment.TopStart" }, c ? 1 : 0)
      if (c) composeAudit(cell.children[0], c)
    })
  })
}
function swiftAudit(e, n, cellSize = null) {
  marker(e, n)
  const mods = [...e.mods]
  if (cellSize) method(mods.pop(), "frame", { width: cellSize[0], height: cellSize[1], alignment: ".topLeading" })
  if (["Linear", "Box", "UniformGrid"].includes(n.kind)) {
    method(mods.shift(), "padding", {}, [".horizontal", n.pad.inline / 2]); method(mods.shift(), "padding", {}, [".vertical", n.pad.block / 2])
  }
  const dims = Object.fromEntries([["inline", "width"], ["block", "height"]].filter(([axis]) => n.s[axis].kind === "fixed").map(([axis, k]) => [k, n.s[axis].valueLu]))
  if (Object.keys(dims).length) method(mods.shift(), "frame", { ...dims, alignment: ".topLeading" })
  if (n.clip) method(mods.shift(), "clipped")
  if (n.anchor) method(mods.shift(), "offset", { x: n.anchor.inline, y: n.anchor.block })
  requireThat(!mods.length, "extra-swift-modifier")
  const base = { ...e, mods: [] }
  if (n.kind === "Leaf") { requireThat(!e.called, "unexpected-leaf-call"); match({ ...base, marker: null }, { name: "Color.clear", a: {}, pos: [], children: [], mods: [], marker: null, called: false }) }
  else if (n.kind === "Linear") call(base, n.p.axis === "inline" ? "HStack" : "VStack", { alignment: (n.p.axis === "inline" ? { start: ".top", center: ".center", end: ".bottom" } : { start: ".leading", center: ".center", end: ".trailing" })[n.p.alignment], spacing: n.gap }, e.children.length)
  else if (n.kind === "UniformGrid") call(base, "VStack", { alignment: ".leading", spacing: n.gap }, n.rows)
  else call(base, "ZStack", { alignment: ".topLeading" }, e.children.length)
  if (n.kind !== "UniformGrid") return children(e.children, n.children, swiftAudit)
  e.children.forEach((row, ri) => {
    anonymous(row); call(row, "HStack", { alignment: ".top", spacing: n.gap }, n.p.columns)
    row.children.forEach((cell, ci) => {
      const c = n.children[ri * n.p.columns + ci]
      if (c) swiftAudit(cell, c, [n.track, n.heights[ri]])
      else { anonymous(cell); requireThat(cell.mods.length === 1 && !cell.called, "invalid-empty-cell"); method(cell.mods[0], "frame", { width: n.track, height: n.heights[ri], alignment: ".topLeading" }); match({ ...cell, mods: [] }, { name: "Color.clear", a: {}, pos: [], children: [], mods: [], marker: null, called: false }) }
    })
  })
}
function flutterAudit(e, n) {
  marker(e, n)
  const unwrap = (name, params = {}) => { call(e, name, { ...params, child: e.a.child }); e = e.a.child; anonymous(e) }
  const fraction = Object.values(n.s).find((s) => s.kind === "fraction")
  if (fraction) unwrap("Expanded", { flex: fraction.weight })
  const dims = Object.fromEntries([["inline", "width"], ["block", "height"]].filter(([axis]) => n.s[axis].kind === "fixed").map(([axis, k]) => [k, n.s[axis].valueLu]))
  if (Object.keys(dims).length) unwrap("SizedBox", dims)
  if (n.clip) unwrap("ClipRect")
  if (["Linear", "Box", "UniformGrid"].includes(n.kind)) {
    call(e.a.padding, "EdgeInsets.symmetric", { horizontal: n.pad.inline / 2, vertical: n.pad.block / 2 }); unwrap("Padding", { padding: e.a.padding })
  }
  if (n.kind === "Leaf") return call(e, "SizedBox.shrink")
  if (["Linear", "UniformGrid"].includes(n.kind)) {
    const grid = n.kind === "UniformGrid", row = !grid && n.p.axis === "inline"
    const a = e.a.children
    requireThat(Array.isArray(a), "children-list-required")
    call(e, row ? "Row" : "Column", { mainAxisSize: "MainAxisSize." + (grid || n.s[n.p.axis].kind === "hug" ? "min" : "max"), crossAxisAlignment: "CrossAxisAlignment." + (grid ? "start" : n.p.alignment), spacing: n.gap, children: a })
    if (!grid) return children(a, n.children, flutterAudit)
    requireThat(a.length === n.rows, "grid-row-count")
    a.forEach((rowNode, ri) => {
      anonymous(rowNode); const cells = rowNode.a.children
      requireThat(Array.isArray(cells) && cells.length === n.p.columns, "grid-cell-count")
      call(rowNode, "Row", { mainAxisSize: "MainAxisSize.max", crossAxisAlignment: "CrossAxisAlignment.start", spacing: n.gap, children: cells })
      cells.forEach((cell, ci) => {
        e = cell; anonymous(e); unwrap("Expanded", { flex: 1 }); unwrap("SizedBox", { height: n.heights[ri] })
        call(e, "Align", { alignment: "Alignment.topLeft", child: e.a.child }); e = e.a.child
        const c = n.children[ri * n.p.columns + ci]
        if (c) flutterAudit(e, c); else { anonymous(e); call(e, "SizedBox.shrink") }
      })
    })
  } else {
    const a = e.a.children; requireThat(Array.isArray(a), "children-list-required")
    call(e, "Stack", { alignment: "Alignment.topLeft", fit: "StackFit.loose", clipBehavior: "Clip.none", children: a })
    children(a, n.children, (positioned, c) => {
      anonymous(positioned); call(positioned, "Positioned", { left: c.anchor?.inline ?? 0, top: c.anchor?.block ?? 0, child: positioned.a.child }); flutterAudit(positioned.a.child, c)
    })
  }
}
const NUM = "(?:0|[1-9]\\d*)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?"
function cssValue(key, text) {
  if (["width", "height"].includes(key) && ["max-content","fit-content"].includes(text)) return text
  if (["width", "height", "min-width", "min-height", "max-width", "max-height", "gap", "left", "right", "top", "bottom", "font-size", "line-height", "letter-spacing"].includes(key)) {
    requireThat(new RegExp("^" + NUM + "px$").test(text), "unsupported-css-length"); return finite(Number(text.slice(0, -2)))
  }
  if (key === "padding") { const m = new RegExp("^(" + NUM + ")px (" + NUM + ")px$").exec(text); requireThat(m, "unsupported-css-padding"); return [finite(Number(m[1])), finite(Number(m[2]))] }
  if (key === "flex") { const m = new RegExp("^(" + NUM + ") (" + NUM + ") (" + NUM + ")px$").exec(text); requireThat(m, "unsupported-css-flex"); return m.slice(1).map((n) => finite(Number(n))) }
  if (key === "grid-template-columns" || key === "grid-template-rows") {
    const m = /^repeat\(([1-9]\d*),minmax\(0,1fr\)\)$/.exec(text); requireThat(m, "grid-requires-zero-min-equal-tracks"); return Number(m[1])
  }
  const enums = { "box-sizing": ["border-box"], "flex-shrink": ["0"], "overflow-x": ["clip", "visible", "scroll"], "overflow-y": ["clip", "visible", "scroll"], direction:["ltr"], "writing-mode":["horizontal-tb"],
    "font-family":["Arial","sans-serif","serif","monospace"], "font-weight":["100","200","300","400","500","600","700","800","900"], "white-space":["normal","pre-wrap","break-spaces"], "overflow-wrap":["normal","break-word","anywhere"], display: ["flex", "grid"], "flex-direction": ["row", "column"], "flex-wrap": ["nowrap"], "align-items": ["start", "center", "end"], "align-content": ["start"], "grid-auto-rows": ["max-content"], position: ["relative", "absolute"] }
  if (key === "z-index") { requireThat(/^\d+$/.test(text), "invalid-z-index"); return Number(text) }
  requireThat(Object.hasOwn(enums, key) && enums[key].includes(text), "unknown-css-property-or-value"); return text
}
function htmlDecode(text) {
  requireThat(!/[<>]/.test(text), "unescaped-html")
  return text.replace(/&(?:amp|lt|gt|quot|#39|#10|#13|#9);|&/g, entity => {
    const decoded = {"&amp;":"&", "&lt;":"<", "&gt;":">", "&quot;":'"', "&#39;":"'", "&#10;":"\n", "&#13;":"\r", "&#9;":"\t"}[entity]
    requireThat(decoded !== undefined, "unknown-html-entity"); return decoded
  })
}
function parseWeb(p) {
  p.need("<div"); const attrs = {}
  while (true) {
    const space = /^[\t\n\f\r ]*/.exec(p.source.slice(p.offset))[0]
    p.offset += space.length
    if (p.source[p.offset] === ">") { p.offset++; break }
    requireThat(space.length > 0, "html-attribute-whitespace-required")
    const key = p.take(/^[a-z][a-z0-9-]*/)[0]
    requireThat(["data-uiir-layout-node", "data-uiir-layout-variant", "data-uiir-layout-path", "data-uiir-layout-contract", "style"].includes(key) && !Object.hasOwn(attrs, key), "unknown-or-duplicate-html-attribute")
    p.need("="); attrs[key] = htmlDecode(p.take(/^"[^"<>\r\n]*"/)[0].slice(1,-1))
  }
  const marker = attrs["data-uiir-layout-node"]
  requireThat(id(marker) && !p.markers.has(marker) && typeof attrs.style === "string", "missing-or-duplicate-web-marker")
  p.markers.add(marker)
  const css = {}
  for (const rule of attrs.style.split(";")) {
    const m = /^([a-z-]+):(.+)$/.exec(rule); requireThat(m, "invalid-css-rule")
    requireThat(!Object.hasOwn(css,m[1]),"duplicate-css-property")
    const v = cssValue(m[1], m[2]); css[m[1]]=[v]
  }
  const children = []; let text = ""
  while (!p.source.startsWith("</div>",p.offset)) {
    if (p.source.startsWith("<div",p.offset)) children.push(parseWeb(p))
    else {
      const next=p.source.indexOf("<",p.offset)
      requireThat(next>p.offset,"invalid-web-content")
      const raw=p.source.slice(p.offset,next)
      requireThat(!raw.includes("\r"),"raw-html-carriage-return")
      text+=htmlDecode(raw); p.offset=next
    }
  }
  p.offset += 6
  return { attrs, css, marker, children, text }
}
function webAudit(e, n, selected = null, layer = null, receipt = null) {
  marker(e, n)
  const attrs = { "data-uiir-layout-node": n.id, style: e.attrs.style }
  if (selected) Object.assign(attrs, { "data-uiir-layout-variant": selected.variantId, "data-uiir-layout-path": selected.path })
  if (receipt) { requireThat(typeof e.attrs["data-uiir-layout-contract"] === "string", "missing-source-contract"); match(JSON.parse(e.attrs["data-uiir-layout-contract"]), receipt, "source-contract-mismatch"); attrs["data-uiir-layout-contract"] = e.attrs["data-uiir-layout-contract"] }
  match(e.attrs, attrs, "selection-or-attribute-mismatch")
  const css = { "box-sizing": ["border-box"], direction:["ltr"], "writing-mode":["horizontal-tb"], "overflow-x":[n.axes.inline], "overflow-y":[n.axes.block] }
  match(e.text,n.content?.text ?? "","leaf-text-mismatch")
  if (n.content) {
    const t=n.content.typography
    Object.assign(css,{"font-family":[t.fontFamily],"font-size":[t.fontSizeLu],"line-height":[t.lineHeightLu],"font-weight":[String(t.fontWeight)],"letter-spacing":[t.letterSpacingLu],"white-space":[t.whiteSpace],"overflow-wrap":[t.overflowWrap]})
  }
  for (const [axis, name] of [["inline", "width"], ["block", "height"]]) {
    const s = n.s[axis]
    css["min-"+name]=[s.minLu ?? 0]
    if (s.maxLu !== undefined) css["max-"+name]=[s.maxLu]
    if (s.kind === "fraction") css.flex = [[s.weight, 1, 0]]
    else css[name] = [s.kind === "fixed" ? s.valueLu : axis === "inline" && n.content ? "fit-content" : "max-content"]
  }
  if (!Object.values(n.s).some((s) => s.kind === "fraction")) css["flex-shrink"] = ["0"]
  if (n.pad.inline || n.pad.block || ["Linear", "Box", "UniformGrid"].includes(n.kind)) css.padding = [[n.pad.block / 2, n.pad.inline / 2]]
  if (n.kind === "Linear") Object.assign(css, { display: ["flex"], "flex-direction": [n.p.axis === "inline" ? "row" : "column"], "flex-wrap": ["nowrap"], gap: [n.gap], "align-items": [n.p.alignment] })
  if (n.kind === "UniformGrid") {
    Object.assign(css, { display: ["grid"], "grid-template-columns": [n.p.columns], gap: [n.gap], "align-items": ["start"], "align-content": ["start"] })
    css[n.p.rowSizing === "hug-rows" ? "grid-auto-rows" : "grid-template-rows"] = [n.p.rowSizing === "hug-rows" ? "max-content" : n.rows]
  }
  if (layer !== null) {
    const sides={"inline-start":["left","top"],"inline-end":["right","top"],"block-start":["left","top"],"block-end":["left","bottom"],
      "block-start-inline-start":["left","top"],"block-start-inline-end":["right","top"],"block-end-inline-start":["left","bottom"],"block-end-inline-end":["right","bottom"]}
    const [x,y]=sides[n.anchor?.edge ?? "inline-start"]
    Object.assign(css,{position:["absolute"],[x]:[n.anchor?.inline ?? 0],[y]:[n.anchor?.block ?? 0],"z-index":[layer]})
  } else if (["Overlay","Box"].includes(n.kind)) css.position=["relative"]
  match(e.css, css, "css-parameter-mismatch")
  children(e.children, n.children, (c, expected) => webAudit(c, expected, null, n.kind === "Overlay" ? n.children.indexOf(expected) : null))
}
function responsiveAudit(p, responsive, input) {
  if (responsive === undefined) { requireThat(input.lowering.variantId === null, "unexpected-variant"); return null }
  keys(responsive, ["variants"])
  const vs = responsive.variants, width = input.environment?.viewportLu?.inline
  requireThat(Array.isArray(vs) && vs.length > 0 && Number.isFinite(width) && width >= 0, "responsive-environment-required")
  const ids = new Set()
  vs.forEach((v, i) => {
    keys(v, ["id", "minInlineLu", "maxInlineLu", "inclusiveMax"])
    requireThat(id(v.id) && !ids.has(v.id) && finite(v.minInlineLu) < finite(v.maxInlineLu)
      && v.minInlineLu === (i ? vs[i - 1].maxInlineLu : 0)
      && (v.inclusiveMax === undefined || typeof v.inclusiveMax === "boolean") && (i === vs.length - 1 || v.inclusiveMax !== true), "invalid-responsive-partition")
    ids.add(v.id)
  })
  const index = vs.findIndex((v) => width >= v.minInlineLu && (width < v.maxInlineLu || (v.inclusiveMax === true && width === v.maxInlineLu)))
  requireThat(index >= 0, "responsive-environment-outside-domain")
  const target = input.target, keyword = { web: "const", compose: "val", swiftui: "let", flutter: "final double" }[target]
  const number = () => finite(Number(p.take(new RegExp("^" + NUM))[0]))
  const string = () => JSON.parse(p.take(/^"[^"\\\r\n]*"/)[0])
  if (target === "web") p.need("<script>")
  p.need(keyword); p.need("uiirLayoutInline"); p.need("="); match(number(), width, "responsive-width-mismatch"); p.need(";")
  for (const [name, branch] of [["uiirLayoutVariant", (v) => v.id], ["uiirLayoutPath", (_, i) => "responsive.variants." + i]]) {
    p.need(target === "flutter" ? "final String?" : keyword); p.need(name)
    if (["compose", "swiftui"].includes(target)) { p.need(":"); p.need("String?") }
    p.need("=")
    if (target === "compose") { p.need("when"); p.need("{") }
    vs.forEach((v, i) => {
      p.need("uiirLayoutInline"); p.need(">="); match(number(), v.minInlineLu, "responsive-min-mismatch"); p.need("&&")
      p.need("uiirLayoutInline"); const op = p.take(/^(?:<=|<)/)[0]
      match(op, v.inclusiveMax === true ? "<=" : "<", "responsive-boundary-operator-mismatch"); match(number(), v.maxInlineLu, "responsive-max-mismatch")
      p.need(target === "compose" ? "->" : "?"); match(string(), branch(v, i), "responsive-branch-mismatch"); p.need(target === "compose" ? ";" : ":")
    })
    if (target === "compose") { p.need("else"); p.need("->") }
    p.need(target === "swiftui" ? "nil" : "null")
    if (target === "compose") p.need("}")
    p.need(";")
  }
  if (target === "web") p.need("</script>")
  else {
    const m = p.take(/^\/\/ uiir-layout-variant:([A-Za-z][A-Za-z0-9._-]*) path:(responsive\.variants\.\d+)\r?\n/)
    match([m[1], m[2]], [vs[index].id, "responsive.variants." + index], "selection-comment-mismatch")
  }
  match(input.lowering.variantId, vs[index].id, "selected-variant-mismatch")
  return { variantId: vs[index].id, path: "responsive.variants." + index }
}
export function auditLayoutArtifact(input) {
  try {
    requireThat(record(input) && input.lowering?.status === "pass" && input.lowering.target === input.target && typeof input.lowering.source === "string", "missing-or-invalid-lowering")
    const expected = expectations(input), p = new Parser(input.lowering.source, input.target)
    if (expected.receipt && input.target !== "web") match(JSON.parse(p.take(/^\/\/ uiir-layout-contract:([^\r\n]+)\r?\n/)[1]), expected.receipt, "source-contract-mismatch")
    const selected = responsiveAudit(p, expected.responsive, input)
    if (input.target === "web") webAudit(parseWeb(p), expected.root, selected, null, expected.receipt)
    else ({ compose: composeAudit, swiftui: swiftAudit, flutter: flutterAudit })[input.target](p.expr(), expected.root)
    p.end(); requireThat(p.markers.size === expected.count, "marker-count-mismatch")
    return { status: "pass" }
  } catch (error) { return { status: "violated", issues: [error.message] } }
}
