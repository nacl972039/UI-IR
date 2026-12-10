# UI-IR 理论研究记录：标准 benchmark 的首个基线观察

日期：2026-09-09

## 研究问题

当 UI-IR 同时覆盖静态页面、可复用卡片和交互表单时，单一平均分是否足以说明跨平台语义保留能力？

## 实验设置

运行独立包的标准 benchmark：

```text
runStandardUiIrBenchmark()
```

实验包含：

- 3 个 case family：`static-page`、`reusable-card`、`interactive-form`
- 4 个目标：Compose、SwiftUI、Flutter、Web
- 共 12 个 schema-level projection cases
- baseline：screenshot-only、structure-only-ir、token-only-export、ui-ir-full-channel

本次实验没有接入原生编译、设备运行或截图 diff。

## 观察

当前结果：

| 指标 | 结果 |
|---|---:|
| case 数量 | 12 |
| 通过 | 4 |
| 失败 | 8 |
| 平均分 | 0.88 |
| 需要理论修订 | 是 |

四个通过案例全部来自 `static-page`，四个平台各通过一个。`reusable-card` 在四个平台均因 `slots` 能力未声明而失败；`interactive-form` 在四个平台均因 `state`、`events`、`transitions`、`bindings` 能力未声明而失败。

## 研究含义

平均分 `0.88` 高于当前实验阈值，但 8 个案例仍有 critical loss。这说明平均分不能替代 loss gate：

```text
overallScore >= 0.85 不是充分条件
criticalLossCount == 0 仍是必要条件
```

同时，四个平台出现相同缺口，当前更像是共享 UI-IR capability contract 或 projector 设计缺口，而不是某一个平台的失败。这个结果支持先修订 schema / capability contract，再做平台专项优化的研究顺序。

## baseline 边界

baseline 的 coverage 是语义通道覆盖的源级比较，不是视觉质量、编译成功率或运行时正确率。`ui-ir-full-channel` 的 coverage 为 1 只表示源文档携带了对应通道，不表示四个平台已经无损实现这些通道。

## 当前结论

首个标准 benchmark 不支持“UI-IR 已达到 85% 真实泛化”的结论。它支持更窄的工程判断：

1. 静态结构、内容、资产和 token 相关 projection 在现有 marker 验证下可以通过小型样例。
2. slot 和交互行为是当前最稳定的理论缺口。
3. 平均分必须与 critical loss、capability snapshot 和 case-level verdict 一起报告。

## 下一步实验

1. 为 slot、state、event、transition、binding 定义最小可执行 target contract，而不是只在 capability matrix 中标记支持。
2. 为每个平台增加可运行的状态和事件 fixture。
3. 将 12 个 schema-level cases 接入真实编译、运行和截图 diff。
4. 记录每个 case 的 declaration、artifact、runtime 三层证据，避免把 source-level pass 当成端到端 pass。
