# UI-IR 理论研究记录：Code → UI-IR 的通道边界

日期：2026-09-09

## 研究问题

在 `Design → UI-IR → Code → UI-IR` 的闭环中，当前 Web 投影产物能够反向恢复哪些语义？反向结果应该如何报告，才能避免把“抽取到几个文本节点”误判成无损恢复？

## 实验设置

使用独立包 `packages/ui-ir` 构造 UI-IR 文档，包含：

- Screen / Container / Component 结构
- Token 引用
- Content 文案
- Image Asset
- State
- Event
- Transition
- Binding
- Provenance
- Loss budget

执行：

```text
Normalize -> Project(web) -> extractUiIrFromCode -> RoundTrip delta
```

`roundTripUiIr` 将差异拆成独立通道：

```text
structure
tokens
content
assets
state
events
transitions
bindings
provenance
lossBudget
```

## 已确认的能力

当前 Web marker extractor 可以确认：

1. 生成 HTML 中存在的文本内容。
2. 生成 HTML 中存在的图片 `src`。
3. 反向结果的来源工具、目标平台和抽取器版本。
4. 无法解释的结构关系可以通过显式 loss record 记录，而不是静默丢弃。

新增的 traceable Web 实验在 HTML 中写入 `application/ui-ir+json` manifest，并为可见节点写入 `data-ui-ir-id` 与 `data-ui-ir-kind`。在该模式下，提取器可以从 manifest 恢复：

- tokens
- states
- events
- transitions
- bindings
- provenance

同时，提取器会把 manifest 中的节点与可见 HTML 的 id、kind、文本和图片 `src` 做证据比对。manifest 只提供可验证的证据映射，不是密码学完整性证明；没有外部签名时，系统不能证明 manifest 本身没有被篡改。

## 已确认的限制

当前 HTML marker 不能可靠恢复：

1. 原始父子层级和 slot 关系。
2. Token 的引用路径和语义值。
3. State 的定义、默认值及状态机边界。
4. Event 的触发条件与事件处理器。
5. Transition 的 `from`、`to` 和事件关联。
6. Binding 的源、目标和更新模式。
7. 原始 provenance 与 loss budget 的完整来源信息。

因此，`Code → UI-IR` 当前只能证明部分内容和资产通道被恢复，不能宣称 UI-IR 被无损重建。`lossless = false` 是当前实现对未知语义的保守结论，不代表目标代码视觉上一定错误。

## 反例：投影产物被修改

在保留同一份源 UI-IR 的条件下，将 Web 产物中的文本 `Hello` 替换为 `Changed`，将图片地址 `asset://hero` 替换为 `asset://other`，再执行反向抽取。RoundTrip delta 分别报告：

```text
content
assets
```

这说明内容和资产不能只按节点数量判断，必须比较可观察值的多重集合。重复文本或重复资产也必须逐项匹配，避免“存在一个相同值”掩盖另一个值已经丢失。

在 traceable Web 模式中，如果只修改可见 HTML 中的文本而不修改 manifest，提取器会生成 `web-trace` loss record，例如 `screen.title.text`，并将 `lossless` 置为 `false`。如果修改可见图片地址，也会生成 `screen.<nodeId>.source` 的资产 loss。反向修改 manifest 本身同样会暴露声明层与可见产物层的不一致。这证明证据映射可以发现两层之间的不一致，但不能替代运行时行为验证。

实验还覆盖了两个安全边界：当 trace manifest 存在但 JSON 损坏或版本不支持时，系统报告 `code.manifest` 的显式错误，不再静默降级为普通 marker 抽取；当可见 HTML 增加了未在 manifest 声明的 `data-ui-ir-id` 节点时，系统报告该节点的 structure loss。这样可以区分“证据缺失”“证据与页面不一致”和“页面出现未声明结构”三类问题。

## 理论含义

反向闭环的最小可行验证单位不是根节点数量，也不是组件关键词命中，而是通道级 delta。只要把所有行为字段压成一个 `behavior` 标记，就无法区分“状态丢失”和“绑定丢失”，也无法指导下一轮 schema、adapter 或 extractor 修订。

这项实验支持以下暂定判断：

> UI-IR 的可逆性必须按语义通道声明；对当前工具链无法观察到的通道，系统必须输出显式缺失记录，而不是从视觉相似或 marker 命中推断无损。

## 下一步实验

1. 比较 marker-free HTML 与 annotated HTML 的差异，并量化额外证据字段对反向恢复率的影响。
2. 设计 Compose、SwiftUI、Flutter 的代码抽取器，分别记录可观察能力边界。
3. 使用真实 Stitch 导出样本验证 slot、responsive 和 interaction 字段的保留率。
4. 将 channel delta 与运行时编译、截图 diff 分开，避免把 schema 级证据误报为真实平台泛化效果。
