# @ui-paradigm/ui-ir

`@ui-paradigm/ui-ir` 是 UI Paradigm 研究工作台使用的独立 UI Intermediate Representation 模块。

## Link-to-code pipeline

```text
Stitch payload -> importUiIrDocument -> UI-IR -> platform projector -> Verify
```

```text
Code artifact -> extractUiIrFromCode -> recovered UI-IR -> RoundTrip delta
```

```js
import { importUiIrDocument, renderComposeKt } from "@ui-paradigm/ui-ir"

const document = importUiIrDocument(stitchPayload)
const composeSource = renderComposeKt(document)
```

导入结果保留 `provenance`、`extensions` 和 `lossBudget`。Stitch 中当前尚未有 canonical channel 的 `responsive`、`interaction` 等字段会保留原始数据，并生成显式 loss record。未知字段不会被静默删除。

当前验证是 schema/code-marker 级别。Compose、SwiftUI、Flutter 原生编译、设备运行和截图 diff 需要外部工具链，工具链不可用时应报告 `unavailable`，不能把它们混入 schema 分数。

## Semantic RoundTrip v1

v1 在不改变旧 `projectUiIr`、`verifyUiIrProjection` 和 `roundTripUiIr` 契约的前提下，增加严格语义 API：
- `projectUiIrWithEvidence` 返回 `artifact`、结构化 `capabilityContract` 和 `evidenceMap`。
- `verifyUiIrProjectionV1` 分开判断 declaration、artifact 和 runtime 三层证据；顶层结果为 `pass`、`fail` 或 `inconclusive`。
- `roundTripUiIrV1` 返回 source/extracted channel、`channelDelta` 和四态等价性：`lossless`、`partial`、`inconclusive`、`failed`。

Capability contract 的每个 channel 声明 `support`（`full`、`partial`、`none`）、可用 `evidence` 层级，以及 `maxVerification`。缺少声明不会自动批准 loss。`lossBudget.allowed` 可以按 channel 名或精确 path 批准预期损失。

Evidence map 是从 source path 到 artifact locator 的可审计映射，不是密码学签名。它能帮助发现可见产物与 UI-IR 的不一致，但不能证明代码已经编译、运行或通过截图比较。

Runtime `unavailable` 不等于 pass：没有调用方提供的 runtime observation 时，验证最多为 `inconclusive`。只有所有 active channel 都 retained、没有未批准 critical loss，并且不需要 runtime 证据时，才能声称 target-specific `lossless`。

`src/runtime-web.js` is a Node-only DOM simulation. It uses JSDOM with scripts and external resource loading disabled. Its `mode: "dom-simulation"` and `scope: "traceable-visible-dom"` cover marker presence/kinds, declared text, and image sources inside marker wrappers. Slots remain artifact evidence; behavior needs an executable interaction scenario. It does not prove browser layout, rendering, screenshots, resource loading, script success, or native device behavior.

Pass a source-authoritative `createUiIrTraceManifest(document, "web")` to `verifyUiIrWebRuntime`, then convert the raw result with `adaptUiIrWebRuntimeObservation` before supplying it as V1 `observation`. A projection `evidenceMap` is not a trace manifest. Keep the runtime module outside browser imports and use explicit `requiredRuntimeChannels` for the DOM channels an experiment needs. Trace manifests and evidence maps are not signatures.

当前 Web trace manifest 可以恢复 intent、tokens、行为数组、provenance 等源数据，并检查可见文本、资产和节点 marker。普通 HTML 只能做受限抽取；Compose、SwiftUI、Flutter 的反向抽取目前没有原生 parser，因此不得声称 `lossless`。

## Bidirectional research boundary

`roundTripUiIr(document, target)` is an evidence-producing experiment, not a losslessness claim. Its delta reports independently whether these channels are missing after projection and extraction:

`structure`, `tokens`, `content`, `assets`, `state`, `events`, `transitions`, `bindings`, `provenance`, and `lossBudget`.

The current Web extractor confirms generated text and image sources. It cannot reliably recover original parent/slot relationships, token references, state machines, event graphs, transitions, or bindings from the generated HTML marker format. Unsupported targets report the same limitation explicitly. This is the current boundary for `Code -> UI-IR`; native parsers and runtime validation remain future experiments.

For controlled Web experiments, `renderTraceableWebHtml(document)` emits an `application/ui-ir+json` trace manifest plus visible `data-ui-ir-id` and `data-ui-ir-kind` attributes. `extractUiIrFromCode` then restores the manifest channels and compares them with visible node ids, kinds, text, and image sources. A malformed manifest, changed visible evidence, or undeclared visible node becomes an explicit `web-trace` loss record. The manifest is an evidence map, not a cryptographic signature; it cannot prove artifact integrity without an external signing mechanism.

For controlled mutation experiments, pass `{ projectedCode }` to `roundTripUiIr` to analyze an edited artifact without regenerating it. The override is intentionally research-facing and does not change the default projection path.

## Cross-platform trace evidence

`createTraceableProjection(document, target)` packages a projected artifact with the evidence required by the current experiment:

- Web uses an inline `application/ui-ir+json` manifest and visible `data-ui-ir-id` / `data-ui-ir-kind` attributes.
- Compose, SwiftUI, and Flutter use a source artifact plus a sidecar `<name>.<target>.ui-ir.json` manifest. The sidecar includes an `fnv1a32` artifact digest for lightweight change detection.

`verifyTraceableProjection(artifact, manifest, target)` validates the manifest version, target, UI-IR document, native digest algorithm, and (for Web) visible text, asset sources, node ids, and node kinds. Missing or unsupported native digests and visible Web mismatches become explicit loss records.

This evidence package is not a cryptographic signature. FNV-1a is a non-security change detector, and the sidecar does not prove that Compose, SwiftUI, or Flutter code compiles, runs on a device, or matches a screenshot. Those remain separate runtime experiments.

## Research Evidence Protocol v1

The research protocol is exposed by the package root and keeps the canonical UI-IR schema extensible:

```js
import {
  createBenchmarkManifest,
  createEvidenceRun,
  createMetricVector,
  aggregateEvidenceRuns,
} from "@ui-paradigm/ui-ir"
```

`createBenchmarkManifest` records deterministic source/artifact digests, active channels, workflow, viewport, resource policy, runtime requirements, and loss budget. `createEvidenceRun` keeps declaration, artifact, and runtime verdicts separate. `aggregateEvidenceRuns` reports macro metrics, critical-loss rate, unavailable rate, and deterministic bootstrap intervals. `unavailable` is never converted to `pass`.

Node-only experiment entrypoints are deliberately separate from browser imports:

- `@ui-paradigm/ui-ir/web-evidence` runs a traceable Web projection, Chromium workflow, optional PNG visual check, V1 verification, and MetricVector.
- `@ui-paradigm/ui-ir/visual-web` captures fixed screenshots and compares non-interlaced PNG pixels.
- `@ui-paradigm/ui-ir/native-runtime` reports Compose/Flutter/SwiftUI execution evidence; source markers and sidecar digests do not count as runtime proof.

The standard benchmark also exposes `createStandardUiIrAblationCases` for controlled removal of `slots`, `state`, `events`, `transitions`, `bindings`, and `accessibility` without changing unrelated channels.

Dataset evidence can be archived from an existing manifest and EvidenceRun/MetricVector JSON array without recomputing the underlying observations:

```powershell
node scripts/research/dataset-experiment-runner.mjs `
  --manifest <dataset-manifest.json> `
  --runs <evidence-runs.json> `
  --output <archive-directory>
```

Native execution remains an explicit CI concern. The runner emits `unavailable` when the target toolchain or execution flag is absent:

```powershell
node scripts/research/native-evidence-runner.mjs `
  --target compose|flutter|swiftui `
  --input <case-manifest.json> `
  --output <evidence-run.json>
```
