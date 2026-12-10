# UI-IR LLM Harness v0.2 Research Protocol

日期：2026-09-21

## 研究问题

在固定输入、模型、目标平台、benchmark、projector、runtime workflow 和 prompt policy 的条件下，验证：

```text
validation + constrained generation + repair/clarification
```

是否能够提高 LLM 产生可验证 UI-IR 的稳定性，并将以下损失分开归因：

```text
generation
irCompleteness
projection
runtime
verifier
```

本阶段不训练新的基础模型，不冻结 canonical UI-IR schema，不重写 projector，不扩展 native，不纳入 Stitch blocked 数据。

## 实验组

| Group | Pipeline | 作用 |
| --- | --- | --- |
| A | `LLM -> direct code -> runtime workflow` | direct-code baseline |
| C | `LLM -> constrained UI-IR -> validator -> projector -> evidence` | constrained proposal |
| D | `C + repair / clarification loop` | repair and clarification |

B 组（free-form UI-IR without the constrained validation boundary）不进入本阶段正式统计。

正式 benchmark 为 12 个 eligible synthetic Web cases。Stitch 样本保持 blocked，native 证据保持 out of scope。

## 固定变量

每次实验必须记录：

```text
same input
same model
same target
same benchmark cases
same projector
same runtime workflow
same prompt policy
temperature
context length
seed
```

每个 case 的 `experimentManifest` 记录：

```text
experimentId
caseId
group
model metadata
provider metadata
promptDigest
inputDigest
target
projectorVersion
validatorVersion
runtimeWorkflowVersion
environment
seed
temperature
contextLength
```

manifest 不保存完整 prompt、完整敏感 input、API key 或本地私密路径。

## Harness Contract

每次运行必须保留以下阶段：

```text
raw input
raw model proposal
parsed proposal
normalized proposal
structural validation
semantic validation
clarification records
repair attempts
accepted UI-IR
projection evidence
runtime evidence
loss report
metrics
experiment manifest
```

状态固定为：

```text
accepted
needs-clarification
rejected
inconclusive
```

修复 proposal 不覆盖原始 proposal。只有 `accepted` 或已接受但证据不完整的 `inconclusive` proposal 才能进入 projection pipeline；`inconclusive` 不是 pass。

## Semantic boundary

Validator 分为三层：

1. **Structural validation**：复用现有 importer 和 UI-IR document validator。
2. **Semantic completeness validation**：根据输入声明检查 `structure`、`tokens`、`content`、`assets`、`slots`、`state`、`events`、`transitions`、`bindings`、`accessibility`。
3. **Conflict and ambiguity validation**：检查重复 id、slot shape、transition/event/state 引用、binding 引用和输入显式冲突。

无法唯一确定用户意图时返回 `needs-clarification`，不得自动猜测。

Transition `nodeId` 在当前 protocol 中视为行为作用域元数据，不单独作为 dangling reference 拒绝；event/state 引用仍必须一致。

## Local and remote inference host

Harness 支持本机或局域网 inference host：

```text
controller:
  Harness
  validator
  projector
  Chromium workflow
  evidence archive

inference host:
  Ollama or llama.cpp
  OpenAI-compatible /v1 endpoint
```

建议当前 RTX 3050 设备承担 controller，RTX 4070 设备承担 inference host。主实验先固定一个 3B–4B Q4 模型；如果 4070 host 稳定，再增加 7B–8B Q4 作为第二模型对照。不同 host 的结果必须分别记录 hardware profile 和 endpoint metadata。

provider failure、网络不可达、runtime 不可用必须保留为错误或 `inconclusive`，不能伪装成 accepted。

## Metrics

每个 case 报告：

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

A 组不适用的 UI-IR projector 指标使用 `null` / `not-applicable`，不写成 0。

汇总时按 `caseId` 聚类，不把同一 case 的 retry 当作独立样本。比例可报告 Wilson interval 或 bootstrap interval；latency/token cost 报告 median、IQR 和极值。

## Research Mode / Product Mode

Research Mode 保存完整 proposal、validation issues、repair trace、evidence 和 loss attribution。

Product Mode 只暴露：

```text
status
missingChannels
clarificationRequired
repairAttemptCount
projectionLosses
runtimeEvidenceStatus
```

Product Mode 不隐藏 rejected 或 needs-clarification，也不把内部研究指标解释为端到端质量承诺。

## 阶段决策门

继续 Harness 优化的条件：

- D 在 interactive cases 上提升 semantic completeness；
- repair 恢复至少一个真实缺失的 state 或 behavior channel；
- clarification 阻止模糊需求自动通过；
- false-pass 不增加；
- generation loss 与 projection loss 可稳定区分。

进入第二模型对照的条件：

```text
same harness
same validator
same benchmark
same projector
same runtime workflow
```

只有多个模型在相同条件下重复出现相同语义遗漏，才考虑窄领域 `UI-IR Proposal Model` 的 fine-tuning。不得直接训练新的通用基础模型。

## 当前实现入口

```text
packages/ui-ir/src/llm-harness.js
scripts/research/llm-uiir-harness-runner.mjs
```

fixture smoke：

```powershell
npm run research:llm-harness -- --group C --mode fixture
npm run research:llm-harness -- --group D --mode fixture
```

真实 provider：

```powershell
$env:LLM_BASE_URL = "http://<inference-host>:11434/v1"
$env:LLM_MODEL = "<exact-model-name>"
npm run research:llm-harness -- --group C --mode provider
```

远程 inference host 只应通过受控局域网或 VPN 暴露；不要把本地 server 直接开放到公网。
