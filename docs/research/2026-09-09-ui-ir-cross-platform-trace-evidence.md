# UI-IR 理论研究记录：跨平台投影的可追踪证据边界

日期：2026-09-09

## 研究问题

在 `Project(K, target) -> artifact` 之后，如何为 Web、Compose、SwiftUI 和 Flutter 提供同一套可审计证据，同时不把源代码 marker、静态摘要或 sidecar 清单误报成真实运行时保真？

## 假设

跨平台证据不能采用单一载体：Web 可以观察生成后的 DOM，因此适合使用内联 manifest 与可见节点属性；原生代码当前没有统一的运行时抽取器，因此只能把源 artifact 与独立 sidecar manifest 配对，并把它们明确标记为 source mapping evidence。

## 实验设置

独立包 `packages/ui-ir` 新增：

- `createTraceableProjection(document, target)`
- `verifyTraceableProjection(artifact, manifest, target)`
- `createUiIrTraceManifest(document, target)`

证据模式分为：

1. `inline-visible`：Web manifest、节点 id/kind、可见文本和图片来源。
2. `sidecar-source`：Compose、SwiftUI、Flutter 源 artifact、UI-IR sidecar 和 `fnv1a32` 摘要。

## 观察

验证器能够发现：

- 原生 artifact 被修改。
- 原生 sidecar 缺少摘要。
- 原生 sidecar 声明未知摘要算法。
- Web 可见文本被修改。
- Web 节点 id/kind、图片来源或未声明节点与 manifest 不一致。
- 清单 JSON 损坏、版本不支持或目标平台不匹配。

这些失败被转换为显式 loss record，而不是返回一个无条件通过的 `evidenceValid`。

## 理论含义

`Verify(artifact, K)` 至少要区分三层证据：

1. **声明层**：manifest 是否包含正确版本、目标和 UI-IR 文档。
2. **产物层**：artifact 是否仍与声明的源映射一致；Web 还要比较可见证据。
3. **运行层**：代码是否真正编译、运行并产生一致截图。

本实验只覆盖前两层。将 sidecar 或 FNV 摘要当成运行层证明会造成验证器逻辑越界。

## 限制

- FNV-1a 32-bit 只用于轻量变更检测，不是密码学签名或防篡改机制。
- 原生目标没有真实 Compose、SwiftUI、Flutter 编译、设备运行或截图 diff。
- Web manifest 本身仍可被同时篡改；当前实现没有外部签名和可信密钥。
- source mapping evidence 不证明行为状态机在目标平台运行时保持一致。

## 下一步修订

1. 为四个平台定义独立的 compile/runtime/screenshot evidence adapter。
2. 将证据报告拆成 declaration、artifact、runtime 三个 verdict，避免单一布尔值覆盖不同证据层。
3. 比较 marker-free、inline manifest、sidecar manifest 和签名 manifest 的通道恢复率。
4. 用真实 Stitch 导出样本评估 responsive、slot、interaction 和 accessibility 通道的保留率。
