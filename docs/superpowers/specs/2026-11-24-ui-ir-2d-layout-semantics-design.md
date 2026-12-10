# UI-IR Phase 1：2D 布局形式语义与证据契约

> 状态：Phase 1 设计边界已锁定，已纳入定点复核意见。本文锁定研究问题、形式语义、证据边界和验收矩阵；不授权修改 canonical schema、公共 API 或实现代码。  
> 日期：2026-11-24  
> 适用代码快照：`C:\Users\NaCl\.codex\worktrees\ui-ir-v2-benchmark\ui-paradigm`

## 1. 形式语义与认识状态模型

### 1.1 目标和正确性边界

Phase 1 将 UI-IR 2D 布局定义为**环境参数化的抽象约束语义**，不是跨端像素排版引擎，也不是截图复刻器。布局 IR 不负责预先模拟所有目标端字体与文本折行；目标环境提供叶子内容测量，UI-IR 负责树上布局传播、静态可满足性、语义义务导出，以及声明后端是否保留这些义务。

正确性声明限定为：

> 对每个声明的目标环境，若目标适配器提供所需叶子测量，且目标 lowering 声明 `supported`，则产物运行时几何应满足由布局原语和显式约束共同导出的几何义务。若只能降级，降级后的义务与损失必须显式声明；若测量或观察缺失，状态保持 `inconclusive` / `unavailable`，不升级为通过。

“完整通过”不代表跨平台截图像素相同，也不外推至未声明的 viewport、font profile、目标版本或运行环境。

### 1.2 形式对象

定义：

- \(T\)：带稳定 `nodeId` 的布局树。
- \(P\)：节点上的布局原语及参数。
- \(C\)：用户明确声明的关系约束。
- \(E\)：该 case 预注册的环境集合/环境域；每个 \(e\) 至少标识 target、viewport、DPR 与 typography profile。断点测试要包含区间内和边界环境。
- \(M_e(n,a)\)：目标环境 \(e\) 对叶子节点 \(n\) 在可用 inline extent \(a\) 下的测量函数。测量可以包含 intrinsic min/max inline extent、折行后的 block extent，以及仅在契约声明支持时的 baseline；平台适配器必须使用同一平台无关结果格式。
- \(\mathcal{F}_e(T,P,C\mid M_e)\)：给定环境和叶子测量后，树布局满足 \(P\) 与 \(C\) 的可行几何集合。
- \(O_e\)：由 \(P\) 自动导出且与 \(C\) 合并后的 typed geometry obligations。
- \(G_e\)：在目标环境采集到的只读运行几何。

\[
\mathcal{F}_e(T,P,C\mid M_e)
= \operatorname{Propagate}(T,P,C,M_e)
\]

\[
\operatorname{RuntimeCheck}(G_e,O_e)
=
\begin{cases}
\texttt{pass}, & G_e \models O_e\\
\texttt{violated}, & G_e \not\models O_e\\
\texttt{inconclusive}, & \text{缺少必需测量或观测}
\end{cases}
\]

其中 \(O_e\) 是在目标环境测量 \(M_e\) 可用后，由 \(P\) 自动生成的原语义务与显式约束 \(C\) 合并、实例化得到的环境化义务；投影前可静态确定义务类型与其来源，但不得提前猜测依赖 \(M_e\) 的具体几何值。这不是逐像素参考实现。几何容差由环境配置、观测量类型及对应关系决定；采用测量不确定度与坐标量化误差的组合，不设跨目标统一的硬编码 `1px` 阈值：

\[
\epsilon_{e,r}=c_{e,r}
+\sum_i |a_i|\left(u_{e,i}+\frac{q_{e,i}}{2}\right)
\]

容差 profile 必须进入实验 manifest。对尺寸、对齐、间距、轨道相等、锚定和 containment 分别声明观测量及容差计算方法；关系容差由其参与的观测量共同决定。不得使用一个全局阈值掩盖原语、artifact 或 projector 语义差异。

### 1.3 三态认识状态与候选决策

每个布局字段独立记录认识状态和来源，不对整节点或整份文档作粗粒度推定：

| 状态 | 含义 | 要求 |
|---|---|---|
| `explicit` | 权威源对该字段作了明确声明 | 记录来源和字段级 provenance；不得把导出文件中“存在”但语义不明的字段自动视为权威 |
| `inferred` | 来自截图、非规范代码或其他推断源 | 保留证据指针、候选值/歧义集合和推断方法；不宣称为真值 |
| `unknown` | 当前不能确定或没有足够证据 | 不补默认值；若该字段对本 case 的布局判定关键，则语义状态为 `underdetermined` |

投影前的 \(M_e\)-agnostic 静态 preflight 不读取 \(M_e\)，只检查结构/ref、关键 `unknown`、可确定的尺寸依赖环，以及不依赖叶子测量即可证明的静态矛盾。它可以剪除静态上已证明不可行的候选；不能借缺失的 \(M_e\) 推断候选不可行，也不能在此阶段作环境相关的候选等价判定。

候选布局的环境相关可行性、等价性与环境相关几何义务实例化，必须等所需 \(M_e\) 可用后再计算：

1. 对每个候选和每个必需环境 \(e\in E\) 实例化 \(\mathcal{F}_e\) 与 \(O_e\)。
2. 只有全部必需环境都有该候选所需测量时，才把候选判为“在 \(E\) 上可行/不可行”；缺少测量的环境不得作为剪枝依据。
3. 对每个候选先按 \(\mathcal{F}_e\neq\varnothing\) 作环境相关可行性剪枝；所有候选在全部必需环境上均不可行时，报告 `unsatisfiable`。
4. 若剪枝后至少两个可行候选在整个 \(E\) 上导出的义务/可行域不等价，报告 `underdetermined`。
5. 候选在整个 \(E\) 上等价（包括只剩一个可行候选）时，按稳定候选 ID 和 canonical serialization 作确定性 tie-break，记录被剪枝候选、比较范围 \(E\)、代表元和来源；保留非阻断的作用域限定残余歧义，且不得将 `inferred` 升格为 `explicit`。
6. 若实测 \(M_e\) 缺失，则受影响候选的环境相关剪枝、判等及对应几何校验保持 `inconclusive`，不得据此宣告全体不可行或等价；不覆盖已完成的 \(M_e\)-agnostic 结论。

“在 \(E\) 上等价”不代表在 \(E\) 之外等价。残余歧义记录必须包含 \(E\) 的范围或 digest，以及未测域边界。

## 2. Phase 1 最小原语、约束与几何义务

### 2.1 最小原语集 \(P\)

共同核心不得包含 Web/CSS 专属计算规则。Phase 1 只纳入下列布局构造；平台特性通过 versioned capability extension 隔离。

| 原语 | Phase 1 语义 |
|---|---|
| `Linear` | `row` / `column`、显式顺序、`gap`、主轴分布与交叉轴对齐；首期不支持自动换行 |
| `Overlay` | 显式 layer order、锚点、对齐和 insets；有序跨层子节点默认允许重叠，显式约束可禁止 |
| `UniformGrid` | 正整数显式列数、按顺序放置；等列宽；行默认 `hug` |
| 尺寸策略 | `fixed`、`hug`、`fill`、`fraction`，可带 `min/max` |
| `Box / overflow` | 父级 padding；轴向 `visible / clip / scroll`；scroll viewport 与 content extent 分开观测 |
| `Responsive` | 对声明环境域作互斥、完整的有限分支选择；不得用任意 CSS query 字符串定义共同语义 |

`fraction` **只表示 `Linear` 主轴有限剩余空间权重，不表示父容器百分比**。设主轴有限可用空间为 \(A\)，padding、gap、fixed/hug 子项扣除后的剩余量为：

\[
R=A-\sum_i s_i^{\mathrm{fixed/hug}}-\sum_j gap_j-\mathrm{padding}
\]

当 \(R>0\) 时，对未受 min/max 夹取的 fraction 子项按权重分配：

\[
s_k=R\cdot\frac{w_k}{\sum_j w_j}
\]

2026-11-27 经用户批准，夹取规则收紧为净违约符号冻结算法。每轮冻结当前活动集合与剩余空间快照，计算 share_i 与 clamped_i = min(maxLu_i, max(minLu_i, max(0, share_i)))，再计算：

\[
\Delta=\sum_i(\operatorname{clamped}_i-\operatorname{share}_i)
\]

若 Delta = 0，冻结全部活动项；若 Delta > 0，仅冻结向上夹取至 minLu 的项；若 Delta < 0，仅冻结向下夹取至 maxLu 的项。一次性扣除本轮冻结尺寸并重算下一轮权重总和，直到活动集合为空。不得在同一轮边扣减剩余量边计算其余 share。R <= 0 时增量归零但显式 minLu 仍保留；所有项触顶后留下的空间是允许的。父级 overflow 义务处理超出，不把 fraction 改为百分比或 hug。

混合 minLu=60 / maxLu=20、主轴 100、等权重的结果为 [80,20]。Task 6 曾在旧内核 [60,20] 与 Chromium [80,20] 之间准确报告运行时违约；本次修订后，该案例升级为 P2 正例。历史观测与归因结果保留在研究记录中，不回写历史档案。

`R\le0` 本身只表示没有可分配的剩余空间，不自动意味着 `unsatisfiable`。若由已知 `fixed + min + gap + padding > A` 可在不依赖叶子测量的条件下证明超出，preflight 可静态计算；若 `hug` 子项的 \(M_e\) 参与 \(R\)，则必须等取得对应测量后在 grounded 阶段计算。`overflow: clip` 是合法裁剪策略，产生裁剪/边界几何义务而非错误；只有显式不溢出或不可裁剪约束 \(C\) 与实际超出冲突时，才判 `unsatisfiable`。

`UniformGrid` 提供两种不同模式：

1. `equal-columns + hug-rows`：每列等宽；每行高度为该行单元格在所分配 inline extent 下的最大 \(M_e\) block extent。
2. `equal-columns + equal-rows`：行列均等；必须有有限、显式的纵轴可用空间，先扣除 padding/gap 后等分。无界纵轴为静态 `unsatisfiable`。

Web lowering 必须保证等列轨道不会被自动最小尺寸重新撑开；候选实现可采用显式零最小 track，并对 grid item 的最小尺寸、换行和 overflow 作明示映射。CSS Grid 的 `fr` 参与 track sizing 算法，并非脱离固有尺寸的简单比例替换；因此仅输出 `1fr` 不足以证明等宽义务已保留。参见 [W3C CSS Grid Layout Module Level 2](https://www.w3.org/TR/css-grid-2/)。

**Scroll 语义**：每个 scroll 容器分别观测有限 `viewportBox`、可超出 viewport 的 `contentExtent` 和 `scrollOffset`。滚动轴上的内容超出 viewport 是允许的 scroll extent，不是普通 containment 失败；非滚动轴仍按声明的 clip/visible 规则检查。`fill` 需要有限可用尺寸；若沿滚动轴依赖无界 content extent，则形成循环尺寸依赖，静态判 `unsatisfiable`。Phase 1 不引入隐含 viewport-relative fill 语义。

**Responsive 语义**：每个 case 声明环境域 \(E\) 及测试环境；每个 \(e\in E\) 恰好命中一个 variant。断点谓词采用半开区间，末端按声明闭合。重叠命中为 `unsatisfiable`；在已声明域内没有命中为 `underdetermined`。结论仅对 \(E\) 成立，不外推到未声明 viewport。

**重叠默认规则**：`Overlay` 中带有明确 `layerOrder` 的跨层子节点默认允许几何重叠，除非显式约束禁止；`Linear` 与 `UniformGrid` 中的兄弟节点默认不得重叠，除非显式声明允许。Oracle 必须依据容器原语与相应约束生成重叠义务，不对所有容器套用同一条全局零重叠断言。

### 2.2 显式约束 \(C\) 与义务 \(O\)

Phase 1 显式约束限定为：尺寸上下界、宽高比、相对锚定/边对齐、顺序与间距、uniform grid 单元格分配、重叠许可，以及 overflow/scroll 规则。原语本身也生成必须校验的导出几何义务；不得只检查用户额外写出的 constraints。`Overlay` 的有序跨层子节点默认允许重叠；`Linear` 与 `UniformGrid` 兄弟节点默认禁止重叠，可由显式约束改变。静态阶段可确定义务种类、参与节点与 trace 来源；得到 \(M_e\) 后再实例化依赖环境测量的值、候选比较及具体 oracle 断言。

| \(O\) 义务类型 | 从何导出 | 运行观测要点 |
|---|---|---|
| `size-policy` / `size-bounds` | fixed/hug/fill/fraction、min/max | 目标 box 尺寸与有限分配空间 |
| `ordered` / `gap` / `alignment` | Linear 与显式关系约束 | 子项顺序、间距差、对齐误差及环境容差 |
| `anchor` / `layer-order` | Overlay | 锚点边/中心关系；有序跨层重叠默认合法，仅在显式约束禁止时拒绝 |
| `track-equality` / `cell-assignment` | UniformGrid | 列宽/行高关系、序号到 cell 映射 |
| `containment` / `overflow` | container、clip、visible | 视口边界、裁剪规则和允许溢出区域 |
| `scroll-viewport` / `content-extent` | scroll | viewport 尺寸与滚动内容范围分别记录 |
| `responsive-selection` | Responsive 与 \(E\) | 每个环境命中的唯一 variant |

## 3. 分阶段验证、降级与归因状态机

### 3.1 时序

1. **\(M_e\)-agnostic preflight**：对候选集检查不依赖目标测量的结构/ref、关键 `unknown`、确定性尺寸依赖环和静态可满足性；只按静态可证明结论剪枝。若多个候选仍存活，保留候选集合，不任意挑选。
2. **测量来源分流**：Web 在 lowering 前通过独立叶子测量探针采集 \(M_e(n,a)\)，只测量叶子内容，不生成目标 artifact，也不采集 \(G_e\)。探针可按静态存活候选需要的可用 inline extent \(a\) 取样；同一输入与环境须使用同一测量配置。Native Phase 1 不提供实测 \(M_e\) 或 \(G_e\) adapter；离线合成用例可选择提供 fixture \(M_e\)，并明确标注来源。
3. **\(M_e\)-grounded candidate resolution**：Web 使用探针测量；Native 仅在用例提供 fixture \(M_e\) 时执行 grounded resolution。对静态存活候选实例化 \(\mathcal{F}_e\)，在整个 \(E\) 上按可行性剪枝、判等并确定性选代表元；等价候选保留作用域限定残余歧义。若必要 \(M_e\) 缺失而候选选择依赖该测量，则保留 `inconclusive` / `underdetermined`，不进入 lowering。若唯一候选或静态已证明等价使代表选择不依赖缺失测量，可继续投影，但依赖测量的义务仍为 `inconclusive`。
4. **Declaration**：只对已选代表元按 target、adapter version、原语及参数子集查询 capability contract；`unsupported`、未授权降级或 lossBudget 越界在 lowering 前 fail-closed。
5. **Artifact lowering and static audit**：产出目标 artifact、参数映射 manifest 和节点 trace markers；逐原语检查映射、静态参数与 marker/ID 完整性。获批 `degraded` 必须同时给出 \(O_{\text{degraded}}\) 与逐项 loss records，并且仍须先通过同等严格的 artifact 静态审计。
6. **Runtime boundary**：仅 Web 在 artifact 审计通过后采集 \(G_e\)，并验证 \(G_e\models O_e\)；获批降级则验证 \(G_e\models O_{\text{degraded},e}\)，通过记 `degraded-verified`。Native 在 artifact 审计通过后直接记 `static-pass; runtime=unavailable`，不得流经 Web geometry oracle；若使用 fixture \(M_e\)，只附记该用例已通过第 3 步，不伪称 Native runtime 验证。
7. **Aggregation**：保留 semantic、declaration、artifact、runtime、degradation 五个阶段字段，不压缩为单个无解释通过率；Native 静态结果与 runtime unavailable 必须分别呈现。

```mermaid
flowchart TD
  I["UI-IR candidate set: T, P, C, E"]
  S["M_e-agnostic preflight<br/>static checks and static pruning"]
  T{"Target"}
  MP["Web leaf-measurement probe<br/>M_e(n,a); no artifact and no G_e"]
  FM["Optional Native fixture M_e"]
  F["M_e-grounded candidate resolution<br/>instantiate F_e; prune, compare, choose representative"]
  R["Statically resolved representative<br/>or single surviving candidate"]
  D{"Declaration for selected representative"}
  L["Supported lowering"]
  LD["Approved degraded lowering<br/>O_degraded + loss records"]
  A["Artifact lowering"]
  AS{"Artifact static audit<br/>parameter mapping + trace markers"}
  X["Fail closed / artifact violated"]
  G["Web runtime geometry sampling<br/>G_e"]
  V{"Geometry oracle"}
  PW["Web runtime: pass / violated / inconclusive"]
  PD["Web degraded: check O_degraded"]
  NF["Native static-pass<br/>runtime unavailable"]
  NFx["Native fixture M_e used by F<br/>runtime unavailable; no G_e check"]
  U["Required M_e missing for candidate choice<br/>inconclusive / underdetermined; no lowering"]
  AG["Aggregate stage-specific verdicts"]

  I --> S
  S -->|"static infeasible / blocking unknown"| AG
  S -->|"static survivors"| T
  T -->|"Web"| MP --> F
  T -->|"Native with fixture"| FM --> F
  T -->|"Native without fixture"| R
  F -->|"representative selected"| D
  F -->|"required M_e missing"| U --> AG
  R -->|"choice independent of M_e"| D
  R -->|"multiple non-equivalent candidates"| U
  D -->|"supported"| L --> A
  D -->|"degraded and within lossBudget"| LD --> A
  D -->|"unsupported / budget violation"| X --> AG
  A --> AS
  AS -->|"fail"| X
  AS -->|"pass; Web"| G --> V
  V -->|"supported"| PW --> AG
  V -->|"degraded"| PD
  PD -->|"O_degraded satisfied"| AG
  PD -->|"violated / required evidence missing"| AG
  AS -->|"pass; Native without fixture M_e"| NF --> AG
  AS -->|"pass; Native fixture M_e already used by F"| NFx --> AG
```

### 3.2 Capability、lossBudget 与汇总状态

Capability contract 至少按 `target × adapterVersion × primitive × parameter subset × environment condition` 声明：

- `supported`：存在确定 lowering，且声明义务不变。
- `degraded`：存在确定的 \(O\to O_{\text{degraded}}\) 转换和逐项 loss records；只有 lossBudget 精确授权才可继续。
- `unsupported`：不存在有效 lowering，无条件 fail-closed；lossBudget 不得将其转换为可继续的降级结果。

汇总不得把静态检查与运行证据混同：

| 情况 | 阶段结果 | 允许的总述 |
|---|---|---|
| Web 全语义满足、artifact 合格、runtime 义务满足 | declaration/artifact/runtime pass | `pass` |
| 降级已批准、artifact 审计通过、\(O_{\text{degraded}}\) 满足 | declaration degraded / artifact pass / runtime degraded-verified | `degraded-verified`，不是完整 `pass` |
| 原生端 declaration 与 artifact 静态通过，但无 runtime adapter | static pass / runtime unavailable | `static-pass; runtime=unavailable`，整体 `inconclusive`，不是完整 `pass` |
| 原始义务违反 | 对应 artifact/runtime violated | `fail` |
| 必需 \(M_e\) 或运行观测缺失 | grounded/runtime inconclusive/unavailable | `inconclusive`，不得作为可行或不可行剪枝证据 |

## 4. 四端能力契约与合成基准

### 4.1 四端契约比较

以下是 **Phase 1 需要认证的目标语义子集**，不是声称当前 renderer 已经实现：

| 原语子集 | Web lowering 候选 | Compose 候选 | SwiftUI 候选 | Flutter 候选 |
|---|---|---|---|---|
| Linear 权重 | Flex 主轴剩余空间权重，明确 basis/min/max | `Row/Column` weight；有限约束条件纳入契约 | `Layout`/受控测量放置，确保与公式一致 | `Row/Column` flex allocation |
| Overlay anchor | 有界容器与显式 anchor | `Box` 对齐/偏移 | `ZStack` 或受控 `Layout` | `Stack/Positioned` |
| 等列、行 hug | 零最小等宽轨道，行由测量决定 | Grid/受控布局的确定映射 | 受控 Grid/Layout；不假定原生 intrinsic 列语义相同 | Grid/受控布局 |
| 有界等行等列 | 有界双轴等分轨道 | 只在有限轴约束下声明支持 | 只在有限轴约束下声明支持 | 只在有限轴约束下声明支持 |
| Responsive 分支 | 按声明环境选择唯一分支 | 生成可静态审计的有限分支 | 生成可静态审计的有限分支 | 生成可静态审计的有限分支 |

Compose `Row` 的 weight 依赖有限主轴剩余空间，且无界/横向滚动约束下不适用；SwiftUI 的自定义 `Layout` 提供独立测量与放置入口；Flutter 的 `Expanded` 表达 flex 子项。它们的 API 名称相似不自动构成语义等价，逐参数 capability 与 artifact 契约必须通过正负例认证。参见 [Compose `Row`](https://developer.android.com/reference/kotlin/androidx/compose/foundation/layout/Row.composable)、[SwiftUI `Layout`](https://developer.apple.com/documentation/swiftui/layout) 与 [Flutter `Expanded`](https://api.flutter.dev/flutter/widgets/Expanded-class.html) 文档。

Web 为首个完整几何 runtime adapter。Compose、SwiftUI、Flutter 必须对每个适用原语输出 `supported / degraded / unsupported`、lowering 规则、保持/降级的义务、loss records 和可检验的 artifact 参数/trace marker；Phase 1 原生 runtime 缺失时统一报告 `runtime=unavailable`。

### 4.2 首批离线合成正负例

| ID | 输入条件 | 预期语义/诊断 | 证据阶段 |
|---|---|---|---|
| P1 | 有界 Linear row，fixed/hug 项后有正剩余空间，fraction 权重和为正 | 按公式分配、gap/alignment 满足 | Web static + runtime；四端 artifact |
| P2 | fraction 权重多项、min/max 触发夹取后重分配 | 确定性分配与独立 oracle 一致 | 静态与 Web runtime |
| P3a | 仅 fixed/min/gap/padding 已知且 \(R\le0\)，无冲突约束 | fraction contribution 归零；clip 按显式 overflow 义务处理 | \(M_e\)-agnostic 静态 |
| P3b | hug 子项测量后得到 \(R\le0\)，无冲突约束 | fraction contribution 归零；clip 按显式 overflow 义务处理 | \(M_e\)-grounded |
| P4 | Overlay 角标显式锚定并跨层重叠 | anchor/layer-order 满足，默认跨层重叠合法 | Web runtime + 四端 artifact |
| P5 | UniformGrid 等列、行 hug，单元格文字高度不同 | 列等宽，每行按该行最大测量高度 hug | Web runtime + 四端 artifact |
| P6 | UniformGrid 有界纵轴、等行等列 | 轨道等分且全部义务满足 | Web runtime + 四端 artifact |
| P7 | Responsive 分支覆盖 \(E\)，含边界环境 | 每个环境恰好命中唯一 variant | declaration/artifact + Web runtime |
| P8 | 合法 scroll 容器，滚动轴 `contentExtent > viewportBox` | 记录 scroll extent，不误报 containment 失败 | Web runtime + 四端 artifact |
| P9 | 多个 inferred 候选在完整 \(E\) 上等价 | 确定性选择代表元并保留作用域限定残余歧义；不升格为 `explicit` | \(M_e\)-grounded |
| N1 | 非滚动 `hug` 父与 `fill` 子构成无有限锚定尺寸循环 | `unsatisfiable` | \(M_e\)-agnostic 静态 |
| N2 | 有界 scroll viewport 内沿滚动轴的 fill 子项依赖无界 content extent | `unsatisfiable` | \(M_e\)-agnostic 静态 |
| N3 | 关键字段 `unknown`，且无候选证据可解 | `underdetermined` | 静态 |
| N4 | 推断候选在 \(E\) 上不等价 | `underdetermined`；不得选值伪装 explicit | \(M_e\)-grounded |
| N5a | Responsive 断点在 \(E\) 上重叠 | `unsatisfiable` | 静态/环境检查 |
| N5b | Responsive 断点在 \(E\) 上漏覆盖 | `underdetermined` | 静态/环境检查 |
| N6 | Native 子特性 `unsupported` | 无条件 `fail-closed`，不受 lossBudget 覆盖 | declaration |
| N7a | 声称 `degraded`，但未提供 \(O_{\text{degraded}}\) 或 loss records | declaration `fail-closed` | declaration |
| N7b | 已声明降级，但 artifact 参数映射与降级契约不匹配 | `violated` | artifact |
| N7c | 合法且完整的降级声明，但所需 loss 超出 `lossBudget` | declaration `fail-closed` | declaration |
| N8 | Artifact 丢布局参数或 trace marker | `violated` | artifact |
| N9a | 批准降级且 Web 几何满足 \(O_{\text{degraded}}\) | `degraded-verified`，不记完整 `pass` | runtime |
| N9b | 非降级 Web 产物违反原义务 \(O\) | `violated` | runtime |
| N9c | 批准降级的 Web 产物违反 \(O_{\text{degraded}}\) | `violated` | runtime |
| N10a | 候选选择所需 \(M_e\) 缺失 | `inconclusive`，不参与候选剪枝 | grounded |
| N10b | Web runtime 的 \(G_e\) observation 缺失 | `unavailable` | runtime |

所有比例按 case 统计；同一 case 中多环境和多断言作为 case 内证据，不能伪装成独立样本。测试 manifest 记录 \(E\)、测量来源（fixture 或 runtime adapter）、字体/DPR、容差 profile、目标 adapter 版本和每项 \(O\) 的 trace mapping。

## 5. 显式非目标与研究边界

Phase 1 不做：

- 修改当前 UI-IR canonical schema、公共 API 或现有 projector/runtime。
- 实现截图到布局参数的权威逆向推断；截图、OCR、检测框仅作为后续 `inferred/unknown` 研究输入。
- 将 Figma/其他设计工具导出适配作为首批权威基准。后续只对来源明确声明且语义经审计的字段建立导入映射。
- 声称像素级跨平台相同、跨所有内容/字体/视口可逆或生产级布局正确。
- Three.js、空间子图、3D 变换、WebGL 资源生命周期和 3D oracle；作为后续独立空间投影阶段。
- Native 真机或原生运行时验证；Phase 1 只做 Compose / SwiftUI / Flutter declaration 与 artifact 静态证据。
- 模型微调或训练；本阶段验证 UI-IR 的布局语义和目标编译边界，不测模型能力提升。

UI-UG 等现有截图到 DSL/代码生成研究可作为 prior-art 对照，但“使用中间表示”或“生成 JSON”本身不构成本研究的新颖性主张。Phase 1 的待检验研究贡献是：**带认识状态的跨端布局语义、由原语与约束生成的可审计几何义务、以及可按 pipeline stage 归因的降级/运行证据契约。**新颖性仍须经系统文献审查，本文不作已证实的新颖性声明。

## 决策记录与实现前验收门

已由用户确认：混合布局模型；三态认识状态；\(E\)-scope 等价与确定性代表元；\(M_e\)-agnostic / grounded 两段检查；跨四端共同 2D 语义且 Web 首个 runtime adapter；Native `static pass` 与 `runtime unavailable` 分离；Phase 1 原语集包含 UniformGrid；降级 runtime 对照 \(O_{\text{degraded}}\)；响应式覆盖/互斥；scroll viewport/content extent 区分；2D 优先，Three.js 后置。

规范布局量单位、measurement adapter 字段级 wire format、四端 artifact 检查方法及环境容差校准规则已在 Implementation Gate 附录中锁定；各后端子能力仍须通过逐原语认证。本文不授权修改 canonical schema 或公共 API。

## Implementation Gate 附录：已锁定的执行契约

本附录细化并覆盖上文“开始实现前须另行审阅并确定”的五项执行前置决定；不扩展 Phase 1 语义，也不授权修改 canonical schema 或公共 API。

### A. 逻辑单位与目标环境 profile

- 共同布局量使用抽象逻辑单位 `lu`；Phase 1 四端均采用 `1 target logical unit = 1 lu` 的数值映射。
- Web lowering/几何采样以 CSS px 作为目标逻辑单位；Compose 使用 `dp`；SwiftUI 使用 point；Flutter 使用 logical pixel。
- 每个 environment profile 必须记录目标单位、`pixelsPerLu`、缩放来源、viewport、DPR/density/display scale 与 typography profile。字体大小与无障碍文字缩放不隐式并入 `lu`。
- `lu` 一致仅定义逻辑坐标数值，不声明物理尺寸或字体渲染跨端一致。数值序列化不得静默舍入；观测量化进入误差 profile。

### B. \(M_e\) 只读测量包与规范查询键

`layout-measurements.js` 接受按环境拆分的 `measurementPacks[]`；每个 pack 只对应一个唯一 `environment.id`，包含 `target`、adapter 版本、`E` 中该环境的 viewport/scale/typography profile、测量来源及叶子样本。来源必须明确为 `probe` 或 `fixture`，并带输入摘要。

每个叶子 sample 绑定稳定 `nodeId`、内容/样式摘要、显式可用 inline extent（`finite` 或 `unbounded`）、测量状态、固有 inline min/max、实际测得 inline/block extent，以及各指标的绝对误差上界；baseline 等可选指标按指标分别标记 `measured / unavailable / unsupported`。缺字段不得以默认值补齐。

有限 `availableInline` 使用确定性规范查询键：先将非负有限 JS Number 转为 ECMAScript shortest round-trip decimal，再以十进制定点整数算法四舍六入五成双量化到 \(10^{-6}\) `lu`，键编码为 `lu6:<整数微单位>`；`-0` 规范化为 `0`。样本保留原始 `valueLu` 与规范键；查询和写入必须使用同一算法。相同 `(environmentId,nodeId,availableInlineKey)` 的重复记录拒绝；缺少匹配样本返回 `inconclusive`，不得用最近邻或浮点容差偷偷匹配。不同环境不得共用或混并样本包。

### C. \(G_e\) 格式与关系容差判定

\(G_e\) 为与 \(M_e\) 分离的 Web runtime 只读观测包，绑定 environment、adapter、audited artifact 与 trace manifest digest。节点几何统一使用 `lu`，包含 `borderBox`、可用时的 `contentBox`/`clipBox`；scroll 字段按轴表达：

```text
scroll: {
  inline?: { viewportExtentLu, contentExtentLu, offsetLu },
  block?:  { viewportExtentLu, contentExtentLu, offsetLu }
}
```

节点可带只读 `paintOrder` 观测。其记录需含 `status`、`stackingContextId`、可比较的 `rank` 与 overlap witness；仅在同一 stacking context 且同一 witness 下比较。不可观测时显式为 `unavailable` 并附原因，不得由 DOM 顺序替代视觉层序结论。

测量/采样误差均作为最坏情况绝对误差上界，不将标准差当保证界。关系 \(r\) 的阈值由对应观测量的上界、量化半步与独立校准残差包络构成；线性关系按系数绝对值传播，非线性关系使用区间传播。校准集必须独立于离线验收矩阵；profile 按 target、adapter build、环境缩放与 relation 固定写入 manifest，超出预先锁定的最大容差上限时判 `inconclusive`，不允许事后放宽。

判定口径锁定为：

1. **紧目标等式**（包括 `fill`、已触发夹取的 `min/max`、`gap`、alignment、anchor、等宽轨道）：残差估计为 \(\hat r\)，若 \(|\hat r|\le\epsilon\) 则 `pass`；否则 `violated`。
2. **严格不等式**（如 P8 的 `contentExtent > viewportExtent`）：对残差区间 \([\hat r-\epsilon,\hat r+\epsilon]\)，下界严格大于 0 才 `pass`；上界小于等于 0 才 `violated`；其余为 `inconclusive`。
3. **非严格边界不等式**（如 containment、非重叠、未夹取上下界）：残差下界大于等于 0 才 `pass`，上界小于 0 才 `violated`；误差区间与零边界相交时，即 \(\hat r\in[-\epsilon,+\epsilon)\)，为 `inconclusive`。如果同一节点/字段/关系的贴边行为已由紧目标等式覆盖，则由该等式唯一判定，去重后的不等式不再重复产生 `inconclusive`。

### D. 四端 lowering 与 artifact/trace 独立审计

所有 Phase 1 lowering 均进入新增内部 `layout-internal/layout-lowering.js`；静态审计进入独立的 `layout-internal/layout-artifact-audit.js`。lowering 输出目标代码和 sidecar trace map；审计器独立解析受限生成语法、核对真实参数映射与 marker，而非只信任 lowering 自报 manifest。

- Web：每个节点唯一 `data-uiir-layout-node` marker；审计 DOM 结构、层级/顺序和受限样式声明中的实际参数。
- Compose：稳定 `// uiir-layout-node:<id>` marker；审计受限生成语法中的 Row/Column/Box 与真实 weight、padding、alignment 等参数。
- SwiftUI：同类稳定 node marker；审计受限 HStack/VStack/ZStack/Grid 与 frame、spacing、alignment 参数。
- Flutter：同类稳定 node marker；审计受限 Row/Column/Stack/Grid 与 Expanded/Flexible、间距、约束参数。

四端均要求 marker 恰好一次、节点/父子/顺序完整、参数映射与 capability contract 一致；降级路径还要核对 \(O_{\text{degraded}}\) 和 loss records。未知生成语法 fail-closed。Native 的 artifact 静态通过不构成编译或运行证据。

### E. 私有归一化布局视图与模块边界

内部 `LayoutView` 使用顶层扁平 `candidates[]`；每个 candidate 是完整布局视图并有唯一稳定 `candidateId`。节点字段的 `explicit`、`inferred`、`unknown` 记录均在候选自身字段上；`inferred` 字段保存该候选当前值、evidence 与可选 `ambiguityGroupId`，禁止字段内部再嵌套候选数组。候选剪枝、\(E\)-scope 判等与 tie-break 均以完整 candidate 为单位。

归一化布局视图只作为 `layout-internal/` 内部模块间的只读输入，不写回 UI-IR document，不从公共入口导出，不增加 package export；Phase 1 不修改 `projectors.js`、`traceable.js`、`index.js`、`index.d.ts`、canonical schema、协议版本或现有公共 API。规范字段若缺乏权威来源，归一化不得擅自标为 `explicit`。

### F. 已批准的实现顺序与静态边界

核心模块严格按 `layout-measurements.js` → `layout-semantics.js` → `layout-capabilities.js` → `layout-verification.js` 顺序执行 TDD。N2 滚动轴无界 `fill` 与可静态判定的 Responsive 区间重叠/覆盖属于 `analyzeLayoutPreflight`；F 阶段输出 `unsatisfiable / underdetermined` 必须直接聚合，跳过 declaration。合成矩阵须包含 N7c：合法 `degraded` 声明超过 `lossBudget` 时 declaration `fail-closed`。

## 技术参考

- W3C, [CSS Grid Layout Module Level 2](https://www.w3.org/TR/css-grid-2/), track sizing, flexible tracks, and automatic minimum sizing.
- Android Developers, [Compose `Row`](https://developer.android.com/reference/kotlin/androidx/compose/foundation/layout/Row.composable) and [constraints](https://developer.android.com/develop/ui/compose/layouts/constraints-modifiers).
- Apple Developer Documentation, [SwiftUI `Layout`](https://developer.apple.com/documentation/swiftui/layout).
- Flutter API Documentation, [`Expanded`](https://api.flutter.dev/flutter/widgets/Expanded-class.html).
- Hao Yang et al., [*UI-UG: A Unified MLLM for UI Understanding and Generation*](https://arxiv.org/abs/2509.24361), arXiv:2509.24361v2 (user-provided paper; version reference retained as supplied).
