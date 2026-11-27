# UI-IR Phase 1 2D Layout Semantics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the approved Phase 1 2D layout semantics, cross-target declaration and artifact contracts, Web geometry verification, and Native static-only evidence without overstating runtime coverage.

**Architecture:** Add private modules under `layout-internal/`; validate platform-neutral measurement packs and resolve deterministic `lu6` keys before the pure layout semantics kernel consumes them. After \(M_e\)-agnostic pruning and optional grounded representative resolution, apply versioned target capability declaration and stage-specific aggregation. Phase 1 is isolated from all existing core projectors, trace code, public exports, and the canonical schema; lowering and restricted-grammar artifact audit are separate modules.

**Tech Stack:** Node.js ES modules, `node:test`, existing TypeScript declarations, existing Playwright and JSDOM dependencies; no new dependency.

## Global Constraints

- Common layout semantics must not encode CSS-only behavior; target-specific behavior belongs in capability extensions.
- `fraction` means finite remaining-space weight in a `Linear` main axis, never parent percentage; for \(R\le0\), unallocated fraction contribution is zero.
- Missing layout values are never silently defaulted; retain `explicit`, `inferred`, or `unknown` with provenance.
- Candidate equivalence is scoped to the complete declared environment set \(E\); deterministic representative selection retains scoped residual ambiguity and never promotes `inferred` to `explicit`.
- The ordering is static preflight → measurement source/probe → grounded candidate resolution → declaration → lowering → artifact audit → target-specific runtime boundary.
- Only Web receives \(G_e\) runtime geometry verification in Phase 1. Native static evidence is never summarized as full `pass`.
- `unsupported` always fails closed. `degraded` requires deterministic lowering/omission, \(O_{\text{degraded}}\), loss records, and exact `lossBudget` authorization.
- Preserve completed archives and unrelated workspace changes. Do not call Hosted providers, modify historical outputs, or create experiment archives in this implementation.
- Do not modify canonical schema, public API, critical state definitions, or the four protected core files at any point in Phase 1.
- Keep dependencies unchanged and use the repository's `npm` scripts and Node.js test runner.

## Approved Execution Amendments

- Phase 1 creates and uses only private modules under `packages/ui-ir/src/layout-internal/`; do not modify `projectors.js`, `traceable.js`, `index.js`, `index.d.ts`, canonical schema, protocol version, or existing public API.
- Keep lowering (`layout-lowering.js`) independent from artifact audit (`layout-artifact-audit.js`); both must use a restricted, deterministic target grammar and the auditor must inspect emitted parameters, not only self-reported trace data.
- Execute the first modules in strict order: Task 1 measurement wire format/fixture lookup → Task 2 static and grounded semantics → Task 3 capability declaration → Task 4 pipeline orchestration.
- `analyzeLayoutPreflight` owns static scroll-axis unbounded-fill N2 and statically decidable Responsive overlap/coverage checks. Grounded F results `unsatisfiable` and `underdetermined` aggregate immediately without declaration.
- Each environment in \(E\) has a separate measurement pack. Finite inline extents use canonical `lu6` query keys. \(G_e.scroll` is axis-keyed (`inline`/`block`), with optional read-only `paintOrder` observations for Web.
- The positive/negative matrix includes N7c: otherwise complete `degraded` declaration exceeding `lossBudget` → declaration `fail-closed`.

## File Structure

| File | Responsibility |
|---|---|
| `packages/ui-ir/src/layout-internal/layout-view.js` | Private normalized read-only candidate view with flat top-level `candidates[]` and field-level epistemic status. |
| `packages/ui-ir/src/layout-internal/layout-measurements.js` | Platform-neutral measurement-pack validation, canonical finite-extent query keys, and fixture lookup. |
| `packages/ui-ir/src/layout-internal/layout-semantics.js` | Pure static and measurement-grounded semantics, candidate pruning/equivalence, and typed obligation derivation. |
| `packages/ui-ir/src/layout-internal/layout-capabilities.js` | Versioned per-target primitive/parameter capability decisions and loss-budget gating. |
| `packages/ui-ir/src/layout-internal/layout-verification.js` | Stage orchestration and stage-specific aggregation; does not collapse unavailable/inconclusive/degraded states. |
| `packages/ui-ir/src/layout-internal/layout-lowering.js` | Isolated deterministic lowering for the certified Phase 1 four-target subset. |
| `packages/ui-ir/src/layout-internal/layout-artifact-audit.js` | Independent restricted-grammar audit of target parameters and trace-marker completeness, including degraded mappings. |
| `packages/ui-ir/src/layout-internal/web-measurement-adapter.js` | Web-only \(M_e\) leaf probe; emits the platform-neutral measurement-pack format. |
| `packages/ui-ir/src/layout-internal/web-geometry-adapter.js` | Web-only \(G_e\) runtime observation and relation-parameterized geometry checks. |
| `packages/ui-ir/tests/layout-semantics.test.mjs` | Static semantics, candidate resolution, and obligation derivation tests. |
| `packages/ui-ir/tests/layout-measurements.test.mjs` | Measurement wire-format, fixture, and missing-measurement boundary tests. |
| `packages/ui-ir/tests/layout-capabilities.test.mjs` | Four-target capability and loss-budget tests. |
| `packages/ui-ir/tests/layout-internal-boundary.test.mjs` | Ensures internal modules are not re-exported through the public package entry. |
| `packages/ui-ir/tests/layout-artifact-audit.test.mjs` | Parameter mapping, trace-marker, and degraded artifact audit tests. |
| `packages/ui-ir/tests/layout-runtime-web.test.mjs` | Web geometry adapter/oracle tests with controlled browser fixtures. |
| `packages/ui-ir/tests/layout-verification.test.mjs` | Ordering, Native branch routing, verdict aggregation, and synthetic case matrix tests. |
| `packages/ui-ir/tests/fixtures/layout-2d/` | Small deterministic synthetic inputs and expected stage records; never used as empirical model evidence. |
| `docs/superpowers/specs/2026-11-24-ui-ir-2d-layout-semantics-design.md` | Approved design source; implementation may update only when code evidence demonstrates a necessary discrepancy and the user approves the design change. |

## Implementation Gate: Locked Decisions

The user-approved decisions are recorded in the design spec's **Implementation Gate Appendix**: `lu` maps one-to-one to each target logical unit; measurement records are read-only/versioned and grouped one pack per environment; finite inline extents use deterministic decimal-to-`lu6` ties-to-even keys; \(G_e\) scroll geometry is axis-keyed and optional paint-order observations are read-only; tolerances use bounded error plus an independent calibration envelope and separate equality/strict/non-strict rules; lowering and audit are independent restricted-grammar private modules; `LayoutView` uses flat top-level candidates. No additional gate remains before the first four private modules.

The prohibition on changing `projectors.js`, `traceable.js`, `index.js`, `index.d.ts`, canonical schema, protocol version, and existing public API is unconditional for this Phase 1 implementation.

---

### Task 1: Define and Validate Platform-Neutral Measurements

**Files:**
- Create: `packages/ui-ir/src/layout-internal/layout-measurements.js`
- Create: `packages/ui-ir/tests/layout-measurements.test.mjs`

**Interfaces:**
- Consumes: one versioned measurement pack per environment and a query `{ environmentId, nodeId, availableInline }`.
- Produces: validated immutable packs and deterministic lookup by environment/node/extent key. Missing required samples return `inconclusive`; there is no nearest-neighbor fallback.

- [ ] **Step 1: Write failing tests for measurement packs and canonical keys**

Cover required environment/provenance fields, measured and unavailable metrics, finite non-negative values, one pack per unique environment ID, duplicate sample rejection, finite/unbounded inline constraints, ties-to-even `lu6` key generation, `-0` normalization, and lookup where nearby floating tails quantize to the same key.

- [ ] **Step 2: Run the focused tests and confirm they fail**

Run: `node --test packages/ui-ir/tests/layout-measurements.test.mjs`  
Expected: the file fails because the internal measurement module and its validator/key functions do not exist.

- [ ] **Step 3: Implement pack validation and deterministic keying**

Implement `validateLayoutMeasurementPacks(packs)`, `layoutExtentQueryKey(valueLu)`, and `findLayoutMeasurement(packs, query)`. Parse the ECMAScript shortest round-trip decimal into a decimal integer representation before ties-to-even quantization; preserve the original numeric extent alongside its canonical key.

- [ ] **Step 4: Verify measurement tests**

Run: `node --test packages/ui-ir/tests/layout-measurements.test.mjs`  
Expected: all pack, key, fixture, and missing-sample cases pass.

### Task 2: Build the Pure Layout Semantics Kernel

**Files:**
- Create: `packages/ui-ir/src/layout-internal/layout-view.js`
- Create: `packages/ui-ir/src/layout-internal/layout-semantics.js`
- Create: `packages/ui-ir/tests/layout-semantics.test.mjs`

**Interfaces:**
- Consumes: a private `LayoutView` with flat top-level `candidates[]`, declared \(E\), and validated measurement packs when grounded resolution is requested.
- Produces: preflight survivors, grounded candidate pruning/equivalence and deterministic representative selection, provenance/residual ambiguity, typed obligations, and stage-specific semantic outcomes.

- [ ] **Step 1: Write failing tests for \(M_e\)-agnostic preflight**

Cover N1 non-scroll hug/fill sizing cycles; N2 scroll-axis unbounded `fill`; statically provable fixed/min/gap/padding contradictions; statically decidable Responsive interval overlap (`unsatisfiable`) and coverage gap (`underdetermined`); critical `unknown`; and multiple surviving candidates. Assert no measurement lookup occurs and no candidate is selected in preflight.

- [ ] **Step 2: Run the focused tests and confirm they fail**

Run: `node --test packages/ui-ir/tests/layout-semantics.test.mjs`  
Expected: the new tests fail because the internal view and semantic modules do not exist.

- [ ] **Step 3: Implement the private flat candidate view and preflight**

Implement `createLayoutView(input)` and pure `analyzeLayoutPreflight(view)`. Candidate records are complete alternative views at the top level; inferred fields carry that candidate's value/evidence and optional `ambiguityGroupId`, never nested candidate arrays. Preflight checks statically decidable scroll and Responsive rules and does not read measurements.

- [ ] **Step 4: Write failing tests for grounded semantics and obligations**

Cover positive and nonpositive fraction remainder, min/max clamping, UniformGrid equal-columns/hug-rows and bounded equal-rows, full-\(E\) equivalence and non-equivalence, deterministic tie-break and retained residual ambiguity, legal Overlay overlap, default Linear/Grid non-overlap, and missing measurement outcomes. In orchestration-facing tests, assert F-stage `unsatisfiable` and `underdetermined` are terminal before declaration.

- [ ] **Step 5: Implement grounded resolution**

Implement `resolveLayoutCandidates(view, measurementPacks)` and `deriveLayoutObligations(view, environment, measurementPack)`. Prune only with complete required measurements; use whole-\(E\) comparison; preserve all prune reasons and the selected candidate's provenance; never promote inferred data to explicit.

- [ ] **Step 6: Run focused and regression tests**

Run: `node --test packages/ui-ir/tests/layout-measurements.test.mjs packages/ui-ir/tests/layout-semantics.test.mjs`  
Expected: all measurement and semantic cases pass.  
Run: `npm run test:ui-ir`  
Expected: all existing UI-IR tests remain unchanged and pass.

### Task 3: Implement Target Capability and Loss-Budget Decisions

**Files:**
- Create: `packages/ui-ir/src/layout-internal/layout-capabilities.js`
- Create: `packages/ui-ir/tests/layout-capabilities.test.mjs`

**Interfaces:**
- Consumes: selected representative, target, adapter version, primitive/parameter subset, environment condition, and lossBudget.
- Produces: one declaration status (`supported`, `degraded`, or `unsupported`), the deterministic lowering rule, preserved/degraded obligations, and itemized losses.

- [ ] **Step 1: Write failing tests for the three capability states and budget gates**

For Web, Compose, SwiftUI, and Flutter, test exact support, an explicitly authorized deterministic degradation, an otherwise complete degradation exceeding lossBudget (N7c), and unsupported behavior. Assert both N7c and `unsupported` are fail-closed, but preserve their distinct declaration reasons.

- [ ] **Step 2: Run the focused tests and confirm they fail**

Run: `node --test packages/ui-ir/tests/layout-capabilities.test.mjs`  
Expected: failures identify the missing target contract and gate.

- [ ] **Step 3: Implement deterministic declaration resolution**

Add `resolveLayoutCapability(input)` with matching precedence defined by the gate; reject ambiguous/missing contract entries instead of assuming support.

- [ ] **Step 4: Run capability tests and existing contract tests**

Run: `node --test packages/ui-ir/tests/layout-capabilities.test.mjs packages/ui-ir/tests/protocol.test.mjs`  
Expected: new capability tests and existing protocol tests pass without changing old contract meanings.

### Task 4: Orchestrate the Core Pipeline and Preserve Verdict Boundaries

**Files:**
- Create: `packages/ui-ir/src/layout-internal/layout-verification.js`
- Create: `packages/ui-ir/tests/layout-verification.test.mjs`

**Interfaces:**
- Consumes: preflight result, optional validated \(M_e\) packs, capability resolution, and injected private lowering/audit/runtime adapters.
- Produces: stage-separated semantic, declaration, artifact, runtime, degradation, and aggregate results. In this first core slice, injected adapters are test doubles; production lowering and Web runtime adapters are later tasks.

- [ ] **Step 1: Write failing tests for stage order and terminal semantic outcomes**

Assert measurement lookup precedes grounded F; declaration is called only after F returns a selected representative; F `unsatisfiable` and `underdetermined` results aggregate immediately and never call declaration; missing \(M_e\) cannot prune candidates and blocks lowering when representative selection depends on it.

- [ ] **Step 2: Run the focused tests and confirm they fail**

Run: `node --test packages/ui-ir/tests/layout-verification.test.mjs`  
Expected: failures identify the absent pipeline orchestrator.

- [ ] **Step 3: Implement private core orchestration**

Add `verifyLayoutProjection(input, adapters)` using the measurement, semantics, and capability modules. Return explicit stage records; do not import or modify existing projectors, trace modules, public exports, or schema.

- [ ] **Step 4: Test Native and Web boundary routing with injected adapters**

Assert an unambiguous Native case without fixture \(M_e\) terminates at artifact static pass/runtime unavailable; a Native fixture-\(M_e\) case records F but never calls the Web geometry oracle; Web proceeds to runtime only after artifact audit; failures and unavailable states are not upgraded.

- [ ] **Step 5: Run the first-slice focused suites and regression**

Run: `node --test packages/ui-ir/tests/layout-measurements.test.mjs packages/ui-ir/tests/layout-semantics.test.mjs packages/ui-ir/tests/layout-capabilities.test.mjs packages/ui-ir/tests/layout-verification.test.mjs`  
Then run: `npm run test:ui-ir`  
Expected: all four core modules pass focused tests and the existing UI-IR suite passes. Stop after reporting these results; do not begin lowering, artifact audit, Web adapter, or matrix tasks until the user reviews this checkpoint.

### Task 5: Add Isolated Lowering and Independent Artifact Audit

**Files:**
- Create: `packages/ui-ir/src/layout-internal/layout-lowering.js`
- Create: `packages/ui-ir/src/layout-internal/layout-artifact-audit.js`
- Create: `packages/ui-ir/tests/layout-artifact-audit.test.mjs`

**Interfaces:**
- Lowering consumes the selected representative and approved target capability, producing deterministic restricted-grammar source plus a sidecar trace map.
- Audit independently parses generated target source and checks actual parameter mapping, node markers, hierarchy/order, and degraded obligations.

- [ ] **Step 1: Write failing mutation tests**

Cover one valid artifact for each target and independent mutations for missing/duplicate marker, altered gap/weight/size, wrong parent/order, invalid unsupported target feature, missing degradation obligation/loss record, and loss-budget mismatch.

- [ ] **Step 2: Run the focused tests and confirm they fail**

Run: `node --test packages/ui-ir/tests/layout-artifact-audit.test.mjs`  
Expected: failures identify the absent lowering/audit modules.

- [ ] **Step 3: Implement deterministic restricted-grammar lowering**

Implement target renderers only inside `layout-lowering.js`; emit stable node markers and parameter syntax, with no imports from existing `projectors.js` or `traceable.js`.

- [ ] **Step 4: Implement the independent target-syntax audit**

Implement `auditLayoutArtifact(input)` with per-target parsers for only the emitted subset. Unknown syntax, missing evidence, or an unparseable mapping fails closed; a trace marker alone never proves the parameter value.

- [ ] **Step 5: Run artifact tests and existing trace regression tests**

Run: `node --test packages/ui-ir/tests/layout-artifact-audit.test.mjs packages/ui-ir/tests/traceable-projection.test.mjs packages/ui-ir/tests/traceable-web.test.mjs`  
Expected: new isolated audit tests and unchanged existing traceability tests pass.

### Task 6: Implement Web Measurement and Runtime Geometry Adapter

**Files:**
- Create: `packages/ui-ir/src/layout-internal/web-measurement-adapter.js`
- Create: `packages/ui-ir/src/layout-internal/web-geometry-adapter.js`
- Create: `packages/ui-ir/tests/layout-runtime-web.test.mjs`
- Reuse: existing Playwright dependency and browser-test conventions in `packages/ui-ir/tests/workflow-web.integration.test.mjs`.

**Interfaces:**
- Measurement probe produces one \(M_e\) pack before lowering.
- Geometry adapter produces read-only \(G_e\) only after artifact audit and includes axis-keyed scroll plus optional paint-order observations.
- Geometry comparison consumes typed obligations and the manifest-pinned relation-specific tolerance profile.

- [ ] **Step 1: Write failing tests for Web observation boundaries**

Cover measurement probe records and canonical keys, viewport/environment identity, rects and axis-specific scroll extents, no source mutation, legal scroll-axis overflow, forbidden Linear/Grid overlap, allowed Overlay overlap, paint-order available/unavailable, and equality/strict/non-strict tolerance boundaries.

- [ ] **Step 2: Run focused tests and confirm they fail**

Run: `node --test packages/ui-ir/tests/layout-runtime-web.test.mjs`  
Expected: failures identify the absent browser adapters and geometry oracle.

- [ ] **Step 3: Implement Web leaf-measurement probe**

Collect only the approved \(M_e\) fields. The probe must not create a target artifact or claim to have observed \(G_e\).

- [ ] **Step 4: Implement runtime geometry collection and oracle**

Collect \(G_e\) only from an audited Web artifact. Keep `pass`, `violated`, `inconclusive`, and `unavailable` distinct; do not use static DOM/JSDOM as browser geometry evidence.

- [ ] **Step 5: Run focused Web runtime and integration tests**

Run: `node --test packages/ui-ir/tests/layout-runtime-web.test.mjs packages/ui-ir/tests/workflow-web.integration.test.mjs`  
Expected: the new browser adapter tests and existing Web workflow integration tests pass.

### Task 7: Add the Offline Synthetic Matrix

**Files:**
- Create: `packages/ui-ir/tests/fixtures/layout-2d/`
- Modify: `packages/ui-ir/tests/layout-verification.test.mjs`
- Create: `packages/ui-ir/tests/layout-internal-boundary.test.mjs`

- [ ] **Step 1: Create one deterministic fixture per approved matrix case**

Represent P1, P2, P3a, P3b, P4–P9, and N1–N10b as separate inputs with exactly one expected status each. Include source hashes, \(E\), measurement origin, target, adapter version, and assertion trace mapping in fixture metadata. N7c must use a complete deterministic degradation whose requested loss exceeds the declared budget and expect declaration `fail-closed`. Do not use hosted model outputs as fixtures.

- [ ] **Step 2: Add matrix runner tests**

Assert every case produces exactly its declared stage result; ensure the positive controls P1–P9 pass before any broader performance comparison is allowed.

- [ ] **Step 3: Run the offline matrix**

Run: `node --test packages/ui-ir/tests/layout-verification.test.mjs`  
Expected: every positive and negative fixture receives its single expected outcome and stage attribution.

- [ ] **Step 4: Verify public-boundary isolation**

Assert the implementation adds no exports to `index.js`, no declarations to `index.d.ts`, and no layout fields to the canonical schema. The new boundary test reads the public entry exports and confirms internal layout functions are absent; do not edit protected files to make the test pass.

- [ ] **Step 5: Run the offline matrix**

Run: `node --test packages/ui-ir/tests/layout-verification.test.mjs`  
Expected: each synthetic case, including N7c, receives exactly its declared stage result and attribution.

### Task 8: Final Verification and Research Handoff

**Files:**
- Modify only if approved: `packages/ui-ir/daily doc/Summary-2026-11-24.md`
- Verify: all files introduced or changed by Tasks 1–7.

- [ ] **Step 1: Run the required focused suites**

Run the semantic, measurement, capability, artifact, Web runtime, and verification test files together with `node --test packages/ui-ir/tests/layout-*.test.mjs`.

- [ ] **Step 2: Run repository-wide UI-IR tests, typecheck, build, and whitespace checks**

Run: `npm run test:ui-ir`  
Run: `npm run typecheck`  
Run: `npm run build`  
Run: `git diff --check`

- [ ] **Step 3: Inspect evidence outputs and changed-file scope**

Confirm the synthetic matrix is complete, all Native cases retain runtime `unavailable`, all degraded cases retain loss records, no Hosted call was made, and no historical archive was modified.

- [ ] **Step 4: Report only verified scope**

Separate implementation facts, test results, runtime observations, and research conclusions. Do not claim cross-platform pixel equivalence or model performance from the synthetic controls.

## Plan Self-Review

- **Spec coverage:** Tasks 1–2 cover measurement contracts, epistemic states, static and grounded semantics, candidate pruning, \(E\)-scope equivalence, deterministic representatives, and geometry obligations. Tasks 3–4 cover capability tri-state, lossBudget, pipeline order, Native runtime-unavailable routing, and terminal F outcomes. Tasks 5–7 cover isolated lowering/audit, Web \(M_e\)/\(G_e\), tolerance and paint-order observations, and the complete synthetic matrix including N7c. Task 8 covers verification and evidence-safe reporting.
- **Explicit gates:** Unit conversion, measurement wire format, tolerance calibration, and artifact audit methods are locked in the spec appendix. Existing canonical schema/API and the four protected core files remain unchanged for all Phase 1 tasks.
- **Scope:** No Three.js, screenshot-to-layout authority, design-tool importer, Hosted model evaluation, model training, or Native runtime adapter is included.
- **Placeholder check:** Every implementation task identifies files, interfaces, focused tests, and exact commands; unresolved decisions are listed as approval gates rather than implicit defaults.

