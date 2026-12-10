# UI-IR Measurement Validity Audit v1.2

日期：2026-09-29
范围：只读审计 `research-robustness-v1.1` 最新 external-observable cluster mutation 结果。
主统计归档：`outputs/research-robustness-v1.1/mutation-summary-external-visible-cluster-v1.1.json`

## 1. 审计问题与边界

本次审计检查 4 个 `content false-fail` 是否足以证明 content verifier 失效，并区分：

- mutation 是否实际应用；
- expected `content` channel 是否有直接外部可观察断言；
- 总体失败是否由其他 channel 的 loss 触发；
- runtime / workflow 是否提供了足够的归因证据。

本次只读取既有统计文件、case archive 和相关判定代码。不修改 runner、verifier、fixture、公共 API 或历史输出，不重新运行 mutation batch。原始归档中的检测标签和统计数值保持不变。

## 2. 统计快照

主统计文件记录：

| 项目 | 数值 |
| --- | ---: |
| Eligible cases / `baseCaseId` clusters | 12 |
| Mutation candidates | 108 |
| Applicable mutations | 50 |
| `not-applicable` mutations | 58 |
| Detected | 46 |
| False-pass | 0 |
| False-fail | 4 |
| Cluster-macro detection recall | 0.8472 |
| Cluster-macro false-fail rate | 0.1528 |

Entry-level `46 / 50` 与 `baseCaseId` cluster-macro recall `0.8472` 是不同统计口径，不应互换。Cluster bootstrap 使用 256 次重采样、固定 seed `ui-ir-web-v1.1-visible-cluster`；detection recall 的 95% 区间为 `[0.7222, 0.9722]`，false-fail rate 的 95% 区间为 `[0.0417, 0.2639]`。

本报告只把 `mutation-summary-external-visible-cluster-v1.1.json` 作为本次最新 external-observable cluster 统计来源。历史 runtime-hook、较早 external-observable 和非 cluster 汇总均保留为独立历史批次，不混算。

## 3. 四个 content false-fail 的逐案检查

审计归档均位于 `outputs/research-robustness-v1.1/mutations-external-visible-v1.1/`：

| Case | Mutation | 目标 channel | 顶层 Verify | Content channel | Slots channel | Workflow steps / assertions | Runtime |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `reusable-card.web.baseline` | text / applied | content | fail | unknown | lost | 0 / 0 | unavailable |
| `reusable-card.web.long-copy` | text / applied | content | fail | unknown | lost | 0 / 0 | unavailable |
| `reusable-card.web.asset-density` | text / applied | content | fail | unknown | lost | 0 / 0 | unavailable |
| `reusable-card.web.accessibility` | text / applied | content | fail | unknown | lost | 0 / 0 | unavailable |

逐案读取了 `mutation.json`、`benchmark-manifest.json`、`workflow-observation.json`、`runtime-observation.json`、`verification-report.json`、`metrics.json` 和 `projected-artifact.html`。四个归档都记录 mutation `applied=true`、expected channel 为 `content`；manifest 中 workflow 没有 steps 或 assertions；workflow 的 scenarios 没有执行断言。Runtime observation 将各 channel 保留为 `unavailable`。

四个 Verify 报告均将 `slots` loss 记录为未批准的 critical loss，导致总体 verdict 为 `fail`；对应的 `content` channel 为 `unknown`，而不是明确的 `lost`。Workflow observation 虽将无步骤、无断言的 scenario 标为 `pass`，这属于空执行结果，不是 content runtime 通过证据。因此：

| 归因维度 | 审计结论 |
| --- | --- |
| Mutation application | `confirmed` |
| Slots collateral loss | `observed` |
| Content-channel attribution | `inconclusive` |
| Runtime / workflow attribution evidence | `insufficient` |

Visual comparison 均记录差异，但它只作为辅助观测。没有目标 content 的外部断言时，不能仅凭视觉差异将 content channel 判定为已被独立定位。

## 4. False-fail 标签的含义与结论

`packages/ui-ir/src/robustness.js` 中的 `evaluateMutationDetection` 在目标 channel 未被定位且总体结果为 `fail` 时标记 `falseFail=true`。因此，非目标 channel（本批次为 `slots`）触发的总体失败可以传播为预期 `content` mutation 的 false-fail 标签。

对这四个案例，标签表示“总体 verifier 失败，但没有定位预期 content channel”，不等同于已经证明 content verifier 对一个可观察 content mutation 漏检。更精确的研究解释为：

> **collateral-failure-induced false-fail；content attribution inconclusive。**

此解释不改变原始记录中的 `falseFail=true`、4 个 false-fail 计数、entry-level 结果或 cluster-macro 指标；也不把 `unknown`、`unavailable` 或 `inconclusive` 升级为 `pass`。当前证据支持的是归因不足，尚不能单独定位为 verifier bug、fixture 问题或 projector 问题。

## 5. 后续决策门

本次完成的是只读归因审计，不是测量链路修复。若后续启动独立 R3.1：

1. 为 reusable-card 的 content mutation 提供明确、外部可观察的 content assertion；
2. 让 mutation 判定将 expected-channel attribution 与总体 verification verdict 分开报告；
3. 用独立输出目录重新运行相关 mutation batch，保留 mutation application、外部 assertion、collateral losses 与 `baseCaseId` cluster 统计；
4. 在新结果通过审计前，不修改或覆盖 v1.1 历史结果。

该后续工作不改变当前 R1 状态，也不满足 R2 的前置条件。R2 runtime-id 对齐仍为 `not-started`。
