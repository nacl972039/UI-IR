import { createHash } from "node:crypto"
import { deriveLayoutObligations } from "./layout-semantics.js"
// Restricted static layout and controlled-text source excerpts. No runtime evidence is implied.
const TARGETS = new Set(["web", "compose", "swiftui", "flutter"])
const fail = (reason) => { throw new Error(reason) }
const number = (value) => Number.isFinite(value) && value >= 0 ? value : fail("nonnegative-finite-number-required")
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
function keys(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).some((key) => !allowed.includes(key))) fail("unsupported-fields")
}
function value(field) {
  keys(field, ["state", "value", "evidence", "ambiguityGroupId"])
  if (!["explicit", "inferred"].includes(field.state) || field.value === undefined
    || (field.state === "inferred" && (!Array.isArray(field.evidence) || !field.evidence.length))) fail("authoritative-field-required")
  return field.value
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

// Pure pre-lowering seam for a future Me probe. No artifact, viewport, geometry, or measurements are produced.
// Digests: UTF-8 JSON.stringify(text), and UTF-8 JSON.stringify(TEXT_STYLE.map(k => typography[k])).
export function describeLayoutTextContent(node) {
  try {
    if (!node || typeof node.nodeId !== "string" || !/^[A-Za-z][A-Za-z0-9._-]*$/.test(node.nodeId)) fail("invalid-text-node-id")
    const primitive=value(node.primitive); keys(primitive,["kind"])
    if (primitive.kind !== "Leaf") fail("text-leaf-required")
    const content=checkedText(node.content,"web","Leaf",value)
    if (!content) return immutable({status:"unavailable",reason:"text-content-absent"})
    return immutable(structuredClone({status:"available",content,...textIdentity(node.nodeId,content)}))
  } catch (error) { return immutable({status:"unsupported",reason:error.message}) }
}
function policy(field, target) {
  const p = value(field)
  const payload = p.kind === "fixed" ? ["valueLu"] : p.kind === "fraction" ? ["weight"] : []
  keys(p,["kind",...payload,"minLu","maxLu"])
  if (!["fixed","fraction","fill","hug"].includes(p.kind)) fail("unsupported-size-policy")
  if (p.minLu !== undefined) number(p.minLu)
  if (p.maxLu !== undefined) number(p.maxLu)
  if (p.minLu !== undefined && p.maxLu !== undefined && p.minLu > p.maxLu) fail("invalid-size-bounds")
  if (target !== "web" && (p.minLu !== undefined || p.maxLu !== undefined)) fail("native-size-bounds-not-certified")
  if (p.kind === "fixed") number(p.valueLu)
  if (p.kind === "fraction" && !(number(p.weight)>0)) fail("positive-weight-required")
  return p.kind === "fill" ? {...p,kind:"fraction",weight:1} : p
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
      const approvals = decisions.filter(e => e.status === "degraded"), first = approvals[0]
      demand(composite && approvals.length === losses.length && approvals.every(e => e.losses.length === 1
        && equal(e.losses[0],first.losses[0]) && equal([...e.obligations].sort(),[...first.obligations].sort())
        && equal([...e.degradedObligations].sort(),[...first.degradedObligations].sort())), "ambiguous-repeated-gap-approval")
    }
    demand(!decisions.some(e => e.status === "supported" && e.obligations.includes("gap")), "conflicting-gap-rules")
    demand(![...constraints.candidate, ...constraints.nodes.flatMap(n => n.constraints)].some(c => c.kind === "gap"), "explicit-gap-degradation-conflict")
  }
  const originalObligations = union(decisions.map(e => e.obligations))
  const obligations = union(decisions.map(e => e.status === "degraded" ? e.degradedObligations : e.obligations))
  const required = union([deriveLayoutObligations({candidates:[input.representative]},input.representative.candidateId,input.environment).map(o => o.kind)])
  // Only a fixed old Linear with empty fixed/weighted leaves may use the four-name legacy contract.
  const legacyRoot = input.representative.nodes.find(n => n.parentId == null)
  const legacyLinear = legacyRoot?.primitive?.value?.kind === "Linear"
    && ["inline","block"].every(axis => legacyRoot.size?.[axis]?.value?.kind === "fixed")
    && input.representative.nodes.every(n => n === legacyRoot || (n.primitive?.value?.kind === "Leaf"
      && ["inline","block"].every(axis => ["fixed","fill","fraction"].includes(n.size?.[axis]?.value?.kind))))
  const legacy = legacyLinear && !composite && equal([...d.obligations].sort(), ["alignment","gap","ordered","size-policy"])
    && !constraints.candidate.length && !constraints.nodes.some(n => n.constraints.length)
    && input.representative.nodes.every(n => n.content === undefined && !Object.values(n.size ?? {}).some(s => s?.value?.minLu !== undefined || s?.value?.maxLu !== undefined)
      && (!n.overflow || (n.overflow.inline?.value === n.overflow.block?.value && ["clip","visible"].includes(n.overflow.inline?.value)))
      && n.anchor === undefined)
  const needs = required.filter(o => !legacy || !["overlap","overflow","containment"].includes(o))
  demand(needs.every(o => originalObligations.includes(o)) && needs.filter(o => !(degraded && o === "gap")).every(o => obligations.includes(o)), "missing-required-obligations")
  return immutable(structuredClone({ losses, cumulativeLosses, originalObligations, obligations,
    degradedObligations: degraded ? obligations : null, constraints,
    receipt: legacy ? null : { declaration:d, constraints } }))
}

function authorization(input) {
  if (!TARGETS.has(input.target)) fail("unknown-target")
  return contractDecision(input, checkedConstraints(input.representative))
}
function selection(representative, environment) {
  if (representative.responsive === undefined) return null
  keys(representative.responsive, ["variants"])
  const variants = representative.responsive.variants
  if (!Array.isArray(variants) || !variants.length || !Number.isFinite(environment?.viewportLu?.inline)) fail("responsive-environment-required")
  const ids = new Set()
  let previous = null
  for (const [index, v] of variants.entries()) {
    keys(v, ["id", "minInlineLu", "maxInlineLu", "inclusiveMax"])
    if (typeof v.id !== "string" || !/^[A-Za-z][A-Za-z0-9._-]*$/.test(v.id) || ids.has(v.id)
      || (v.inclusiveMax !== undefined && typeof v.inclusiveMax !== "boolean")
      || number(v.maxInlineLu) <= number(v.minInlineLu)) fail("invalid-responsive-interval")
    if ((index === 0 && v.minInlineLu !== 0)
      || (previous && (previous.maxInlineLu !== v.minInlineLu || previous.inclusiveMax === true))
      || (index < variants.length - 1 && v.inclusiveMax === true)) fail("responsive-intervals-not-a-partition")
    previous = v
    ids.add(v.id)
  }
  const matches = variants.map((v, index) => ({ v, index })).filter(({ v }) =>
    environment.viewportLu.inline >= v.minInlineLu && (environment.viewportLu.inline < v.maxInlineLu
      || (v.inclusiveMax === true && environment.viewportLu.inline === v.maxInlineLu)))
  if (matches.length !== 1) fail("responsive-selection-not-unique")
  return { variantId: matches[0].v.id, path: "responsive.variants." + matches[0].index,
    inline: environment.viewportLu.inline, variants }
}
function plan(input) {
  const { representative: r, target } = input
  if (!r || !Array.isArray(r.nodes) || !r.nodes.length) fail("unsupported-layout")
  keys(r, ["candidateId", "constraints", "nodes", "responsive"])
  if (typeof r.candidateId !== "string" || !r.candidateId) fail("unsupported-layout")
  const authorizationResult = authorization(input), selected = selection(r, input.environment)
  const { losses, obligations, degradedObligations } = authorizationResult
  const byId = new Map(), visited = new Set(), textProfiles = []
  for (const n of r.nodes) {
    keys(n, ["nodeId", "parentId", "primitive", "children", "size", "gap", "padding", "overflow", "anchor", "layerOrder", "constraints", "content"])
    if (typeof n.nodeId !== "string" || !/^[A-Za-z][A-Za-z0-9._-]*$/.test(n.nodeId) || byId.has(n.nodeId)
      || (n.parentId !== undefined && n.parentId !== null && (typeof n.parentId !== "string" || !n.parentId))) fail("invalid-node")
    byId.set(n.nodeId, n)
  }
  const roots = r.nodes.filter((n) => !n.parentId)
  if (roots.length !== 1) fail("single-root-required")
  function visit(n, parent = null) {
    if (!n || visited.has(n.nodeId) || (parent && n.parentId !== parent.id)) fail("invalid-hierarchy")
    visited.add(n.nodeId)
    const p = value(n.primitive)
    const allowed = { Leaf: ["kind"], Box: ["kind"], Linear: ["kind", "axis", "alignment"],
      Overlay: ["kind", "layerOrder"], UniformGrid: ["kind", "columns", "rowSizing"] }
    if (typeof p.kind !== "string" || !Object.hasOwn(allowed,p.kind)) fail("unsupported-primitive")
    keys(p, allowed[p.kind])
    keys(n.size, ["inline", "block"])
    const s = { inline: policy(n.size.inline, target), block: policy(n.size.block, target) }
    if (!["Linear", "UniformGrid", "Box"].includes(p.kind) && n.padding !== undefined) fail("unsupported-padding-context")
    const out = { id: n.nodeId, kind: p.kind, p, s, children: [], pad: { inline: 0, block: 0 }, gap: 0,
      overflow: "visible", axes: {inline:"visible",block:"visible"}, scrollAxes: {...parent?.scrollAxes},
      content: checkedText(n.content,target,p.kind,value), anchor: null, dimensions: {} }
    if (out.content) textProfiles.push(textIdentity(out.id,out.content))
    if (n.padding) {
      out.pad = value(n.padding); keys(out.pad, ["inline", "block"])
      number(out.pad.inline); number(out.pad.block)
    } else if (["Linear", "UniformGrid", "Box"].includes(p.kind)) fail("padding-required")
    if (["Linear", "UniformGrid"].includes(p.kind)) out.gap = number(value(n.gap))
    else if (n.gap !== undefined) fail("unexpected-gap")
    if (losses.length && p.kind === "Linear") out.gap = 0
    if (p.kind !== "Leaf" || n.overflow !== undefined) {
      keys(n.overflow, ["inline", "block"])
      const x = value(n.overflow.inline), y = value(n.overflow.block)
      if (![x,y].every(v => ["clip","visible","scroll"].includes(v)) || (target !== "web" && (x !== y || x === "scroll"))) fail("unsupported-overflow")
      out.axes = {inline:x,block:y}; out.overflow = x === y ? x : null
    }
    for (const axis of ["inline","block"]) if (out.axes[axis] === "scroll") {
      if (s[axis].kind !== "fixed") fail("scroll-viewport-needs-finite-axis")
      out.scrollAxes[axis] = true
    }
    if (p.kind === "Linear" && (!["inline", "block"].includes(p.axis) || !["start", "center", "end"].includes(p.alignment))) fail("unsupported-linear-alignment")
    if (n.anchor !== undefined) {
      keys(n.anchor, ["targetId", "edge", "insets"])
      if (parent?.kind !== "Overlay" || n.anchor.targetId !== parent.id || !EDGES.includes(n.anchor.edge) || (target !== "web" && n.anchor.edge !== "inline-start")) fail("unsupported-anchor")
      keys(n.anchor.insets, ["inline", "block"])
      out.anchor = { inline: number(n.anchor.insets.inline), block: number(n.anchor.insets.block), edge:n.anchor.edge }
    }
    if (n.layerOrder !== undefined) fail("use-primitive-layer-order")
    if (!Array.isArray(n.children)) fail("children-required")
    if (p.kind === "Leaf" && (n.children.length || (!out.content && Object.values(s).some((x) => x.kind === "hug")))) fail("leaf-content-or-measurement-required")
    if (p.kind === "Box" && n.children.length > 1) fail("box-single-child-only")
    for (const axis of ["inline", "block"]) {
      const size = s[axis]
      if (size.kind === "fixed") {
        if (Math.min(Math.max(size.valueLu,size.minLu ?? 0),size.maxLu ?? Infinity) < out.pad[axis]) fail("fixed-size-smaller-than-padding")
        out.dimensions[axis] = Math.min(Math.max(size.valueLu,size.minLu ?? 0),size.maxLu ?? Infinity)
      }
      if (size.kind === "fraction" && (parent?.kind !== "Linear" || parent.p.axis !== axis
        || parent.s[axis].kind !== "fixed" || parent.scrollAxes[axis] || target === "swiftui" || (target === "flutter" && !Number.isInteger(size.weight)))) fail("unsupported-fraction-context")
    }
    // Fraction allocates finite remaining space; controlled Web text may coexist with that allocation.
    if (target === "flutter" && p.kind === "Box" && Object.values(s).some((x) => x.kind !== "fixed")) fail("flutter-box-finite-axes-required")
    out.children = n.children.map((id) => visit(byId.get(id), out))
    if (p.kind === "Linear" && target === "web") {
      const growTotal = out.children.reduce((total, child) => total
        + (child.s[p.axis].kind === "fraction" ? child.s[p.axis].weight : 0), 0)
      if (!Number.isFinite(growTotal) || (growTotal > 0 && growTotal < 1)) fail("web-flex-grow-group-underfills")
    }
    if (p.kind === "Overlay") {
      if (!Array.isArray(p.layerOrder) || new Set(p.layerOrder).size !== n.children.length
        || !same([...p.layerOrder].sort(), [...n.children].sort())
        || Object.values(s).some((x) => x.kind !== "fixed") || out.pad.inline || out.pad.block) fail("unsupported-overlay-context")
      out.children.sort((a, b) => p.layerOrder.indexOf(a.id) - p.layerOrder.indexOf(b.id))
    }
    if (p.kind === "UniformGrid") {
      if (!Number.isInteger(p.columns) || p.columns <= 0 || !["hug-rows", "equal-rows"].includes(p.rowSizing)
        || s.inline.kind !== "fixed" || !out.children.length) fail("unsupported-grid-context")
      out.track = (out.dimensions.inline - out.pad.inline - (p.columns - 1) * out.gap) / p.columns
      number(out.track)
      out.rows = Math.ceil(out.children.length / p.columns)
      if (target === "web") {
        let equalRowHeight = null
        if (p.rowSizing === "equal-rows") {
          if (s.block.kind !== "fixed") fail("equal-rows-finite-block-required")
          equalRowHeight = number((out.dimensions.block - out.pad.block - (out.rows - 1) * out.gap) / out.rows)
        }
        if (out.children.some(c => (c.s.inline.kind !== "fixed" && !(c.content && c.s.inline.kind === "hug" && p.rowSizing === "hug-rows"))
          || (c.s.inline.kind === "fixed" && c.dimensions.inline > out.track)
          || (equalRowHeight !== null && c.s.block.kind === "fixed" && c.dimensions.block > equalRowHeight)
          || (c.s.block.kind !== "fixed" && !(c.content && c.s.block.kind === "hug" && p.rowSizing === "hug-rows")))) fail("unsupported-grid-cell")
      } else {
        out.heights = Array.from({length:out.rows},(_,row) => Math.max(0,...out.children.slice(row*p.columns,(row+1)*p.columns).map(c => number(c.dimensions.block))))
        if (p.rowSizing === "equal-rows") {
          if (s.block.kind !== "fixed") fail("equal-rows-finite-block-required")
          out.heights.fill(number((out.dimensions.block-out.pad.block-(out.rows-1)*out.gap)/out.rows))
        }
        if (out.children.some((c,i) => c.s.inline.kind !== "fixed" || c.dimensions.inline>out.track || c.dimensions.block>out.heights[Math.floor(i/p.columns)])) fail("unsupported-grid-cell")
      }
    }
    // Web intrinsic sizes stay symbolic. Only Native's previously certified fixed-child subset computes extents.
    for (const axis of ["inline","block"]) if (s[axis].kind === "hug" && target !== "web") {
      const extents=out.children.map(c => number(c.dimensions[axis]))
      out.dimensions[axis]=out.pad[axis]+(p.kind === "Linear" && p.axis === axis
        ? extents.reduce((a,b)=>a+b,0)+Math.max(0,extents.length-1)*out.gap
        : p.kind === "UniformGrid" && axis === "block" ? out.heights.reduce((a,b)=>a+b,0)+(out.rows-1)*out.gap : Math.max(0,...extents))
    }
    return out
  }
  const root = visit(roots[0])
  if (visited.size !== r.nodes.length) fail("unreachable-node")
  return { root, selected, textProfiles: immutable(textProfiles), ...authorizationResult }
}
const q = (x) => JSON.stringify(x)
const htmlText = x => x.replace(/[&<>"'\r\n\t]/g,c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;","\r":"&#13;","\n":"&#10;","\t":"&#9;"})[c])
const htmlAttribute = (x) => '"' + x.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + '"'
const num = (x) => String(Object.is(x, -0) ? 0 : x)
const align = (a, start, center, end) => ({ start, center, end })[a]
function web(n, selected = null, layer = null, receipt = null) {
  const css = ["box-sizing:border-box", "direction:ltr", "writing-mode:horizontal-tb"]
  for (const [axis, name] of [["inline", "width"], ["block", "height"]]) {
    const p = n.s[axis]
    css.push("min-"+name+":"+num(p.minLu ?? 0)+"px")
    if (p.maxLu !== undefined) css.push("max-"+name+":"+num(p.maxLu)+"px")
    if (p.kind === "fixed") css.push(name + ":" + num(p.valueLu) + "px")
    else if (p.kind === "hug") css.push(name + (axis === "inline" && n.content ? ":fit-content" : ":max-content"))
    else css.push("flex:" + num(p.weight) + " 1 0px")
  }
  if (!Object.values(n.s).some((p) => p.kind === "fraction")) css.push("flex-shrink:0")
  // Authored policies are preserved. CSS computed overflow couples scroll with visible/clip on the other axis.
  css.push("overflow-x:"+n.axes.inline,"overflow-y:"+n.axes.block)
  if (n.content) {
    const t=n.content.typography
    css.push("font-family:"+t.fontFamily,"font-size:"+num(t.fontSizeLu)+"px","line-height:"+num(t.lineHeightLu)+"px",
      "font-weight:"+t.fontWeight,"letter-spacing:"+num(t.letterSpacingLu)+"px","white-space:"+t.whiteSpace,"overflow-wrap:"+t.overflowWrap)
  }
  if (n.pad.inline || n.pad.block || ["Linear", "UniformGrid", "Box"].includes(n.kind)) css.push("padding:" + num(n.pad.block / 2) + "px " + num(n.pad.inline / 2) + "px")
  if (n.kind === "Linear") css.push("display:flex", "flex-direction:" + (n.p.axis === "inline" ? "row" : "column"), "flex-wrap:nowrap", "gap:" + num(n.gap) + "px", "align-items:" + n.p.alignment)
  else if (n.kind === "UniformGrid") css.push("display:grid", "grid-template-columns:repeat(" + n.p.columns + ",minmax(0,1fr))", "gap:" + num(n.gap) + "px", "align-items:start", "align-content:start",
    n.p.rowSizing === "hug-rows" ? "grid-auto-rows:max-content" : "grid-template-rows:repeat(" + n.rows + ",minmax(0,1fr))")
  if (layer !== null) {
    // All edges use horizontal-tb/ltr; one missing edge means start on that axis.
    const edge=n.anchor?.edge ?? "inline-start"
    css.push("position:absolute", (edge.includes("inline-end") ? "right:" : "left:")+num(n.anchor?.inline ?? 0)+"px",
      (edge.includes("block-end") ? "bottom:" : "top:")+num(n.anchor?.block ?? 0)+"px", "z-index:"+layer)
  } else if (["Overlay","Box"].includes(n.kind)) css.push("position:relative")
  const selection = selected ? " data-uiir-layout-variant=" + q(selected.variantId) + " data-uiir-layout-path=" + q(selected.path) : ""
  return "<div data-uiir-layout-node=" + q(n.id) + selection + (receipt ? " data-uiir-layout-contract=" + htmlAttribute(JSON.stringify(receipt)) : "") + " style=" + q(css.join(";")) + ">" + (n.content ? htmlText(n.content.text) : "") + n.children.map((c, i) => web(c, null, n.kind === "Overlay" ? i : null)).join("") + "</div>"
}
function compose(n, prefix = "") {
  let m = "Modifier" + prefix
  for (const [axis, name] of [["inline", "width"], ["block", "height"]]) {
    const p = n.s[axis]
    if (p.kind === "fixed") m += "." + name + "(" + num(p.valueLu) + ".dp)"
    else if (p.kind === "fraction") m += ".weight(" + num(p.weight) + "f)"
    else m += "." + (axis === "inline" ? "wrapContentWidth" : "wrapContentHeight") + "()"
  }
  if (n.overflow === "clip") m += ".clipToBounds()"
  if (["Linear", "UniformGrid", "Box"].includes(n.kind)) m += ".padding(horizontal = " + num(n.pad.inline / 2) + ".dp, vertical = " + num(n.pad.block / 2) + ".dp)"
  if (n.anchor) m += ".align(Alignment.TopStart).offset(x = " + num(n.anchor.inline) + ".dp, y = " + num(n.anchor.block) + ".dp)"
  let name = "Box", args = "modifier = " + m, body = n.children.map((c) => compose(c)).join("\n")
  if (n.kind === "Linear") {
    const horizontal = n.p.axis === "inline"
    name = horizontal ? "Row" : "Column"
    args += ", " + (horizontal ? "horizontalArrangement" : "verticalArrangement") + " = Arrangement.spacedBy(" + num(n.gap) + ".dp), "
      + (horizontal ? "verticalAlignment = Alignment." + align(n.p.alignment, "Top", "CenterVertically", "Bottom")
        : "horizontalAlignment = Alignment." + align(n.p.alignment, "Start", "CenterHorizontally", "End"))
  } else if (n.kind === "UniformGrid") {
    name = "Column"; args += ", verticalArrangement = Arrangement.spacedBy(" + num(n.gap) + ".dp), horizontalAlignment = Alignment.Start"
    body = Array.from({ length: n.rows }, (_, row) => {
      const cells = Array.from({ length: n.p.columns }, (_, col) => {
        const c = n.children[row * n.p.columns + col]
        return "Box(modifier = Modifier.weight(1f).height(" + num(n.heights[row]) + ".dp), contentAlignment = Alignment.TopStart) {\n" + (c ? compose(c) : "") + "\n}"
      }).join("\n")
      return "Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(" + num(n.gap) + ".dp), verticalAlignment = Alignment.Top) {\n" + cells + "\n}"
    }).join("\n")
  } else args += ", contentAlignment = Alignment.TopStart"
  return "// uiir-layout-node:" + n.id + "\n" + name + "(" + args + ") {\n" + body + "\n}"
}
function swift(n) {
  let body = n.children.map(swift).join("\n"), call
  if (n.kind === "Leaf") call = "Color.clear"
  else if (n.kind === "Linear") call = (n.p.axis === "inline" ? "HStack" : "VStack") + "(alignment: ." + align(n.p.alignment, n.p.axis === "inline" ? "top" : "leading", "center", n.p.axis === "inline" ? "bottom" : "trailing") + ", spacing: " + num(n.gap) + ")"
  else if (n.kind === "UniformGrid") {
    call = "VStack(alignment: .leading, spacing: " + num(n.gap) + ")"
    body = Array.from({ length: n.rows }, (_, row) => "HStack(alignment: .top, spacing: " + num(n.gap) + ") {\n"
      + Array.from({ length: n.p.columns }, (_, col) => {
        const c = n.children[row * n.p.columns + col]
        return (c ? swift(c) : "Color.clear") + "\n.frame(width: " + num(n.track) + ", height: " + num(n.heights[row]) + ", alignment: .topLeading)"
      }).join("\n") + "\n}").join("\n")
  } else call = "ZStack(alignment: .topLeading)"
  let result = call + (n.kind === "Leaf" ? "" : " {\n" + body + "\n}")
  if (["Linear", "UniformGrid", "Box"].includes(n.kind)) result += "\n.padding(.horizontal, " + num(n.pad.inline / 2) + ")\n.padding(.vertical, " + num(n.pad.block / 2) + ")"
  const dimensions = []
  if (n.s.inline.kind === "fixed") dimensions.push("width: " + num(n.s.inline.valueLu))
  if (n.s.block.kind === "fixed") dimensions.push("height: " + num(n.s.block.valueLu))
  if (dimensions.length) result += "\n.frame(" + dimensions.join(", ") + ", alignment: .topLeading)"
  if (n.overflow === "clip") result += "\n.clipped()"
  if (n.anchor) result += "\n.offset(x: " + num(n.anchor.inline) + ", y: " + num(n.anchor.block) + ")"
  return "// uiir-layout-node:" + n.id + "\n" + result
}
function flutter(n) {
  const cross = "CrossAxisAlignment." + n.p.alignment
  let body = n.children.map(flutter).join(",\n"), result
  if (n.kind === "Linear") result = (n.p.axis === "inline" ? "Row" : "Column") + "(mainAxisSize: MainAxisSize." + (n.s[n.p.axis].kind === "hug" ? "min" : "max") + ", crossAxisAlignment: " + cross + ", spacing: " + num(n.gap) + ", children: [\n" + body + "\n])"
  else if (n.kind === "UniformGrid") {
    body = Array.from({ length: n.rows }, (_, row) => "Row(mainAxisSize: MainAxisSize.max, crossAxisAlignment: CrossAxisAlignment.start, spacing: " + num(n.gap) + ", children: [\n"
      + Array.from({ length: n.p.columns }, (_, col) => {
        const c = n.children[row * n.p.columns + col]
        return "Expanded(flex: 1, child: SizedBox(height: " + num(n.heights[row]) + ", child: Align(alignment: Alignment.topLeft, child: " + (c ? flutter(c) : "SizedBox.shrink()") + ")))"
      }).join(",\n") + "\n])").join(",\n")
    result = "Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, spacing: " + num(n.gap) + ", children: [\n" + body + "\n])"
  } else if (n.kind === "Leaf") result = "SizedBox.shrink()"
  else {
    body = n.children.map((c) => "Positioned(left: " + num(c.anchor?.inline ?? 0) + ", top: " + num(c.anchor?.block ?? 0) + ", child: " + flutter(c) + ")").join(",\n")
    result = "Stack(alignment: Alignment.topLeft, fit: StackFit.loose, clipBehavior: Clip.none, children: [\n" + body + "\n])"
  }
  if (["Linear", "UniformGrid", "Box"].includes(n.kind)) result = "Padding(padding: EdgeInsets.symmetric(horizontal: " + num(n.pad.inline / 2) + ", vertical: " + num(n.pad.block / 2) + "), child: " + result + ")"
  if (n.overflow === "clip") result = "ClipRect(child: " + result + ")"
  const dims = []
  if (n.s.inline.kind === "fixed") dims.push("width: " + num(n.s.inline.valueLu))
  if (n.s.block.kind === "fixed") dims.push("height: " + num(n.s.block.valueLu))
  if (dims.length) result = "SizedBox(" + dims.join(", ") + ", child: " + result + ")"
  for (const p of Object.values(n.s)) if (p.kind === "fraction") result = "Expanded(flex: " + num(p.weight) + ", child: " + result + ")"
  return "// uiir-layout-node:" + n.id + "\n" + result
}
function responsiveSource(selected, target) {
  if (!selected) return ""
  const literal = (n) => target !== "web" && Number.isInteger(n) ? num(n) + ".0" : num(n)
  const condition = (v) => "uiirLayoutInline >= " + literal(v.minInlineLu)
    + " && uiirLayoutInline " + (v.inclusiveMax === true ? "<= " : "< ") + literal(v.maxInlineLu)
  const expression = (path) => selected.variants.map((v, i) => condition(v) + " ? "
    + q(path ? "responsive.variants." + i : v.id) + " : ").join("") + (target === "swiftui" ? "nil" : "null")
  if (target === "web") return "<script>const uiirLayoutInline = " + literal(selected.inline)
    + ";const uiirLayoutVariant = " + expression(false) + ";const uiirLayoutPath = " + expression(true) + ";</script>\n"
  if (target === "compose") {
    const branch = (path) => "when { " + selected.variants.map((v, i) => condition(v) + " -> "
      + q(path ? "responsive.variants." + i : v.id)).join("; ") + "; else -> null }"
    return "val uiirLayoutInline = " + literal(selected.inline) + ";val uiirLayoutVariant: String? = "
      + branch(false) + ";val uiirLayoutPath: String? = " + branch(true) + ";\n"
  }
  const binding = target === "swiftui" ? "let" : "final String?"
  return (target === "swiftui" ? "let uiirLayoutInline = " : "final double uiirLayoutInline = ")
    + literal(selected.inline) + ";" + binding + " uiirLayoutVariant" + (target === "swiftui" ? ": String?" : "")
    + " = " + expression(false) + ";" + binding + " uiirLayoutPath" + (target === "swiftui" ? ": String?" : "")
    + " = " + expression(true) + ";\n"
}
export function lowerLayoutArtifact(input) {
  try {
    const { root, losses, selected, obligations, degradedObligations, originalObligations, cumulativeLosses, constraints, receipt, textProfiles } = plan(input)
    const sourceReceipt = receipt ? {...receipt,textProfiles} : null
    const source = (sourceReceipt && input.target !== "web" ? "// uiir-layout-contract:" + JSON.stringify(sourceReceipt) + "\n" : "")
      + responsiveSource(selected, input.target) + (input.target === "web" ? web(root, selected, null, sourceReceipt)
      : (selected ? "// uiir-layout-variant:" + selected.variantId + " path:" + selected.path + "\n" : "")
        + ({ compose, swiftui: swift, flutter })[input.target](root))
    const traceMap = []
    const walk = (n, parentId = null) => {
      traceMap.push({ nodeId: n.id, parentId, childIds: n.children.map((c) => c.id) })
      n.children.forEach((c) => walk(c, n.id))
    }
    walk(root)
    return { status: "pass", source: source + "\n", target: input.target, traceMap, losses,
      obligations, degradedObligations, originalObligations, cumulativeLosses, constraints, textProfiles,
      variantId: selected?.variantId ?? null }
  } catch (error) {
    return { status: "unsupported", reason: error.message, source: null }
  }
}
