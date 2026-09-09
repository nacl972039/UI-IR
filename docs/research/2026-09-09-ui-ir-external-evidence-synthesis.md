# UI-IR 外部证据综合研究记录

日期：2026-09-09

## 研究范围

本记录把当前课题界定为：**平台无关 UI-IR 是否能在 Design → UI-IR → 多平台代码 → UI-IR 闭环中保留可审计的语义，并且用分层证据区分结构、视觉、可执行性和运行时行为。**

研究材料分为三类：

1. 外部论文、标准和官方平台文档（用于建立已有知识边界）。
2. 当前仓库的可重复 benchmark 与测试输出（用于建立工程事实）。
3. 推断、研究假设和下一步实验（不视为已证实结论）。

检索日期为 2026-09-09。外部论文若为 arXiv 或预印本，均按预印本处理；标准的规范等级在表中单独标注。

## 核心结论

1. “有一个中间层”不是新的研究命题。UIML（2001）已经提出跨平台 UI 的 canonical description、generic vocabulary 和 transformation-based development；Model-Based UI 研究也长期使用模型到平台的转换。
2. 当前较有价值的研究切口是**可验证的语义通道契约**：不仅生成代码，还要声明每个目标平台保留了哪些通道、哪些通道不可观察，以及损失是否被显式记录。
3. 视觉相似度不能代表语义或行为等价。Design2Code、UIBenchKit 和 1D-Bench 都采用多维或执行型评估；1D-Bench 明确把 rendering success rate 与成功渲染样本的 visual similarity 分开，并以乘积汇总。
4. 近期 SpecifyUI 和 CHI 2026 的 Semantic Guidance 工作支持“显式语义层、双向映射、局部编辑”能改善意图表达、结果解释和迭代控制，但这些结果主要是系统/用户研究证据，不等于跨平台代码运行时保真。
5. 当前仓库的初始 benchmark 与上述边界一致：平均 schema 分数约 0.88，但 12 个 case 只有 4 个通过，8 个有 critical loss；因此平均分不能作为无损或真实泛化结论。

## 外部证据

| 来源 | 证据等级 | 关键事实 | 对本项目的约束 |
|---|---|---|---|
| [UIML, 2001](https://arxiv.org/abs/cs/0111024)；[multi-step UIML process](https://arxiv.org/abs/cs/0111025) | 同行评审论文/历史先例 | 用 canonical UI description、generic vocabulary 和 transformation 把同一 UI 映射到能力不同的平台。 | UI-IR 的“平台无关描述 + projector”属于已有范式；创新不能只宣称有 IR。 |
| [GENIUS, 2013](https://arxiv.org/abs/1310.1758) | 项目论文 | Model-Driven Engineering 使用交互 metamodel、带 usability criteria 的模型转换和执行/解释环境。 | 可用性、交互和执行语义不能只放在视觉树或 token 层。 |
| [pix2code, 2017](https://arxiv.org/abs/1705.07962) | 预印本/后续发表工作 | 单截图端到端生成 iOS、Android、Web 代码；报告超过 77% 的任务准确率，但输入输出均较受限。 | 截图到代码是可行性基线，不提供完整的可逆语义模型。 |
| [Design2Code, 2024](https://arxiv.org/abs/2403.03163) | 预印本/公开 benchmark | 484 个真实网页；将 CLIP 高层相似度与 block-match、text、position、color 等细粒度指标及人工评估结合。 | 视觉评估应保留诊断维度；不能用代码关键词或单一平均分替代。 |
| [WebSight, 2024](https://arxiv.org/abs/2403.09029) | 预印本/公开数据集 | 2 million 个合成 HTML-screenshot 对，用于训练 screenshot-to-HTML 模型。 | 合成数据适合规模化训练，但不能单独证明真实、多平台、交互场景泛化。 |
| [Prototype2Code, 2024](https://arxiv.org/abs/2405.04975) | 预印本 | 通过设计 linting、层级结构和 flexbox 支持改善代码可读性、可维护性和 responsive 输出。 | `responsive`、结构质量和可维护性应成为独立通道，而不是隐藏在视觉分数中。 |
| [SpecifyUI, 2025](https://arxiv.org/abs/2509.07334) | 预印本/系统与用户研究 | 使用 structured、parameterized、hierarchical SPEC；技术评估同时报告 MSE、CLIP、SSIM；16 名设计师与 Stitch 对比。 | 结构化意图层和可控局部编辑有近期实证支持；应把“意图表达”和“代码保留”分开测量。 |
| [Bridging Gulfs in UI Generation through Semantic Guidance, CHI 2026](https://doi.org/10.1145/3772318.3791966) | CHI 2026 论文 | 从 907 个 prompting guideline fragments 归纳 Product、Design System、Feature、Component 四层语义，并做输入解析、输出抽取和关系分析；14 名参与者的 within-subject study 报告控制感和可解释性提升。 | 语义应有层级和关系；双向 traceability 与 scoped edit 是可检验的设计目标。 |
| [UIBenchKit, 2026](https://arxiv.org/abs/2605.13141) | 预印本/工具论文 | 指出 UI2Code 缺少统一执行评估，组合 structural code、CLIP、block/text/color/position 与资源开销。 | benchmark 需要固定工具链、可重复执行和多维报告。 |
| [1D-Bench, 2026](https://arxiv.org/abs/2602.18548) | 预印本（under review） | 输入包含可能有抽取错误的 IR；固定 React 工具链；报告 visual similarity、rendering success rate 和 `FinalScore = mean similarity × RSR`，支持多轮执行反馈。 | IR 可能有缺陷时，应评估鲁棒性；compile/render failure 必须单独计数。 |
| [WebVIA, 2025](https://arxiv.org/abs/2511.06251)；[Vision2Web, 2026](https://arxiv.org/abs/2603.26648) | 预印本 benchmark/agent framework | 从静态截图扩展到多状态交互；使用 GUI agent verifier、VLM judge 或 workflow assertions 检查功能与视觉。 | `state`、`events`、`transitions`、`bindings` 需要可执行 fixture，不能只做静态 marker 检查。 |
| [Design Tokens Format 2025.10](https://www.designtokens.org/TR/2025.10/format/) | Design Tokens Community Group Final Community Group Report（不是 W3C Recommendation） | 目标是跨工具交换 design tokens；支持分组、类型、扩展、引用/alias 和 JSON Pointer。 | token 引用路径、类型和解析错误应被保留和验证，不能只比较最终颜色值。 |
| [WAI-ARIA 1.2](https://www.w3.org/TR/wai-aria-1.2/)；[WCAG 2.2](https://www.w3.org/TR/WCAG22/) | W3C Recommendations | ARIA 明确规定 roles、states、properties、relationships 和 accessibility tree；WCAG 2.2 的成功准则是可测试陈述。 | `accessibility` 需要独立 schema/验证通道，并要有可执行的检查项。 |
| [Jetpack Compose semantics](https://developer.android.com/develop/ui/compose/accessibility/semantics)；[Flutter Semantics](https://api.flutter.dev/flutter/widgets/Semantics-class.html) | 官方平台文档 | Compose semantics 包含 role、state description、toggle state、onClick 等；Flutter Semantics 注释 widget tree，供 assistive technology、搜索和语义分析使用。 | 原生 projector 必须映射语义树和动作；源代码 digest 不能证明运行时语义正确。 |

## 与仓库基线的对照

执行命令：

```text
npm run test:ui-ir
node --test tests/*.test.mjs packages/ui-ir/tests/*.test.mjs
npm run typecheck
npm run build
node --check server/index.mjs
git diff --check
```

结果：

- 包级测试：29/29 passed。
- 全量 Node 测试：60/60 passed。
- TypeScript typecheck、Vite build、server syntax check：通过。
- 标准 benchmark：12 cases、4 个目标平台、3 个 family；4 pass、8 fail，`averageScore = 0.88`。
- 失败分布：四个平台的 `reusable-card` 都有 `slots` critical loss；四个平台的 `interactive-form` 都有 `state`、`events`、`transitions`、`bindings` critical loss；合计 20 条 critical loss。
- 当前 benchmark 的 `ui-ir-full-channel` coverage 为 1，只表示源文档携带对应通道，不表示 projector 已编译、运行或通过 screenshot diff。

这组结果与外部 benchmark 的方法论方向一致：静态结构可以先通过 schema-level 检查，但交互、复杂层级和执行性必须进入单独的验证层。

## 研究判断与边界

### 可以暂时主张的内容

- UI-IR 作为 canonical source 可统一输入归一化、平台投影和 loss-aware validation。
- 通道级 delta 比根节点数量、组件关键词或单一视觉分数更能解释失败原因。
- Web inline manifest 和原生 sidecar 可以提供 declaration/artifact 级证据，并发现可见产物与声明不一致。

### 目前不能主张的内容

- 不能称为“跨平台无损”或“达到 85% 真实泛化”。当前没有 Compose、SwiftUI、Flutter 的真实编译、设备运行和截图 diff。
- FNV-1a32 sidecar 只能做轻量变更检测，不是签名、完整性证明或来源认证。
- Web trace manifest 是证据映射，不是可信执行证明；manifest 与 artifact 可被同时修改。
- 不能仅凭 UIML、SPEC 或语义层先例宣称本项目的 schema 或专利新颖性。

### 初步新颖性假设（待正式 prior-art 检索）

潜在贡献更可能是组合式的：

1. 版本化 semantic-channel contract（structure、tokens、content、assets、slots、state、events、transitions、bindings、accessibility）。
2. 目标能力矩阵与 critical-loss gate 联动，而不是只输出一个分数。
3. Web inline-visible 与 native sidecar-source 两种 trace evidence 的统一报告接口。
4. 将 declaration、artifact、runtime 三层 verdict 分离，并把 theory delta 作为 benchmark 产物。

这些是研究假设，不是法律意义上的新颖性结论。2026-09-09 的 Google Patents 初筛已返回相关候选（例如 US20250021309A1、EP3564812B1、US20250013440A1、US20240394021A1），但详情页受服务限流，尚未完成权利要求逐项比对；因此本记录不作专利可专利性判断。

## 建议的下一轮实验

1. **通道消融**：对同一 fixture 分别移除 slots、state、events、transitions、bindings、accessibility，测量 projector 与 verifier 的独立损失，而不是只看总分。
2. **证据载体对照**：比较 marker-free、inline manifest、sidecar manifest、签名 manifest；分别报告 declaration、artifact、runtime 三层 verdict。
3. **真实执行层**：为 Web 先加入 Playwright 状态/事件 fixture；原生目标再接入编译器、模拟器/设备和截图 diff。不可用时保持 `unavailable`，不折算成 pass。
4. **响应式与 slot contract**：为 named slot、responsive constraint、accessibility relation 定义最小 target contract，并为每个平台写正例和反例。
5. **人类对齐**：借鉴 Design2Code/1D-Bench 的小规模偏好校准，检查 channel score 与专家判断的相关性；报告样本量、置信区间和失败案例。
6. **外部样本**：使用真实 Stitch/Figma 导出，记录导入损失、未知扩展、来源 provenance 和隐私过滤过程，避免只在手工 fixture 上验证。

## 参考来源与检索说明

- 论文链接均指向 arXiv 摘要或公开论文页面；预印本状态以检索时页面为准。
- 标准链接优先使用 W3C 或 Design Tokens Community Group 的正式页面。
- Google Stitch 官方入口：[stitch.withgoogle.com](https://stitch.withgoogle.com/)。公开产品页可确认产品入口，但没有提供足够的内部 IR/schema 细节；因此本记录不把 Stitch 的内部实现当作事实。
- 专利初筛使用 Google Patents 的公开检索接口，结果只作为候选清单；正式专利分析仍需按 family、priority date、claims 和法律状态逐项复核。
