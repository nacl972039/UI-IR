# UI-IR 全项目统筹与 Research 路线图

> 状态快照：2026-09-29
> 定位：项目总控与决策门；不是新的 schema 规范、实验结果或产品承诺。
> 语言约定：说明使用中文；目录、协议字段和代码标识沿用英文。

## 1. 项目目标与统筹原则

项目包含两条有关联、但不能混成一个完成度指标的主线：

1. **产品线**：平台无关 UI 编辑器、结构化设计数据、AI 辅助迭代与目标平台预览/代码生成。
2. **研究线**：检验 UI-IR 的语义通道契约、跨平台投影、分层证据验证和损失归因是否可重复、可解释、可外部验证。

研究线当前优先。产品工作作为支撑，优先解决阻碍研究复现、输入质量、工具链或用户评估的问题。产品可用性不能替代研究证据；研究 Harness 的 `accepted` 也不能作为产品质量承诺。

项目研究主张应围绕“可审计的语义通道与分层证据”收敛，而不是声称“采用中间表示”本身新颖。新颖性、可发表性和专利性均保持待验证。

### 固定证据边界

```text
LLM intent / proposal
        !=
UI-IR Normalize / Validate / Project / Verify
        !=
browser or native runtime
        !=
visual comparison
```

- `unknown`、`unobserved`、`unavailable`、`not-applicable`、`inconclusive`、`blocked` 分开保留，不升级成 `pass`。
- Web DOM / workflow、JSDOM、native source marker、sidecar digest 和 screenshot diff 各有不同证据等级，不能彼此代替。
- A/C/D 一轮只改变一个 prompt 或流程变量；模型、输入、target、benchmark、projector、runtime workflow 固定并写入 manifest。
- 以 case / `baseCaseId` 为统计单位；retry 不是独立样本。报告分母、适用性、置信区间和失败案例。
- 旧实验目录只读；新变量使用新 `promptPolicy` 和新输出目录。
- `packages/ui-ir` 是当前研究主路径；不默认将其改动同步到 `src/ui-ir`。

## 2. 当前基线与证据状态

### 2.1 工作区快照

| 工作流 | 当前状态 | 现有证据 / 边界 |
| --- | --- | --- |
| 产品编辑器与服务端 | 原型与主要交互流程已存在；发布成熟度未审计 | 项目 README 描述 React/Vite 编辑器、结构化 JSON 编辑、Web 预览、AI 接口和服务端护栏。需要按实际代码、测试和用户验收逐项核对，README 描述不等于每条用户路径已通过。 |
| UI-IR package | 研究版本已形成 | 包含 importer、Normalize、Web/Compose/Flutter/SwiftUI projector、验证与研究协议。Canonical schema 尚未冻结为最终标准。 |
| Web evidence | 研究闭环已形成 | declaration、artifact、runtime 与 visual 分层；外部可观察 workflow 已实现，但 oracle 覆盖和 content 检测仍有限。 |
| Native evidence | runner / CI 结构已建立；真实执行未证实 | 当前本地 Windows archive 中 Compose、Flutter、SwiftUI 的 compile、runtime、semanticTree、screenshot 均为 `unavailable`。应由对应工具链环境重新运行。 |
| Web dataset | 小规模受控集合已归档 | 12 个 synthetic Web base cases，来自 static-page、reusable-card、interactive-form 三类；不能据此主张真实分布或 held-out 泛化。 |
| Stitch / 外部样本 | `blocked` | 授权、隐私、许可、稳定来源标识和 provenance 门槛满足前不得纳入 pass/fail 或泛化统计。 |
| LLM Harness | v0.2，真实模型诊断已启动 | 记录 generation、IR completeness、repair、projection、runtime、verifier；A 为 direct-code 负对照，C 为 constrained proposal，D 为 repair/clarification。 |
| 文献与论文主张 | 初步研究记录存在；证据矩阵未完成 | 已有外部证据综合，但 LLM 文献表仍是 scaffold。prior art、新颖性和论文贡献尚未完成核验。 |

### 2.2 已有 Web 鲁棒性证据

v1.1 external-observable mutation 归档覆盖 12 个 synthetic base cases、9 类 mutation，共 108 个候选；50 个适用，58 个 `not-applicable`。适用项中检测到 46/50；cluster-macro detection recall 为 `0.8472`，false-pass 为 `0`，false-fail 为 `0.1528`。Content 的 channel-level detection recall 为 `0.6667`。

解释范围限定为：**在当前 mutation、适用性规则和已声明外部 oracle 下的 verifier 检测结果**。它不等同于真实模型缺陷率、projector 独立错误率或生产环境安全保证。历史 runtime-hook 结果与 external-observable 结果必须分开报告。

归档与说明：

- `outputs/research-robustness-v1.1/mutation-summary-external-visible-cluster-v1.1.json`
- `docs/research/2026-09-19-ui-ir-robustness-package-v1.1.md`
- `docs/research/2026-09-19-ui-ir-evidence-robustness-audit-v1.1.md`

### 2.3 RTX 4070 LLM Harness 检查点

当前仓库有多个历史输出目录，按实验配置和 manifest 识别检查点，不能只按目录个数推算独立实验轮次：

| 检查点 | 当前解释 | 处理 |
| --- | --- | --- |
| `rtx4070` / `rtx4070-original` / `rtx4070-smoke*` | 原始基线及其 smoke / 对照归档 | 只读；以各自 manifest、case 列表和 run summary 为准。 |
| `rtx4070-macro-repair` 与 `rtx4070-macro-repair-smoke` | Harness 宏观修复后的检查点 | 只读，不覆盖。 |
| `rtx4070-root-id-promote` 与 `rtx4070-root-id-promote-smoke` | root-id / behavior promotion / repair ranking 实验 | 只读，不覆盖。 |
| `rtx4070-slots-content-a11y*` | 当前合同改动的 RTX 4070 Smoke / Formal 归档 | Smoke 已通过，Formal 12-case 已完成；以 manifest、case 列表和 run summary 为准，只读。 |

`root-id-promote` 正式归档结果：

- A：12 rejected；`acceptedUiIrProposal` 为 `null`，负对照保持。
- C：3 accepted、7 rejected、2 inconclusive。
- D：4 accepted、5 rejected、3 inconclusive。
- C/D `schemaValidityRate=1`，`screen.id` 均为 `root`。
- 表单题的顶层 `states/events/transitions/bindings` 由模型输出；该轮 `promotedChannels=[]`。
- D 对 3 个无 screen / 无 normalized repair 均未选中。
- 表单 IR 虽被接收，浏览器仍未通过：workflow 期待 `form-submit` 与 `state:form:loading`，模型输出的 id 不匹配。该问题属于 proposal/runtime-workflow 对齐研究，不构成放宽 root-id 合同的理由。

### 2.4 当前本机代码状态

`slots-content-a11y` 本机变更已进入研究主路径：

- 合同明确 `node.slots` 命名数组、`text` / `props.content`、`node.accessibility` 对象，以及不得用 `{response: ...}` 代替完整 UI-IR。
- 对应 declared-channel 探测规则没有改动；core、importer、public API、schema 和 `src/ui-ir` 均未改。
- C/D 的 `promptPolicy` 为 `fixed-ui-ir-harness-v0.2-slots-content-a11y`，A 仍为负对照。
- 默认输出目标为 `rtx4070-slots-content-a11y` 与 `rtx4070-slots-content-a11y-smoke`。
+ 本机 `npm run test:ui-ir` 在 2026-10-08 fresh verification 为 293/293 通过；另有同轮 typecheck、build 与 git diff --check 证据。这些是工程验证，不是模型质量结果。

每日进度仍记在 `packages/ui-ir/daily doc/Summary-日期.md`；若实验归档统计口径变化，先核对每个目录的 manifest / run summary，再更新报告中的轮次描述。

### 2.5 Hosted OpenAI-Compatible 执行状态

Hosted Harness v0.3 已具备独立 runner、Smoke / Formal 入口和归档目录；它复用 R1 的 benchmark、A/C/D groups、prompt contract、validator、projector、Chromium workflow 与 loss attribution，仅替换 provider / model / inference backend。它是 Hosted provider 执行路径，不是 RTX 4070 运行证据。

当前归档核对结果：

- Smoke manifest 固定 1 个 case；Formal manifest 固定 12 个 cases。
- 两个 `run-summary.json` 的状态均为 `unavailable`；Smoke 缺少 `LLM_BASE_URL`、`LLM_MODEL`、`LLM_API_KEY`。
- Smoke 与 Formal 的 A/C/D group 文件均为 `unavailable`，没有模型 runs 或 proposal；顶层 `caseCount` 表示符合条件的 benchmark cases，不表示实际模型调用数。
- Formal 的 `smokeGate` 为 `unavailable`，因此正式模型 completion 未执行。
- 针对本次 Hosted 输出目录的敏感值扫描未发现 API key 或 Authorization 值；此结论仅限该输出目录，不构成全仓库安全审计。

因此 Hosted 当前没有模型质量观测，不能用于比较模型、评估 slots/content/accessibility 改善或判断 D repair 成功率。获得受控执行环境中的凭据后，仍须先运行并通过 Smoke，再冻结其原始归档并执行 Formal 12-case。对应每日审计记录见 `packages/ui-ir/daily doc/Summary-2026-09-29.md`。

## 3. Research 阶段路线与决策门

所有阶段均采用：**研究问题 → 前置条件 → 实验 / 产物 → 继续门 → 失败处理**。不满足门槛时保留当前状态并记录原因，不以替代平台、CPU fallback 或推测结果补齐。

### R0 — 基线冻结与在途变更核对

- **研究问题：**当前代码合同、测试结果、旧归档和下一轮配置是否彼此一致？
- **前置条件：**使用当前 checkout；旧 RTX 4070 目录只读。
- **产物：**本路线图、每日 Summary、经 manifest 核对的实验索引。
- **继续门：**合同测试和完整 UI-IR 测试通过；确认新输出目录为空 / 尚不存在；A/C/D 固定变量和 Smoke case 与配置一致。
- **失败处理：**若工作区、配置或文档状态不一致，先修复索引和本机问题，不启动正式 GPU 跑分；不得覆盖旧 checkpoint。

### R1 — Slots / Content / Accessibility 合同实验

- **当前状态（2026-10-08）：**RTX 4070 Smoke 已通过，Formal 12-case 已完成；Provider、qwen2.5-coder:7b、Ollama CUDA、RTX 4070 和 Chromium 证据均来自对应归档。A 为 0/12 accepted，C 为 1/12 accepted，D 为 1/12 accepted。
- **Formal C 结果：**schema validity 1.0000，semantic completeness 0.4986，repair success 0/12，accepted proposal 1/12，projector channel retention 0，runtime workflow pass 0，critical loss rate 0.1667；逐 case 缺失为 slots 4/12、content 7/12、accessibility 1/12。唯一 accepted case 是 interactive-form.web.baseline，浏览器 workflow 失败。
- **Formal D 结果：**schema validity 1.0000，semantic completeness 0.6081，repair success 1/12，accepted proposal 1/12，projector channel retention 0，runtime workflow pass 0，critical loss rate 0.2500；逐 case 缺失为 slots 4/12、content 7/12、accessibility 0/12。唯一 accepted case 是 interactive-form.web.accessibility，浏览器 workflow 失败。
- **R1 判断边界：**slots/content/accessibility composite contract 没有显示整体改善；accessibility 只有局部信号，不能替代整体结论。C/D accepted 不等于 browser runtime pass，也不足以进入 fine-tuning 或普遍模型能力结论。

- **研究问题：**明确 JSON 形状后，模型是否减少对应 declared-channel 缺项；repair 是否仍以说明文字代替结构化 proposal？
- **固定变量：**模型、温度、seed、benchmark、projector、workflow 和 A/C/D 定义保持不变；唯一研究变量是当前 proposal contract。
- **前置条件：**R0 通过；RTX 4070 路径须同步已验证代码到专用 RTX 4070，并通过 Smoke provider / Chromium 预检且模型可用；Hosted 路径须在受控执行环境提供凭据、通过 provider / model / Chromium Smoke gate。两条路径分别记录，不互相替代。
- **产物：**先归档 `rtx4070-slots-content-a11y-smoke`；Smoke 协议门通过后再归档 `rtx4070-slots-content-a11y` 正式 12-case。
- **成功观察：**逐 case 对比 `slots`、`content`、`accessibility` missing；统计 D repair 的完整 JSON、screen / normalized 状态和最终选择；确认 A 负对照和 root-id 合同未改变。
- **继续门：**Smoke 仅决定正式实验是否可运行，不用 interactive-form Smoke 推断 slots 效果。正式 run 完整、manifest 可复核且未覆盖旧结果后，才进入分析。
- **失败处理：**任一路径 provider / browser 不可用则保留 `unavailable` 并停止该路径正式 run；Hosted 结果不得标注为 RTX 4070 结果。模型未减少缺项也作为有效负结果，不靠改打分逻辑“救绿”；runtime id fail 单独报告。

### R2 — Runtime workflow 与 proposal id 对齐

- **当前状态（2026-10-08）：**R2 runtime-id diagnostic 已完成首批可执行样本，使用 R1 C/D 中 2 个已 accepted proposal；没有重新调用模型，也没有修改 verifier、评分逻辑或 screen.id === root 规则。独立归档位于 outputs/research-llm-harness-v0.2/r2-runtime-id-diagnostic/。
- **对照方式：**每个 case 使用相同 accepted UI-IR、相同 Chromium Web workflow、相同 action、相同 state/event/transition/binding assertions，依次比较 fixed-id、semantic-locator、renamed-id + semantic-locator。节点改名同步更新 node、event、transition、binding 引用；root 保持为 root。
- **R2 结果：**2/2 case 为 fail，classification 均为 proposal-or-projector-or-behavior-failure；fixed-id、semantic-locator、renamed semantic 三种模式均未得到行为通过。没有出现 fixed-id 失败但 semantic 成功的证据，因此当前结果不支持固定 ID 单独造成假失败。
 - **归因边界：**semantic locator 也找不到可操作节点，且改名后仍失败；这更接近 projector 未产出可操作节点或 accepted proposal 的行为结构与 workflow 不一致。该结论仍只覆盖 2 个 accepted case，不代表全部 12 个 R1 case，不推断 Hosted、Native 或视觉等价。

- **R2.1 projector compatibility 重放（2026-10-08）：**先用实际 R1 accepted 形状建立 regression fixture；旧 projector 下 lowercase/generic container 未生成可见子树，targeted fixture 为 7/8，通过最小兼容修复后为 8/8。
- **R2.1 独立归档：**outputs/research-llm-harness-v0.2/r2-runtime-id-diagnostic-projector-compat/；来源仍是 R1 C/D 两个 accepted UI-IR，modelCalls=0，旧 R2 archive 只读。
- **R2.1 结果：**2/2 case 的 fixed-id node resolution 为 missing，semantic-locator 与 renamed semantic-locator 的 node resolution 均为 resolved；但三种模式 behavior 均为 fail，最终仍为 proposal-or-projector-or-behavior-failure。

- **研究问题：**工作流的固定 id 期望是否导致正确语义 proposal 被判 runtime fail？怎样区分通用稳定 id 契约与对 benchmark 答案过拟合？
- **前置条件：**R1 输出冻结并分析完成；不同时修改 slots/content/accessibility 合同。
- **产物：**单独版本化的 workflow-id / mapping 实验、独立 prompt policy、独立输出目录和按 node/state/event/transition/binding 分层的报告。
- **继续门：**有清晰的对照条件，能分别观测 id 对齐前后的浏览器步骤和 active semantic channels；`screen.id === "root"` 规则及 A 负对照保持不变。
- **失败处理：**如只能通过硬编码某 case 的答案才能过，不将其视为通用改进；记录为 benchmark leakage 风险并重新设计实验条件。

### R3 — Verifier 与 measurement validity

- **当前状态（2026-09-29）：**R3 已完成 v1.1 external-observable cluster 的只读 false-fail 归因审计；R3.1 已完成独立的 12-case content-only synthetic Web measurement repair experiment。R3.1 报告：`docs/research/2026-09-29-ui-ir-r3.1-measurement-repair-experiment-v1.2.md`；R3 审计报告：`docs/research/2026-09-29-ui-ir-measurement-validity-audit-v1.2.md`。
- **研究问题：**内容 mutation 的 false-fail 来自 verifier、oracle、fixture 还是投影产物？当前外部 oracle 覆盖是否足以支持目标 channel 结论？
- **前置条件：**保留 v1.1 历史 runtime-hook 和 external-observable 两套结果，严禁混算。
- **产物：**content false-fail 案例分析、oracle 覆盖表、适用性审计、必要的独立 reference / externally observable regression tests 和 cluster-level 更新汇总。
- **继续门：**mutation target 确实 applied；判定针对目标 channel 而非 collateral failure；报告 entry-level 计数与 case-cluster 估计、分母和区间。
- **失败处理：**无法唯一定位归因时记 `inconclusive`；无外部 oracle 的行为 mutation 继续 `not-applicable`，不得推断 verifier pass。
- **当前审计结论：**4 个 reusable-card text/content mutations 均 applied，但 content observation 为 `unknown`、workflow 无实际断言、runtime 为 `unavailable`；同时存在 `slots` critical loss 导致总体 fail。原始 4 个 `falseFail=true` 标签与汇总指标保持不变；content attribution 为 `inconclusive`，不能据此宣称 content verifier bug 已证实。
- **R3.1 修复实验结果：**12/12 mutation targets 以明确 source content `uiIrId` applied；baseline visible-content assertion 12/12 pass，mutated assertion 12/12 fail，content detection 12/12，false-pass / false-fail 均为 0；12 个 `baseCaseId` clusters 的 recall 为 1.0000（256 次 bootstrap 得到 `[1,1]`）。四个 reusable-card cases 的 named-slot children 在 slot-aware artifact evidence 中均 retained；v1.1 的 108 项历史统计完全不变。
- **R3.1 解释边界：**content-channel attribution 在本次 synthetic content-only protocol 中为 `confirmed`；baseline overall verification status 仍为 `inconclusive`（12/12），mutated overall `fail` 是预期检测结果，且归档保留了 runtime / `asset://` resource warnings。该结果不是全 verifier、全部 runtime channel、视觉等价、Hosted 或 RTX 4070 通过证据，也不证明生产泛化。

### R4 — 外部有效性与数据治理

- **研究问题：**当前 synthetic Web 结果在不同来源、复杂度和交互模式下是否仍成立？
- **前置条件：**样本授权、许可、隐私处理、稳定 source identity、provenance 和可复现方法均有书面记录。
- **产物：**经过门槛审核的外部样本 manifest、独立 reference、来源/排除日志、held-out split 及跨分布报告。
- **继续门：**样本去重和来源独立性可审计；训练、调参、held-out 之间无明显泄漏；每个样本的可用性与 license 清晰。
- **失败处理：**Stitch 或其他数据源未满足任一治理条件时维持 `blocked`，不进入汇总；优先寻找许可明确且可独立复现的替代数据。

### R5 — Native compile / device / semantics / visual

- **研究问题：**Web 上的通道保留方法能否在真实原生工具链上得到编译、运行、语义树和截图证据？
- **前置条件：**独立可用的目标环境；Compose/Flutter 在可运行 Android/Linux CI 环境验证，SwiftUI 在 macOS/Xcode 环境验证。声明的版本与实际 runner 环境分别记录。
- **产物：**按 target 和 case 保存 compile log、runtime behavior fixture、semantic-tree comparison、actual/reference/diff screenshots、manifest 和统一 EvidenceRun/MetricVector。
- **继续门：**每个声称 retained 的目标必须满足所需通道；`targetSpecificRuntimeRetained` 只有所有必需原生执行通道通过才为 true。
- **失败处理：**缺少 Gradle、Android SDK、Flutter/Dart、Xcode 或 simulator 时为 `unavailable`；编译错误或行为/语义差异为 `fail`；截图 reference 尚未校准时说明 provisional，不声称视觉等价。

### R6 — 模型复现、对照与训练决策

- **研究问题：**当前缺口是 prompt / contract、repair、模型差异，还是观测器限制？
- **前置条件：**R1 的基线和 R3 的测量协议稳定；预注册 case、变量、重复策略和停止条件。
- **产物：**相同 Harness、validator、benchmark、projector、workflow 条件下的第二模型或重复运行；按 case cluster 报告分布、区间、repair trace、成本与延迟。
- **继续门：**重复实验可再现同类语义缺口，且不是数据泄漏、工具不可用、prompt 混变量或 verifier false-fail。
- **失败处理：**如果结论对 seed、单个 case 或 oracle 选择高度敏感，扩大重复或修订测量；不得以 accepted-rate 单指标作模型排名。
- **Fine-tuning 门：**仅在多个现有模型、相同协议下重复出现同一 proposal bottleneck，且 repair/clarification 仍不能有效缓解、数据授权与 provenance 完整后，才评估窄领域 `UI-IR Proposal Model`；不训练通用基础模型。

### R7 — 相关工作、论文主张与发布准备

- **研究问题：**哪些主张由现有证据支持，和既有 UI generation、IR、repair、multi-turn evaluation、accessibility 与跨平台验证工作有何实质差异？
- **前置条件：**R1/R3 的结果与限制已冻结；R4/R5 的缺口明确标出；文献版本和来源可核验。
- **产物：**结构化 literature evidence table、claim-to-evidence matrix、威胁有效性章节、可复现实验清单和论文就绪判断。
- **继续门：**每个贡献主张都有独立证据、适用范围、基线与失败案例；文献从候选升级前已读取正式论文或原始材料。
- **失败处理：**证据不足的主张降级为 hypothesis / future work；不宣称跨平台无损、生产泛化、模型训练收益或法律新颖性。

## 4. 产品与工程支撑线

产品线和研究线并行维护，但各自使用自己的验收标准。

| 产品 / 工程工作流 | 优先动作 | 验收边界 |
| --- | --- | --- |
| 编辑器与服务端 | 先盘点实际用户路径：生成、结构化编辑、预览、撤销/重做、保存/恢复、provider 配置、服务端护栏；按现有测试找真实缺口。 | 每项绑定可复现的用户任务与自动化/人工验收；README 功能说明不自动算测试证据。 |
| UI-IR package | 稳定导入、诊断、投影、证据和 archive 接口；对公共 API / schema 变更做兼容性审查。 | 包级测试、typecheck、build 和迁移说明各自记录；研究特性不未经评审进入产品承诺。 |
| 跨平台工程 | 在支持的环境建立目标平台 CI；优先建立可重复最小 fixture，再拓展 case 数。 | source generation 不等于 compile；compile 不等于 runtime；runtime 不等于 semantic/visual pass。 |
| 安全与发布准备 | 持续检查 secret、配置、隐私、CORS、来源许可和归档脱敏。 | 不把私密配置或用户敏感内容纳入公开输出；数据引入必须过 R4。 |
| 文档和项目管理 | 本页维护阶段与 gate；`Summary-日期.md` 维护每日进展；专题协议说明测量方法；run manifest 记录实际实验变量。 | 发现统计或目录口径不一致时回到归档核对，不从旧总结复制未经复核的数字。 |

除非有明确产品需求或研究阻塞，暂不扩张无关 UI 功能、不引入第二模型作为默认、不冻结最终 canonical schema、不把 `src/ui-ir` 当成自动同步目标。

## 5. 文献与证据矩阵维护范围

`docs/research/llm-uiir-literature-evidence-table.md` 是文献记录的唯一主表。优先补齐：

| 主题 | 必须记录的比较点 |
| --- | --- |
| Structured / schema-guided generation | 约束方式、结构合法性、语义完整性、拒绝与 clarification。 |
| Repair / self-refinement | 原提案保留、修复成功定义、回归选择、独立 verifier 和成本。 |
| Multi-turn browser UI generation | 轮数、浏览器执行、状态与交互 oracle、目标修改外的内容保留。2026 年相关 benchmark 作为候选线索，需核对论文版本和正式出处后才能纳入结论。 |
| Accessibility | Accessibility tree / semantic role、关系与状态的观察方式；不能把 `aria-label` 字符串出现当成完整无障碍证据。 |
| Cross-platform IR / UI projection | 目标能力、通道映射、loss contract、原生编译与真实运行证据。 |
| Dataset / external validity | 来源、许可、隐私、独立性、split 泄漏和适用分布。 |

每条正式证据至少记录作者、题名、venue/year、稳定 identifier、source type、模型、数据集、验证方法、repair 方法、指标分母、失败模式、复现资产、与 UI-IR 的关系、访问日期和证据状态。Metadata 只用于发现候选，不作为论文结论证据。

## 6. 项目管理节奏与状态定义

### 状态词汇

- `done`：产物存在、验收门已通过，且有可定位证据。
- `in-progress`：工作已开始，但至少一个明确验收门未过。
- `blocked`：依赖外部授权、工具链或输入，当前无法执行；必须记录解除条件。
- `unavailable`：此次观测因工具或环境不可得而不能执行；不是通过，也不一定是实现失败。
- `inconclusive`：已执行，但现有证据不能判断目标研究问题。
- `fail`：已执行且有观测证据表明预设判据未满足。

### 更新规则

1. 每次实验结束先归档原始输出和 manifest，再写结论。
2. 每日 Summary 只补当日变化和现存阻塞，不复制整份路线图。
3. 路线图阶段状态只有在相应 gate 有证据后才更新；不能因代码合并或测试通过就把外部运行标为完成。
4. 对比旧实验时使用 case-level 记录及固定 manifest 字段；任何变量变化都开新 policy / 目录。
5. 出现数据治理、公共 API 或核心 schema 变更时单列决策与兼容性影响，不在研究 prompt 调整中夹带。

## 7. 当前决策摘要

- **当前所在阶段：**R0 本机工程证据与 R3/R3.1 measurement 证据已具备；R1 RTX 4070 Smoke 与 Formal 12-case 已完成并已冻结初步结果。Hosted 路径因凭据缺失保持 `unavailable`，没有模型调用；Native 仍没有真实 compile/device/semantic/visual 证据。R2 runtime-id diagnostic 已完成 2 个 R1 accepted case，结果均为 `fail`，当前归因为 proposal/projector/behavior，而非已证实的 fixed-id 假失败。
- **最近一次本机证据：**2026-09-29 离线审计前，`npm run test:ui-ir` 278/278、typecheck、build 均通过；这是工程验证，不是模型实验结果。
- **最近一次正式模型证据：**rtx4070-slots-content-a11y，RTX 4070 Formal 12-case；C 1/12 accepted、D 1/12 accepted，C/D projector channel retention 与 runtime workflow pass 均为 0，两个 accepted case 的表单 workflow 均未通过。rtx4070-root-id-promote 保留为历史对照，不覆盖本轮结果。
- **不得做的推断：**accepted 等于 runtime pass；synthetic recall 等于生产泛化；source marker/sidecar 等于原生运行；单模型单轮结果等于普遍模型能力。
- **下一道门：**先完成 R2 两个 accepted case 的 projection / semantic-node / behavior 归因审计；只有在确认 R2 的定位结论后，才决定是否扩大 exploratory runtime diagnostic。Hosted 仍需独立通过 provider / model / Chromium Smoke gate，不能替代 RTX 4070。
- **研究优先级：**先冻结 R1、完成 R2 归因和 projector regression fixture，再考虑第二模型、外部样本或 Native workstream；在 proposal / projector / behavior bottleneck 未分离前不启动 fine-tuning。
- **R2.1 当前决策：**projector regression fixture 与独立 projector-compat archive 已完成；semantic node resolution 已恢复，但 behavior 仍为 fail。后续优先审计 accepted proposal 的行为结构映射；若扩大 runtime diagnostic，必须新建独立 policy / archive。Hosted、Native、CPU fallback 与 fine-tuning 继续保持不启动。
