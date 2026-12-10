import { findLayoutMeasurement } from "./layout-measurements.js"

const AXES = ["inline", "block"]
const start = (box, axis) => box?.[axis + "StartLu"]
const extent = (box, axis) => box?.[axis + "ExtentLu"]
const end = (box, axis) => start(box, axis) + extent(box, axis)
const error = box => box?.maxAbsErrorLu
const field = value => value?.value
const pairKey = ids => [...ids].sort().join("\u0000")
const bounded = value => typeof value === "number" && Number.isFinite(value)
const close = (a, b) => bounded(a) && bounded(b) && Math.abs(a - b) <= 0.000001
const clamp = (value, policy) => Math.min(policy.maxLu ?? Infinity, Math.max(policy.minLu ?? 0, value))

// Compile semantic obligations to numeric relations. No browser or target code is used here.
export function buildLayoutRelations(context) {
  const { candidate, semantic, measurementPack, environment, observation, obligations } = context
  const nodes = new Map(candidate.nodes.map(n => [n.nodeId, n]))
  const observed = new Map(observation.nodes.map(n => [n.nodeId, n]))
  const relations = []
  // Mirror the frozen allocator's queries; unrelated samples and metrics contribute no error.
  const availableSize = (node, axis) => {
    if (!node) return null
    const policy = field(node.size?.[axis])
    if (policy?.kind === "fixed") return policy.valueLu
    if (["fill", "fraction"].includes(policy?.kind)) {
      const allocated = semantic.signature?.allocations?.[node.nodeId]?.[axis]
      return bounded(allocated) ? allocated : availableSize(nodes.get(node.parentId), axis)
    }
    return null
  }
  const queryWidth = (node, axis) => {
    const parent = nodes.get(node.parentId), primitive = field(parent?.primitive)
    if (primitive?.kind === "UniformGrid") return semantic.signature?.grids?.[parent.nodeId]?.columnsLu[0]
    if (primitive?.kind === "Linear" && primitive.axis === "inline") {
      return axis === "inline"
        ? Math.max(0, availableSize(parent, "inline") - field(parent.padding).inline
          - Math.max(0, parent.children.length - 1) * field(parent.gap))
        : semantic.signature?.allocations?.[node.nodeId]?.inline
    }
    return availableSize(parent ?? node, "inline")
  }
  const measuredSize = (node, axis, width) => {
    const found = findLayoutMeasurement([measurementPack], {
      environmentId: environment.id, nodeId: node.nodeId,
      availableInline: bounded(width) ? { kind: "finite", valueLu: Math.max(0, width) } : { kind: "unbounded" },
    })
    const metric = found.status === "available"
      ? found.sample.metrics?.[axis === "inline" ? "measuredInline" : "blockExtent"] : undefined
    const policy = field(node.size?.[axis])
    if (!bounded(metric?.valueLu) || !bounded(metric?.maxAbsErrorLu) || metric.maxAbsErrorLu < 0) {
      return { value: NaN, bound: NaN }
    }
    const value = clamp(metric.valueLu, policy)
    return { value, bound: Math.max(value - clamp(Math.max(0, metric.valueLu - metric.maxAbsErrorLu), policy),
      clamp(metric.valueLu + metric.maxAbsErrorLu, policy) - value) }
  }
  const availableBound = (node, axis) => bounded(availableSize(node, axis)) ? sizeBound(node, axis) : NaN
  const trackBound = (node, axis, index) => {
    const primitive = field(node.primitive)
    if (axis === "inline") return availableBound(node, axis) / primitive.columns
    const rows = semantic.signature?.grids?.[node.nodeId]?.rowHeightsLu
    if (!rows || !bounded(rows[index])) return NaN
    if (primitive.rowSizing === "equal-rows") return availableBound(node, "block") / rows.length
    if (primitive.rowSizing !== "hug-rows") return NaN
    const width = semantic.signature.grids[node.nodeId].columnsLu[0]
    const inputs = node.children.slice(index * primitive.columns, (index + 1) * primitive.columns).map(id => {
      const child = nodes.get(id), policy = field(child.size?.block)
      if (policy?.kind === "fixed") return { value: clamp(policy.valueLu, policy), bound: 0 }
      if (policy?.kind === "hug") return measuredSize(child, "block", width)
      return { value: child.children?.length && bounded(policy?.valueLu) ? policy.valueLu : 0, bound: 0 }
    })
    // Interval max handles ties and changes of the tallest child without adding all cell errors.
    const lower = Math.max(0, ...inputs.map(input => input.value - input.bound))
    const upper = Math.max(0, ...inputs.map(input => input.value + input.bound))
    return Math.max(rows[index] - lower, upper - rows[index])
  }
  const sizeBounds = new Map()
  const sizeBound = (node, axis) => {
    if (!node) return NaN
    const key = node.nodeId + ":" + axis
    if (sizeBounds.has(key)) return sizeBounds.get(key)
    sizeBounds.set(key, NaN)
    const policy = field(node.size?.[axis]), parent = nodes.get(node.parentId)
    const primitive = field(parent?.primitive), ownPrimitive = field(node.primitive)
    let bound = NaN
    if (policy?.kind === "fixed") bound = 0
    else if (policy?.kind === "hug") {
      if (ownPrimitive?.kind === "UniformGrid" && axis === "block"
        && !bounded(semantic.signature?.allocations?.[node.nodeId]?.block)) {
        const rows = semantic.signature?.grids?.[node.nodeId]?.rowHeightsLu
        if (rows) bound = rows.reduce((sum, _, index) => sum + trackBound(node, "block", index), 0)
      } else bound = measuredSize(node, axis, queryWidth(node, axis)).bound
    } else if (["fill", "fraction"].includes(policy?.kind)) {
      if (primitive?.kind === "Linear" && axis === primitive.axis) {
        // A flexible share depends on the finite parent and fixed/hug main-axis inputs only.
        bound = availableBound(parent, axis) + parent.children.reduce((sum, id) => {
          const child = nodes.get(id), kind = field(child.size?.[axis])?.kind
          return sum + (["fixed", "hug"].includes(kind) ? sizeBound(child, axis) : 0)
        }, 0)
      } else if (primitive?.kind === "UniformGrid") {
        const index = axis === "inline" ? parent.children.indexOf(node.nodeId) % primitive.columns
          : Math.floor(parent.children.indexOf(node.nodeId) / primitive.columns)
        bound = trackBound(parent, axis, index)
      } else bound = availableBound(parent, axis)
    }
    sizeBounds.set(key, bound)
    return bound
  }
  const add = (o, fieldName, residual, mode = "equal", errors = [], extra = {}) => {
    relations.push({ kind: o.kind, nodeId: o.nodeId, field: fieldName, residual, mode,
      errors, constraintId: o.constraintId, ...extra })
  }
  const missing = (o, reason) => relations.push({ kind: o.kind, nodeId: o.nodeId,
    status: "inconclusive", reason, constraintId: o.constraintId })
  const checked = (o, status, reason) => relations.push({ kind: o.kind,
    nodeId: o.nodeId, status, reason, constraintId: o.constraintId })
  const expectedSize = (node, axis) => {
    const policy = field(node.size?.[axis])
    if (!policy) return undefined
    if (policy.kind === "fixed") return clamp(policy.valueLu, policy)
    const parent = nodes.get(node.parentId)
    if (parent?.primitive?.value?.kind === "UniformGrid" && policy.kind === "hug") {
      const width = semantic.signature?.grids?.[parent.nodeId]?.columnsLu[0]
      const sample = findLayoutMeasurement([measurementPack], {
        environmentId: environment.id, nodeId: node.nodeId,
        availableInline: { kind: "finite", valueLu: width },
      })
      if (sample.status !== "available") return undefined
      const metric = sample.sample.metrics[axis === "inline" ? "measuredInline" : "blockExtent"]
      return clamp(metric.valueLu, policy)
    }
    const allocated = semantic.signature?.allocations?.[node.nodeId]?.[axis]
    if (bounded(allocated)) return clamp(allocated, policy)
    if (policy.kind === "hug" && node.primitive.value.kind === "UniformGrid" && axis === "block") {
      const rows = semantic.signature?.grids?.[node.nodeId]?.rowHeightsLu
      if (rows) return rows.reduce((a, b) => a + b, 0)
        + Math.max(0, rows.length - 1) * field(node.gap) + field(node.padding).block
    }
    return undefined
  }
  const numeric = (o, name, residual, mode, boxes, extra = {}) =>
    add(o, name, residual, mode, boxes.map(error), extra)
  const place = (o, nodeId, parent, axis, offset, expectedExtent, uncertainties = []) => {
    const child = observed.get(nodeId), parentBox = observed.get(parent.nodeId)?.contentBox
    const box = child?.borderBox
    const covers = []
    if (close(offset, 0)) covers.push("contain:" + nodeId + ":" + axis + ":start")
    if (close(offset + expectedExtent, extent(parentBox, axis))) {
      covers.push("contain:" + nodeId + ":" + axis + ":end")
    }
    add({ ...o, nodeId }, "position." + axis,
      start(box, axis) - start(parentBox, axis) - offset,
      "equal", [error(box), error(parentBox), ...uncertainties], { covers })
  }
  const children = node => (node.children ?? []).map(id => nodes.get(id))
  const boxFor = id => observed.get(id)?.borderBox
  const requireNodes = (o, ids) => {
    if (ids.every(id => observed.has(id))) return true
    missing(o, "required-node-observation-missing")
    return false
  }
  const scoped = obligations.flatMap(obligation => {
    if (obligation.nodeId || obligation.source !== "explicit-constraint") return [obligation]
    const owners = candidate.nodes.filter(n => n.constraints?.some(c => {
      const mapped = c.kind === "no-overflow" ? "overflow" : c.kind
      return mapped === obligation.kind
        && Object.entries(c).every(([key, value]) => key === "kind"
          || (key === "id" ? value === obligation.constraintId
            : JSON.stringify(value) === JSON.stringify(obligation[key])))
    }))
    return owners.length ? owners.map(n => ({ ...obligation, nodeId: n.nodeId })) : [obligation]
  })
  for (const obligation of scoped) {
    const o = { ...obligation }
    // Node-local explicit constraints may omit their owner in the frozen representation.
    if (!o.nodeId && o.constraintId) o.nodeId = candidate.nodes.find(n =>
      n.constraints?.some(c => c.id === o.constraintId))?.nodeId
    const node = nodes.get(o.nodeId), obs = observed.get(o.nodeId)
    if (o.kind === "responsive-selection") {
      const selected = observation.nodes.find(n => n.nodeId === candidate.nodes.find(n => !n.parentId)?.nodeId)?.variantId
      if (selected === undefined) { missing(o, "responsive-observation-missing"); continue }
      if (Array.isArray(o.variants) && o.source === "explicit-constraint") {
        checked(o, o.variants.includes(selected) ? "pass" : "violated", "explicit-responsive-selection")
      } else if (!o.variantId) missing(o, "responsive-variant-not-instantiated")
      else checked(o, selected === o.variantId ? "pass" : "violated", "observed-responsive-selection")
      continue
    }
    if (o.kind === "overlap") {
      const ids = o.childIds ?? o.value?.nodeIds
      if (!Array.isArray(ids) || ids.length !== 2) { missing(o, "overlap-pair-missing"); continue }
      if (!requireNodes(o, ids)) continue
      const allowed = o.policy === "allowed" || o.value?.allowed === true
      if (allowed) { checked(o, "pass", "explicit-or-primitive-overlap-permitted"); continue }
      const [a, b] = ids.map(boxFor)
      const separations = [start(b, "inline") - end(a, "inline"), start(a, "inline") - end(b, "inline"),
        start(b, "block") - end(a, "block"), start(a, "block") - end(b, "block")]
      numeric(o, "overlap." + pairKey(ids), Math.max(...separations), "non-strict", [a, a, b, b],
        { coveredBy: "separation:" + pairKey(ids) })
      continue
    }
    if (!node || !obs) { missing(o, "required-node-observation-missing"); continue }
    const p = node.primitive.value
    const box = obs.borderBox
    if (o.kind === "size-policy") {
      const expected = expectedSize(node, o.axis)
      if (!bounded(expected)) { missing(o, "expected-size-measurement-missing"); continue }
      add(o, "size." + o.axis, extent(box, o.axis) - expected, "equal",
        [error(box), sizeBound(node, o.axis)], { expectedLu: expected, actualLu: extent(box, o.axis),
          covers: ["size:" + node.nodeId + ":" + o.axis] })
    } else if (o.kind === "size-bounds") {
      const target = expectedSize(node, o.axis)
      for (const bound of ["minLu", "maxLu"]) {
        if (!bounded(o[bound])) continue
        const r = bound === "minLu" ? extent(box, o.axis) - o[bound] : o[bound] - extent(box, o.axis)
        const tight = close(target, o[bound])
        numeric(o, "size." + o.axis + "." + bound, r, tight ? "equal" : "non-strict", [box])
      }
    } else if (o.kind === "ordered") {
      if (!requireNodes(o, o.childIds)) continue
      if (p.kind === "Linear") {
        let offset = 0, offsetBound = 0
        for (const child of children(node)) {
          const size = expectedSize(child, p.axis)
          place(o, child.nodeId, node, p.axis, offset, size, [offsetBound])
          offset += size + field(node.gap)
          offsetBound += sizeBound(child, p.axis)
        }
      } else if (p.kind !== "UniformGrid") missing(o, "ordered-primitive-unsupported")
    } else if (o.kind === "gap") {
      if (!requireNodes(o, node.children)) continue
      if (p.kind === "Linear") {
        for (let i = 1; i < node.children.length; i++) {
          const ids = node.children.slice(i - 1, i + 1), [a, b] = ids.map(boxFor)
          numeric(o, "gap." + ids.join("."), start(b, p.axis) - end(a, p.axis) - o.valueLu,
            "equal", [a, a, b], { covers: o.valueLu >= 0 ? ["separation:" + pairKey(ids)] : [] })
        }
      } else if (p.kind === "UniformGrid") {
        const tracks = obs.gridTracks
        if (!tracks) { missing(o, "grid-tracks-unavailable"); continue }
        for (let i = 1; i < node.children.length; i++) {
          const sameRow = i % p.columns !== 0, axis = sameRow ? "inline" : "block"
          const before = sameRow ? i - 1 : i - p.columns
          const a = boxFor(node.children[before]), b = boxFor(node.children[i])
          const track = tracks[axis][sameRow ? (i - 1) % p.columns : Math.floor(before / p.columns)]
          numeric(o, "gap." + node.children[i] + "." + axis,
            start(b, axis) - start(a, axis) - track - o.valueLu, "equal", [a, b],
            { errors: [error(a), error(b), tracks.maxAbsErrorLu] })
        }
      } else missing(o, "gap-primitive-unsupported")
    } else if (o.kind === "alignment") {
      if (o.targetId) {
        const target = boxFor(o.targetId), mode = o.value ?? "start"
        const coordinate = (b, axis) => start(b, axis) + (mode === "center" ? extent(b, axis) / 2 : mode === "end" ? extent(b, axis) : 0)
        numeric(o, "alignment." + o.axis, coordinate(box, o.axis) - coordinate(target, o.axis), "equal", [box, box, target, target])
      } else {
        if (p.kind !== "Linear" || !["start", "center", "end"].includes(o.value)) { missing(o, "alignment-unsupported"); continue }
        const axis = p.axis === "inline" ? "block" : "inline"
        for (const child of children(node)) {
          const childBox = boxFor(child.nodeId), parentBox = obs.contentBox
          const remaining = extent(parentBox, axis) - extent(childBox, axis)
          const offset = o.value === "center" ? remaining / 2 : o.value === "end" ? remaining : 0
          place(o, child.nodeId, node, axis, offset, expectedSize(child, axis), [error(childBox), error(parentBox)])
        }
      }
    } else if (o.kind === "anchor") {
      const target = boxFor(o.targetId)
      if (!target) { missing(o, "anchor-target-missing"); continue }
      for (const axis of AXES) {
        const inset = o.insets?.[axis] ?? 0, atEnd = o.edge?.includes(axis + "-end")
        const residual = atEnd ? end(target, axis) - end(box, axis) - inset
          : start(box, axis) - start(target, axis) - inset
        const parentContentBox = observed.get(node.parentId)?.contentBox
        const sameBoundary = o.targetId === node.parentId && parentContentBox
          && (atEnd
            ? close(end(target, axis) - inset, end(parentContentBox, axis))
            : close(start(target, axis) + inset, start(parentContentBox, axis)))
        const covers = sameBoundary
          ? ["contain:" + node.nodeId + ":" + axis + ":" + (atEnd ? "end" : "start")]
          : []
        numeric(o, "anchor." + axis, residual, "equal", [box, box, target, target], { covers })
      }
    } else if (o.kind === "layer-order") {
      if (!requireNodes(o, o.childIds ?? [])) continue
      for (let i = 0; i < o.childIds.length; i++) for (let j = i + 1; j < o.childIds.length; j++) {
        const a = observed.get(o.childIds[i])?.paintOrder, b = observed.get(o.childIds[j])?.paintOrder
        const left = a?.comparisons ?? (a?.status === "available" ? [a] : [])
        const right = b?.comparisons ?? (b?.status === "available" ? [b] : [])
        const pair = left.flatMap(l => right.map(r => [l, r])).find(([l, r]) =>
          l.stackingContextId && l.stackingContextId === r.stackingContextId
          && l.overlapWitness?.id && l.overlapWitness.id === r.overlapWitness?.id)
        if (!pair || a?.status !== "available" || b?.status !== "available") missing(o, "paint-order-witness-unavailable")
        else checked(o, pair[0].rank < pair[1].rank ? "pass" : "violated", "same-context-same-overlap-hit-test")
      }
    } else if (o.kind === "track-equality" || o.kind === "grid-row-sizing") {
      const tracks = obs.gridTracks, grid = semantic.signature?.grids?.[node.nodeId]
      const axis = o.kind === "track-equality" ? o.axis : "block"
      const expected = axis === "inline" ? grid?.columnsLu : grid?.rowHeightsLu
      if (!tracks || !expected || tracks[axis]?.length !== expected.length) { missing(o, "grid-track-observation-missing"); continue }
      expected.forEach((value, i) => add(o, "track." + axis + "." + i, tracks[axis][i] - value, "equal",
        [tracks.maxAbsErrorLu, trackBound(node, axis, i)], { expectedLu: value, actualLu: tracks[axis][i] }))
    } else if (o.kind === "cell-assignment") {
      const tracks = obs.gridTracks
      if (!tracks || !requireNodes(o, o.childIds)) { if (!tracks) missing(o, "grid-tracks-unavailable"); continue }
      o.childIds.forEach((id, i) => {
        for (const axis of AXES) {
          const index = axis === "inline" ? i % o.columns : Math.floor(i / o.columns)
          const offset = tracks[axis].slice(0, index).reduce((a, b) => a + b, 0) + index * field(node.gap)
          place(o, id, node, axis, offset, expectedSize(nodes.get(id), axis), [tracks.maxAbsErrorLu * index])
          const current = relations.at(-1)
          for (let before = 0; before < i; before++) {
            const otherId = o.childIds[before]
            const aIndex = axis === "inline" ? before % o.columns : Math.floor(before / o.columns)
            const bIndex = index
            if (aIndex === bIndex) continue
            const [earlierId, earlierIndex, laterIndex] = aIndex < bIndex ? [otherId, aIndex, bIndex] : [id, bIndex, aIndex]
            const earlierSize = expectedSize(nodes.get(earlierId), axis)
            const separation = tracks[axis].slice(earlierIndex, laterIndex).reduce((a, b) => a + b, 0)
              + (laterIndex - earlierIndex) * field(node.gap) - earlierSize
            if (separation >= 0) current.covers.push("separation:" + pairKey([id, otherId]))
          }
        }
      })
    } else if (["containment", "overflow"].includes(o.kind)) {
      const explicitNoOverflow = o.source === "explicit-constraint" && o.policy === undefined
      const axes = o.axis ? [o.axis] : AXES
      for (const axis of axes) {
        const policy = o.policy ?? field(node.overflow?.[axis])
        if (!explicitNoOverflow && ["visible", "scroll"].includes(policy)) {
          checked(o, "pass", "declared-" + policy + "-permits-content-extent")
          continue
        }
        if (!explicitNoOverflow && policy === "clip") {
          const clip = obs.clipAxes?.[axis], viewport = obs.viewportBox
          if (clip?.status !== "available" || !["hidden", "clip", "scroll", "auto"].includes(obs.computedOverflow?.[axis])) {
            missing(o, "clip-axis-unavailable")
          } else add(o, "clip." + axis, extent(clip, axis) - extent(viewport, axis),
            "equal", [error(clip), viewport?.maxAbsErrorLuByAxis?.[axis] ?? NaN])
          continue
        }
        if (!explicitNoOverflow) { missing(o, "overflow-policy-unknown"); continue }
        for (const child of children(node)) {
          const b = boxFor(child.nodeId), parentBox = obs.contentBox
          numeric({ ...o, nodeId: child.nodeId }, "containment." + axis + ".start",
            start(b, axis) - start(parentBox, axis), "non-strict", [b, parentBox],
            { coveredBy: "contain:" + child.nodeId + ":" + axis + ":start" })
          numeric({ ...o, nodeId: child.nodeId }, "containment." + axis + ".end",
            end(parentBox, axis) - end(b, axis), "non-strict", [b, b, parentBox, parentBox],
            { coveredBy: "contain:" + child.nodeId + ":" + axis + ":end" })
        }
      }
    } else if (o.kind === "scroll-viewport" || o.kind === "content-extent") {
      const scroll = obs.scroll?.[o.axis]
      if (!scroll) { missing(o, "axis-scroll-observation-missing"); continue }
      if (o.kind === "scroll-viewport") {
        add(o, "scroll." + o.axis + ".viewportExtentLu",
          scroll.viewportExtentLu - extent(obs.clipBox, o.axis), "equal",
          [scroll.maxAbsErrorLu, error(obs.clipBox)])
      } else {
        const strict = o.source === "explicit-constraint"
        const residual = scroll.contentExtentLu - scroll.viewportExtentLu
        if (!strict && close(residual, 0)) checked(o, "pass", "scroll-content-equals-viewport")
        else add(o, "scroll." + o.axis + ".contentExtentLu", residual,
          strict ? "strict" : "non-strict", [scroll.maxAbsErrorLu, scroll.maxAbsErrorLu])
      }
    } else if (o.kind === "aspect-ratio") {
      add(o, "aspect-ratio", extent(box, "inline") - o.ratio * extent(box, "block"),
        "equal", [error(box), Math.abs(o.ratio) * error(box)])
    } else missing(o, "unknown-obligation")
  }
  return relations
}
