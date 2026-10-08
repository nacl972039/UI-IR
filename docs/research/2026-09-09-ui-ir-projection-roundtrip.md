# UI-IR 理论研究记录：投影验证与 RoundTrip 反例

日期：2026-09-09

## 研究问题

UI-IR 的 `Verify(artifact, K)` 是否能区分“生成代码包含组件关键词”和“生成代码保留了可执行结构与内容语义”？`RoundTrip(K)` 是否能保持 Asset 与行为图等 canonical channel？

## 实验

使用独立包 `packages/ui-ir` 构造包含 List、Text、Asset、State、Event、Transition、Binding 的文档，并执行：

```text
Normalize -> Project -> Verify
canonical ui-ir -> Normalize
```

对投影产物施加两种变异：

1. 将完整代码放进注释。
2. 替换所有源文本内容。

## 观察

初始验证器只匹配组件类型 marker，两个变异都被判定为通过。这说明 marker-only 验证会把注释和错误内容误认为语义保留。

canonical 文档重导入时，`Asset` 节点曾被归一化为普通 primitive，导致 `assetKind` 与 `source` 丢失；显式行为图字段本身可以保留。

## 修订

- 验证前移除代码注释，再匹配 projection marker。
- 将 Content 作为独立 channel，要求源文本出现在可执行产物中；缺失时生成 critical content loss。
- canonical `Asset` 输入走专用归一化分支，保留 `assetKind`、`source` 和 props。
- runtime 编译、设备运行和 screenshot diff 仍标记为 `unavailable`，不并入 schema score。

## 当前结论

UI link-to-code 的验证不能只有结构 marker。至少需要结构、内容和资产等通道的独立检查；RoundTrip 需要按 primitive/channel 检查，而不是只比较根节点和 children 数量。

这组结果支持“语义通道保留比视觉或关键词相似更重要”的研究假设，但尚不足以证明真实 Stitch 大规模泛化效果。
