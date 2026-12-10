# UI-IR Semantic RoundTrip v1

日期：2026-09-09

## 目标

UI-IR v1 将 `K = <A, S, T, B, P, L>` 落实为一个带证据的语义编译管线：

```text
Normalize(K) -> ProjectWithEvidence(K, target) -> Verify_v1 -> RoundTrip_v1
```

旧字符串投影和旧二态验证继续作为兼容适配器；严格语义判断由 v1 API 承载。

## Canonical intent 与行为

规范化文档始终包含一等字段：

```json
{"intent":{"goal":null,"constraints":[]}}
```

历史 `extensions.intent` 会迁移到该字段；未知扩展字段保留。行为的 canonical storage 仍是 `states`、`events`、`transitions`、`bindings` 四组数组。`summarizeUiIrBehavior` 提供派生行为图视图，按 `id`、`name`、`value` 解析引用，并将 dangling reference 作为诊断返回，不改写数组。

## Capability contract 与 evidence map

投影算子返回：

```text
{ target, artifact, capabilityContract, evidenceMap }
```

contract 的 channel 记录支持程度、声明/产物/runtime 证据层级和最大验证层级。evidence map 的 entry 记录 source path、artifact locator、各层证据和 `retained | lost | unknown | unobserved` 状态。它是可审计 provenance，不是签名或防篡改机制。

Web 默认生成 traceable HTML，节点使用 `[data-ui-ir-id="..."]`。原生目标生成 marker/text-search evidence，但由于没有真实编译器和设备运行时，状态保持保守。

## 三层验证与 loss budget

`verifyUiIrProjectionV1` 分开报告：

1. declaration：contract 版本、target、evidence map 的声明一致性；
2. artifact：静态 artifact 与 evidence map 的一致性；
3. runtime：调用方 observation，缺失时为 `unavailable`。

未批准的 critical loss 使顶层 verdict 为 `fail`。没有未批准 critical loss 但存在 unknown/unobserved 或 runtime unavailable 时为 `inconclusive`。`lossBudget.allowed` 支持 channel 名和精确 path；能力未声明不能视为已批准损失。

## 四态 RoundTrip

`roundTripUiIrV1` 执行：

```text
ProjectWithEvidence -> Extract -> Verify_v1 -> channelDelta
```

四态定义如下：

- `lossless`：所有 active channel retained，无未批准 critical loss，且不需要 runtime 证据；
- `partial`：存在明确损失，但每项都由 source loss budget 批准；
- `inconclusive`：没有未批准 critical loss，但仍有 unknown/unobserved 或 runtime unavailable；
- `failed`：存在未批准 critical loss，或 declaration/artifact/runtime 明确失败。

等价性使用 canonical semantic equivalence，不使用 JSON 字节级相等。`projectedCode` override 用于可重复的文本、资产和 marker 变异实验。

## 当前边界

Traceable Web 静态页面可以在不依赖 runtime 的条件下证明可见节点、文本和资产的 target-specific 保留；行为仍需 runtime observation 才能从“未知”升级。普通 Web 抽取无法可靠恢复原始父子/slot 关系、token 引用和行为图。原生代码反向抽取属于受限能力，当前实现不会把它误报为 `lossless`。
