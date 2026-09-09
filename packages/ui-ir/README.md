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

## Bidirectional research boundary

`roundTripUiIr(document, target)` is an evidence-producing experiment, not a losslessness claim. Its delta reports independently whether these channels are missing after projection and extraction:

`structure`, `tokens`, `content`, `assets`, `state`, `events`, `transitions`, `bindings`, `provenance`, and `lossBudget`.

The current Web extractor confirms generated text and image sources. It cannot reliably recover original parent/slot relationships, token references, state machines, event graphs, transitions, or bindings from the generated HTML marker format. Unsupported targets report the same limitation explicitly. This is the current boundary for `Code -> UI-IR`; native parsers and runtime validation remain future experiments.

For controlled Web experiments, `renderTraceableWebHtml(document)` emits an `application/ui-ir+json` trace manifest plus visible `data-ui-ir-id` and `data-ui-ir-kind` attributes. `extractUiIrFromCode` then restores the manifest channels and compares them with visible node ids, kinds, text, and image sources. A malformed manifest, changed visible evidence, or undeclared visible node becomes an explicit `web-trace` loss record. The manifest is an evidence map, not a cryptographic signature; it cannot prove artifact integrity without an external signing mechanism.

For controlled mutation experiments, pass `{ projectedCode }` to `roundTripUiIr` to analyze an edited artifact without regenerating it. The override is intentionally research-facing and does not change the default projection path.
