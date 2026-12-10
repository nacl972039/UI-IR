# UI-IR LLM Harness v0.1

日期：2026-09-21

## 目的

本实验层研究：

```text
raw input
  -> existing LLM proposal
  -> structural validation
  -> semantic validation
  -> repair / clarification
  -> accepted UI-IR
  -> projector
  -> runtime evidence
```

它不训练新的基础模型，也不改变 canonical UI-IR schema、现有 projector 或 native evidence 边界。

## Contract

`runLlmUiIrHarness()` 保留以下阶段性结果：

- `input`：原始请求和实验输入；
- `proposal.raw`：模型返回的原始 proposal；
- `proposal.parsed`：去除 JSON fence 后解析的 proposal；
- `proposal.normalized`：通过现有 importer 归一化后的 UI-IR；
- `proposal.structural`：结构/schema 检查；
- `proposal.semantic`：channel completeness、引用一致性和冲突检查；
- `clarificationRecords`：未决歧义，不自动猜测；
- `repairAttempts`：每轮原始修复结果、验证结果和成功状态；
- `acceptedUiIr`：只有 accepted 或 pipeline inconclusive 时才进入投影链；
- `pipeline`：projection、verification、round-trip 和 runtime evidence；
- `lossReport`：generation、irCompleteness、projection、runtime、verifier 分层损失；
- `metrics`：不使用单一 overall score 覆盖 critical loss。

Harness status：

```text
accepted
needs-clarification
rejected
inconclusive
```

`inconclusive` 表示 proposal 已被接受，但运行时或验证证据不完整；它不是 pass。

## Validation boundary

### Structural validation

复用 `importUiIrDocument()` 和 `validateUiIrDocument()`，检查 proposal 是否可以归一化为当前 UI-IR 文档。

### Semantic validation

根据输入的 `expectedChannels` 检查以下 channel：

```text
structure
tokens
content
assets
slots
state
events
transitions
bindings
accessibility
```

同时检查：

- 重复 node id；
- 非数组 slot；
- transition 对不存在的 event/state 的引用；
- binding 对不存在 node/state/event 的引用；
- 输入显式提供的 `ambiguities` 和 `conflicts`。

缺失 channel 产生 `irCompleteness` loss；冲突产生 `rejected`；ambiguity 产生 `needs-clarification`。

### Projection and runtime

只有 accepted proposal 才能调用：

```text
projectUiIrWithEvidence
  -> verifyUiIrProjectionV1
  -> roundTripUiIrV1
```

Web runtime 缺失时保留 `inconclusive`，不转换为 pass。Native target 不在 v0.1 experiment 中扩展。

## Adapter boundary

`createOpenAiCompatibleProposalGenerator()` 是一个无第三方依赖的 HTTP adapter：

- 使用 Node 20+ 的 `fetch` 或注入的 `fetchImpl`；
- 支持 OpenAI-compatible `/chat/completions`；
- API key 只进入请求 header，不写入 result、metrics 或日志；
- 只返回 proposal content 和 token usage；
- provider failure 保留为调用错误，不伪装成 accepted proposal。

该 adapter 是模型输入层，不等于模型能力证明。真实模型实验仍需要固定 model、prompt、target、benchmark cases 和 projector。

## Metrics

每个 run 报告：

```text
schemaValidity
semanticCompleteness
clarificationRate
repairSuccess
acceptedProposal
projectorChannelRetention
runtimeWorkflowPassRate
criticalLossCount
falsePassRate
falseFailRate
tokenCost
latencyMs
retryCount
```

`aggregateLlmUiIrHarnessRuns()` 同时报告每个 loss stage 的 rate：

```text
generation
irCompleteness
projection
runtime
verifier
```

不能把这些 stage 合并成一个端到端总分。

## Current acceptance evidence

当前 v0.1 fixture tests 覆盖：

1. 完整 proposal accepted；
2. 缺失 state/events/transitions/bindings 被拒绝；
3. ambiguity 返回 `needs-clarification`；
4. repair 成功且不覆盖原始 proposal；
5. transition/binding 冲突被拒绝；
6. 只有 accepted proposal 进入 Web projection evidence chain；
7. 聚合报告保留分层 loss rates；
8. duplicate behavior ids 和 transition 对不存在 event/state 的引用被拒绝；transition `nodeId` 作为现有 fixture 中的逻辑作用域元数据保留，不单独作为 dangling reference 拒绝；
9. OpenAI-compatible proposal adapter 返回 proposal、usage 且不泄露 API key；
10. direct-code adapter 不发送 JSON `response_format`，provider wrapper 的 token usage 可回溯。

这些测试证明 contract 和边界行为，不证明任意外部 LLM 的生成质量，也不等于已经完成 12-case 的真实模型实验。

## Scope exclusions

v0.1 不做：

- 新基础模型训练或 fine-tuning；
- canonical UI-IR schema 冻结；
- projector 重写；
- screenshot-only 端到端正确性宣称；
- native compile/device/runtime 扩展；
- Stitch blocked samples 纳入统计；
- 把 `unknown`、`unavailable` 或 `inconclusive` 记为 pass。

## Next experiment gate

在真实模型实验前，需要固定：

```text
same input
same model
same target
same benchmark cases
same projector
same runtime workflow
```

对照组至少包括：

- `A`: LLM -> code；
- `C`: LLM -> constrained UI-IR -> validator -> projector；
- `D`: C + repair / clarification loop。

v0.1 harness 只提供可追溯的 C/D 执行边界；A 需要单独接入同一 provider 和独立 code-generation baseline，不能用 UI-IR projector 结果代替。
