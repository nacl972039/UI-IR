# UI-IR Phase 2A 规格草案：证据归因驱动的局部 Patch 与非回归选择闭环

- 状态：**已锁定**（2026-11-27，用户审阅通过）。本规格的锁定记录（第 12 节）即 Phase 2A 门禁依据，不另建 `CURRENT-GATE.md`。授权范围：G0 → G0b → Task 1 → Task 2 → CP1 复审后暂停。
- 分支：`feat/ui-ir-layout-phase2a`；基线提交 `09cdf43`（Phase 1 已验收，唯一证据 `outputs/research-ui-ir-layout-phase1/attempt-20261127-phase1-05`）。
- 来源：Phase 2A 设计讨论第 1 段与第 2 段（均已锁定）及第 3 段的 4 处衔接修正。
- 配套计划：`docs/superpowers/plans/2026-11-27-ui-ir-phase2a-attributed-patch-loop.md`。

## 0. 范围与不变量

**范围内**：Web 目标；产物层（artifact）Patch 与受限 `ir-inferred` 层 Patch；离线受控缺陷样本；可注入 Proposer；预留模型 Proposer 接口；真实 Chromium runtime。

**范围外**：`capability-gap` 的义务集等价改写；视觉截图观测层与多视口假设证伪（Phase 2B）；Native 闭环；任何 Hosted 调用；训练。

| 编号 | 不变量 |
| --- | --- |
| INV-1 | 零改动：`projectors.js`、`traceable.js`、`index.js`、`index.d.ts`、`llm-harness.js`、canonical schema。 |
| INV-2 | Phase 1 冻结：`src/layout-internal/` 下现有 10 个文件、`tests/fixtures/layout-2d/` 全部文件、Phase 1 测试文件均不修改。 |
| INV-3 | Phase 1 管线即 Oracle：只通过 `verifyLayoutProjection(view, adapters, options)` 及其适配器注入调用，不打补丁、不包裹改写其判定。 |
| INV-4 | 新代码位置由 G0b 决定：若新增 `phase2a-*.js` 到 `src/layout-internal/` 顶层不会使 Phase 1 边界测试失败，则放该目录；否则隔离到 `packages/ui-ir/src/layout-phase2a/`，并配独立的 `tests/phase2a-internal-boundary.test.mjs`。两种情况都**零修改** Phase 1 测试文件。 |
| INV-5 | 所有新摘要为 `sha256`，输入为 LF 归一化的 canonical JSON 或文本（采纳 Herschel 非阻断建议，仅用于 Phase 2A 新工具）。 |
| INV-6 | 零 Hosted 调用；计数一律从实际输出派生；证据写入全新归档目录，不覆盖任何既有归档。 |

## 1. 状态模型

状态 `s = (X, M, A)`：

- `X`：Phase 1 兼容的 `LayoutView` 取值部分。
- `M`：sidecar epistemic map，`path -> { status: explicit|inferred|unknown, provenance }`。
- `A`：Web 产物，`{ source, trace }`，即 Phase 1 lowering 输出形状。

调用 Oracle 前，用投影 `π(X, M)` 生成 Phase 1 兼容 `LayoutView`。

### 1.1 子字段路径

路径语法 `<candidateId>/<nodeId>/<fieldPath>`，候选级字段用 `@`：

- `c0/a/size.inline`、`c0/root/gap`、`c0/root/padding.inline-start`
- `c0/root/primitive.value.alignment`、`c0/grid/primitive.value.columns`、`c0/grid/primitive.value.rowSizing`
- `c0/badge/anchor.insets.inline`、`c0/badge/anchor.edge`
- `c0/@responsive.variants[compact].maxInlineLu`

### 1.2 初始化（默认最严）

1. Phase 1 带 `state` 包装的字段：子路径状态取包装字段的 `state`。
2. Phase 1 裸字段（`anchor`、`responsive.variants`、`primitive.value` 内子字段）：默认继承最近包装字段的状态；无包装祖先时默认 `explicit`。
3. 样本 fixture 可用 sidecar overlay 把指定子路径声明为 `inferred`，并须写明 `provenance`；overlay 不得把任何路径升格为 `explicit`。

### 1.3 投影 π

- 包装字段的 `state`：其全部子路径为 `explicit` 时取 `explicit`；任一为 `unknown` 时取 `unknown`；否则取 `inferred`。
- repair provenance 只存在于 `M`，不进入 `LayoutView`；Phase 1 仍只看到三态。
- **身份投影门**：对 Phase 1 全部 26 个主 fixture，`π(X0, M0)` 与原 fixture 规范化后字节一致，且 Oracle 汇总与 attempt-05 一致。
- **非法状态 fail-closed**：`M` 中或 `LayoutView` 包装上的 `state` / `status` 不属于 `{explicit, inferred, unknown}` 时，初始化与 π 均直接抛错（`illegal epistemic state at …` / `illegal epistemic status in map …`），不得改写为 `unknown` 或任何其他状态。
- **回退证据规则**：π 写回 `inferred` 包装时的 `evidence` 按来源区分：
  - 来源为 Phase 1 原始数据（`phase1-state`、`inherited`、`default-explicit`）的 inferred 字段，若原本无证据，**不得**补回退证据，且其 `evidence` 被删除，使 Phase 1 仍如实报告 `inference-evidence-missing`；
  - 来源为 sidecar overlay 的 inferred 字段，原样使用其自带证据（overlay 必须带证据）；
  - 来源为 repair 的 inferred 字段，其 provenance（含任何证据）只保留在 `M`，**不**写入 `LayoutView`；投影只写回退证据 `["phase2a:sidecar-inferred"]`（与上条“repair provenance 只存在于 `M`”一致）。
  - overlay 不得声明保留来源名 `phase1-state`、`inherited`、`default-explicit`、`repair`（`overlay-source-reserved`）。
  - 回退证据只说明“该推断由 Phase 2A 引入”，不构成 Phase 1 意义上的推断证据来源；报告中须单列。

## 2. 义务族（sidecar 归组）

`deriveLayoutObligations` 实际输出 17 种 `kind`，Phase 1 代码无 family 字段。Phase 2A 在 `phase2a-families.js` 中按下表归组：

| 族 | `kind` | 1 跳节点 `N1` | artifact 层可改 | `ir-inferred` 可写白名单 |
| --- | --- | --- | --- | --- |
| F1 尺寸 | `size-policy` `size-bounds` `aspect-ratio` | 节点、父、分配兄弟 | 节点尺寸与伸缩声明、兄弟伸缩权重 | `size.{axis}` 的 kind 枚举与数值、父 `padding` |
| F2 序列 | `ordered` `gap` `alignment` | 容器、直接子项 | 容器间距与对齐声明 | 容器 `gap` `padding`、`primitive.value.alignment` |
| F3 叠层 | `layer-order` `anchor` | 叠层节点、锚点目标、Overlay 父 | 层序与锚点偏移声明 | `anchor.insets.*` `anchor.edge` |
| F4 重叠 | `overlap` | 成对节点及其父 | 两节点尺寸位置、父间距 | 两节点 F1 字段 + 两节点 `anchor.insets.*`（Overlay 位置，修订 A1）、父 `gap` |
| F5 网格 | `track-equality` `cell-assignment` `grid-row-sizing` | Grid 容器与全部 cell | 轨道与行尺寸声明 | `primitive.value.columns` `primitive.value.rowSizing`、`gap` |
| F6 溢出 | `overflow` `containment` `scroll-viewport` `content-extent` | 节点、最近裁剪或滚动祖先 | 两轴溢出声明、祖先尺寸 | 两轴 `overflow` 枚举、祖先 F1 字段 |
| F7 响应式 | `responsive-selection` | 候选变体表 | 断点声明 | 变体区间端点 |

- `N1(o) = nodes(o) ∪ parent(nodes(o)) ∪ alloc(o)`；`alloc` 仅对 Linear 与 UniformGrid 主轴尺寸义务非空。多族命中取并集，不递归。
- **结构锁定（任何层均不可写）**：`primitive.kind`、`children`、`layerOrder`、`nodeId`、`parentId`、`candidateId`、`constraints`、`content`。
- 每条义务的依赖字段 `deps(o)` 在同一模块中按 kind 显式列出，供 R2 与 `P_c/P_i` 分层使用。
- artifact 层具体 CSS 属性名以 `layout-lowering.js` 实际输出为准，在计划 Task 3 中逐项核对后写入，不在本规格臆写。

## 3. 统一归因对象 AttributionRecord

```text
AttributionRecord {
  recordId
  oracleRun   { inputDigest, oracleSourceDigest, resultDigest }
  stage       preflight | grounded | declaration | artifact | runtime
  aggregate   Phase 1 原始汇总字符串，原样保留
  locus       [{ environmentId?, nodeId, field, obligationKind?, family?, candidateId?, traceRange? }]
  evidence    { observed?, bound?, tolerance?, residual?, code, measurementProvenance? }
  epistemic   [{ path, status, provenance }]
  repairClass 见 3.2
  terminal    { action, payload } | null
}
```

### 3.1 locus 来源

| 阶段 | locus 来源 | 缺失时 |
| --- | --- | --- |
| preflight / grounded | Phase 1 `issues` 中已有的结构化 `(nodeId, field, code)` | `unlocatable`，不可修 |
| artifact | `phase2a-artifact-locator.js`（3.4） | `artifact-unlocatable`，不可修 |
| runtime | runtime observation 的逐 `(environmentId, nodeId, field)` 结果 | `unlocatable`，不可修 |

不做通用 SAT/MUS 冲突核求解；不从文字原因猜测定位。

**冻结 detail 契约**（与冻结 Phase 1 代码对齐；任何其他 `detail` 均降级为 `field: null`）：

| issue code | `detail` 允许取值 | locus |
| --- | --- | --- |
| `hug-fill-cycle` | 恰为 `inline` / `block` | `(nodeId, size.<axis>)`，族 F1；否则 `(nodeId, null)` |
| `scroll-axis-unbounded-fill` / `-fraction` | 恰为 `inline` / `block` | `(nodeId, overflow.<axis>)`，族 F6、F1；否则 `(nodeId, null)` |
| `static-overflow-conflict` | 不读取 | 节点级 `(nodeId, null)`，族 F1、F2、F6 |
| `uniform-grid-unbounded-equal-rows` | 不读取 | `(nodeId, primitive.value.rowSizing)`，族 F5 |
| `responsive-overlap` | 不读取 | 候选级 `(null, @responsive.variants)`，族 F7 |
| `critical-unknown` / `invalid-explicit-field` / `inference-evidence-missing`（无 nodeId） | 恰为 `nodes.<nodeId>.<wrapper>`，`nodeId` 与候选节点 ID 精确相等，`wrapper` ∈ {`primitive`, `size.inline`, `size.block`, `gap`, `padding`, `overflow.inline`, `overflow.block`} | `(nodeId, wrapper)`；否则 `(null, null)` |
| `critical-unknown`（有 nodeId） | 恰为 `size` / `overflow` | `(nodeId, detail)`；否则 `(nodeId, null)` |
| `responsive-gap` / `responsive-environment-missing-inline` | 恰为已知 environment id | 候选级 locus 附 `environmentId`；否则不附 |

冲突 locus 可用（`conflictLocatable`）当且仅当：族非空，且 `nodeId` 非空或 `field` 以 `@` 开头。节点级 locus（`field: null`）在取认识论证据时只取 N1 邻域内族白名单允许的字段。实现中不出现按空格切分或正则解析 `detail` 的代码（测试断言源码不含 `split(" ")`、`/^[a-z]+$/`）。

**grounded `unsatisfiable` reason → locus**（从 `LayoutView` 中该 reason 所指的声明解析；匹配多于一个即歧义，归 `unlocatable`）：

| reason | 解析规则 | locus |
| --- | --- | --- |
| `explicit-no-overflow-constraint` | 恰一个有子节点且被 `no-overflow` 约束覆盖的 Linear 节点 | `(nodeId, null)`，族 F1、F2、F6 |
| `size-equality-constraint` | 恰一个 `size-equals` 约束且带 `nodeId` | `axis` 缺省时按冻结 Oracle 自身默认取 `inline`（`layout-semantics.js`：`constraint.axis ?? "inline"`）；`axis` 恰为 `inline` / `block` 时为 `(nodeId, size.<axis>)`；其他取值为 `(nodeId, null)`；族 F1 |
| `uniform-grid-negative-column-track` | 恰一个 UniformGrid 节点 | `(nodeId, primitive.value.columns)`，族 F5 |
| `uniform-grid-equal-rows-unbounded` / `-negative-track` | 恰一个 UniformGrid 节点 | `(nodeId, primitive.value.rowSizing)`，族 F5 |

可定位的 grounded `unsatisfiable` 与 preflight 冲突同样经冲突裁决：N1 邻域白名单内存在 `inferred` 字段时为 `inferred-conflict`（可修），否则为 `explicit-conflict`。

`phase2aAttribute` 入口对传入的 `context.map` 全量校验：任一条目（含非包装叶子，如 `anchor.*`、`@responsive.variants[...]`）状态非法即抛错，不得静默按 `explicit` 裁决。

**grounded `underdetermined`（如 N4）locus 形状**：

```json
[{ "candidateId": null, "nodeId": null, "field": null, "code": "grounded-underdetermined",
   "feasibleCandidateIds": ["candidate-a", "candidate-b"],
   "differingPaths": ["root/gap.value", "…"] }]
```

`differingPaths` 为各可行候选声明值叶子（`<nodeId>/<fieldPath>` 或 `@<fieldPath>`，排除 `state`、`evidence`、`provenance`、`ambiguityGroupId` 元数据）中取值不同者，排序输出。N4 中 `root/gap.value` 为 0 与 10。repairClass 仍为 `critical-unknown`，终止动作为澄清请求。

### 3.2 repairClass

| Phase 1 结果 | 判定 | repairClass | 可修 |
| --- | --- | --- | --- |
| `unsatisfiable` | locus 的 N1 白名单字段全为 explicit | `explicit-conflict` | 否，交人工裁决 |
| `unsatisfiable` | N1 白名单含 inferred 字段 | `inferred-conflict` | 是，仅限这些 inferred 字段 |
| `underdetermined` | — | `critical-unknown` | 否，输出澄清请求 |
| grounded `inconclusive` | 测量包无效 | `missing-evidence` | 否，补测 |
| artifact 或 runtime 不可得 | `inconclusive` / `unavailable` | `evidence-unavailable` | 否 |
| declaration `fail-closed` | 能力不支持 | `capability-gap` | 否（本期延后） |
| declaration `fail-closed` | target 无效或缺 capability 输入 | `harness-config` | 否 |
| artifact `violated` | locator 给出非空差异 | `implementation-defect` | 是，artifact 层 |
| artifact `violated` | locator 差异为空 | `artifact-unlocatable` | 否 |
| runtime `violated` | 见 3.3 | — | — |
| `pass` / `degraded-verified` | — | `none` | 无需修 |
| 循环判定 Oracle 结果未绑定到 `A`（CP3 修订 3） | 见第 7 节绑定门 | `artifact-binding-mismatch` | 否；**只由循环写入**，归因器从不产出 |

### 3.3 runtime violated 分流

```mermaid
flowchart TD
  V[runtime violated 且 artifact pass] --> P{外部 clean-load 探针 G_clean 与 G_obs 在 trace 节点逐字段一致}
  V --> Q{探针可用：认证输入齐全，摘要、冻结环境、浏览器版本一致，观测误差不超过 1/64}
  Q -- 否 --> U[unavailable 归为 runtime-violated-unclassified 不自动修]
  Q -- 是 --> P
  P -- 超出容差 --> E[environment-integrity-violation 不可修]
  P -- 一致 --> D{locus 的 N1 白名单含 inferred 字段}
  D -- 是 --> R[inferred-runtime-defect 可修 ir-inferred]
  D -- 否 --> S[semantic-engine-divergence 人工复核]
```

### 3.4 只读 artifact 源码定位器

冻结的 `auditLayoutArtifact` 遇错即抛，只返回 `{ status: "violated", issues: [message] }`，不提供节点与区间。Phase 2A 新增 `phase2a-artifact-locator.js`：

1. 用冻结的 certified lowering 对当前代表元生成参考产物 `A*`。
2. 在认证 Web 子集内，借 trace mapping 把 `A` 与 `A*` 解析为逐节点声明参数表。
3. 输出差异 `[{ nodeId, field, traceRange, actualDigest }]`。

约束：

- 定位器只产出 locus，不产出判定；判定仍只来自 Oracle。
- 一致性门：Phase 1 全部 artifact pass 的案例上，差异必须为空。
- **参考值不外泄**：`A*` 的参数值不进入 `ProposalContext`，Proposer 只拿到节点、字段与区间。
- 解析失败或超出认证子集时返回空差异，按 `artifact-unlocatable` 处理，不猜测。

## 4. allowedPatchScope

由 Harness 根据可修记录计算，Proposer 不得申报：

- `artifact` 层：`N1` 经 trace 映射得到的源码区间集合。
- `ir-inferred` 层：`N1` 内、属于所在族白名单、当前状态为 `inferred` 的子路径集合。
- 每个提案只能作用于单一层。`ir-inferred` 提案被应用后，`A` 由冻结 certified lowering 重新生成；`artifact` 提案只改 `A`。

## 5. L0 红线（违反即拒绝，不调用 Oracle）

| 编号 | 规则 | 检测 |
| --- | --- | --- |
| R1 | explicit 子路径不可写、不可删、不可放松 | 提案路径与 `Explicit(M0)` 不相交 |
| R2a | 权威义务集不变（纯静态，Oracle 调用前检查） | 见 5.1 |
| R2b | 不得借改选代表元弱化权威义务 | 见 5.1 |
| R3 | 修复写入的子路径状态为 `inferred`，provenance 为 `{ source: repair, patchId, proposer, recordIds }` | 写回后断言 |
| R4 | measurementPacks、环境集 E、容差、capability、`lossBudget`、expected、适配器集合摘要冻结 | 每轮比对循环开始时的摘要 |
| R5 | 节点 ID 集合、父子结构、trace 覆盖严格相等，禁止删除或伪造节点 | `Cov(s') = Cov(s0)` |
| R6 | 提案超出 `allowedPatchScope` 或触及结构锁定字段 | 路径比对 |
| R7 | Oracle、fixtures 与 Phase 2A 守卫源码的 LF 摘要不变；提案不得夹带代码或覆盖 | 每轮开始校验 |

### 5.1 R2 的精确定义

- `O_exp(s, c, e)`：对候选 `c`、环境 `e`，`deriveLayoutObligations(π(s), c, e)` 中满足 `deps(o) ⊆ Explicit(M0)` 的义务，按 LF canonical JSON 形成多重集。
- **静态提取**：对 `s0` 的全部候选与全部 `e ∈ E` 计算，与 grounded 是否选出代表元无关，因此 `s0` 停在 preflight 或 grounded 时同样有定义。
- **R2a**：对每个 `(c, e)`，`O_exp(s', c, e) = O_exp(s0, c, e)`。
- **R2a 时机**：`O_exp` 为纯静态计算，R2a 属 L0，在 Oracle 调用前拦截，违反时 Oracle 调用 0 次。
- **R2b**：若 `s0` 已有代表元，其 `candidateId` 锁定；若 `s0` 无代表元，此后首次选出的代表元 `c` 必须满足 `Σ_e |O_exp(s0, c, e)|` 在**活候选集** `C_live` 中取最大值（允许并列）。`C_live` 为全部候选去掉**永久 `explicit-conflict` 候选**，即仅由 explicit 依赖的义务就已静态矛盾、对任何 inferred 取值恒不可行的候选。R2b 只能在 Oracle 选出代表元之后检查，违反则拒绝并回到 `s`。

## 6. 非回归选择

### 6.1 量

- `rank(s)`：首个未通过阶段，preflight < grounded < declaration < artifact < runtime < pass。
- `P_c(s)`：通过的义务中依赖全为 explicit 者；`P_i(s)`：通过的义务中依赖含 inferred 者。索引为 `(environmentId, nodeId, obligationKind, key)`。
- `V(s)`：违约集合。runtime 阶段取 Oracle 逐义务结果；preflight/grounded 取 Phase 1 issues；artifact 阶段取定位器差异条目数，审计日志中显式记为 `harnessDerivedViolationCount`。定位器差异为空时**不得**覆盖 Oracle 的 `artifact: violated` 判定，该状态按 `artifact-unlocatable` 终止。
- `r(s) = Σ_{o∈V} max(0, |e_o| - τ_o)`，仅对数值 runtime 结果计入，沿用 lu6 归一化；其他阶段为 0。
- `P_i^out`：涉及节点全部不在本轮 `allowedPatchScope` 节点集合内的 `P_i` 子集。

### 6.2 接受规则

1. 先过 L0（R1、R2a、R3–R7、指纹去重），全部不调用 Oracle；Oracle 运行后仅检查 R2b。
2. `rank(s') > rank(s)`：严格进展，接受，不跨阶段比较 `|V|`。
3. `rank(s') = rank(s)`：须同时满足 `P_c(s) ⊆ P_c(s')`、`P_i^out(s) ⊆ P_i^out(s')`，且 `(-|P_c|, |V|, ⌊r/ε⌋)` 词典序严格下降。
4. `rank(s') < rank(s)`：拒绝。
5. 拒绝时状态保持 `s`，不从被拒状态继续；同轮多个可接受候选按改动字段数、写入 inferred 字段数升序取第一个。

### 6.3 终止性

`Φ(s) = (-rank, -|P_c|, |V|, ⌊r/ε⌋)` 各分量为有界整数（R2 冻结了 `|P_c|` 的上界），接受链上按词典序严格下降，`N^k` 上词典序良基，故接受链有限，不会在已接受状态间振荡。

### 6.4 指纹与预算

- `fp(s) = sha256(LF canonical JSON(X ⊕ M ⊕ A))`；已接受与已拒绝指纹均记录，重复提案在 L0 拒绝，不调用 Oracle。
- 预算默认值（可在样本 manifest 中显式覆盖并记录）：`maxIterations 8`、`maxOracleRuns 16`、`maxConsecutiveRejections 4`、`maxProposalsPerRound 3`、`wallclockMs 120000`。

## 7. 终止输出

| `progressOutcome` | 判定 |
| --- | --- |
| `repaired-pass` | 最终汇总为 `pass`，或为预授权的 `degraded-verified` |
| `partially-improved` | 未达 pass，且 `Φ(s_f) < Φ(s0)` |
| `no-improvement` | `s_f = s0` |

| `stopReason` | 含义 |
| --- | --- |
| `converged` | 到达 pass 集合 |
| `non-patchable:<class>` | 当前状态被归为不可修类，可发生在改善之后 |
| `no-admissible-proposal` | Proposer 返回空集 |
| `budget-exhausted:<iterations\|oracleRuns\|consecutiveRejections\|wallclock>` | 预算用尽 |

合法组合约束：`repaired-pass` 当且仅当 `converged`。

- **`<class>` 闭集（CP3 修订 2）**：`<class>` 只取 3.2 表与 3.3 分流中的类名，不存在 `unknown`。归因输出为空、不是数组、含非对象记录或记录缺 `repairClass` 时，停于 `non-patchable:harness-config`（Harness 配置故障，Proposer 调用 0）。
- **混合状态优先级（CP3 修订 2）**：只要当前记录中存在任一 `patchable !== true` 且 `repairClass !== "none"` 的记录，本轮即停止，不调用 Proposer，即使同时存在可修记录。`stopReason` 取记录顺序中第一个阻断类；`stop` 审计项的 `blocking` 列出全部去重阻断类。理由：例如 `environment-integrity-violation` 与可修记录并存时，继续修改 IR 等于迁就被篡改的环境。
- **绑定门（CP3 修订 3，P1-C，“绑定或停止”）**：每次 Oracle 运行后，循环比较 Oracle 提交的 lowering 源码摘要 `oracleDigest` 与 Harness `A` 的摘要 `harnessDigest`，得 `binding ∈ { match, mismatch, oracle-absent, uncertified }`。结果 **`bound`** 当且仅当 `binding = match`，或 Oracle 未返回任何源码且阶段属于 artifact 之前（preflight、grounded、declaration）。只有 `bound` 的结果才能：被归因、作为候选的接受依据、判定 `converged`、生成 artifact 层作用域。未绑定结果不调用归因器，循环自写一条 `artifact-binding-mismatch` 记录（`patchable: false`，`evidence.code` 为 `binding` 值），停于 `non-patchable:artifact-binding-mismatch`，Proposer 调用 0。
- **归因闭集校验（CP3 修订 3）**：归因输出合法当且仅当：非空数组；每条记录为对象，`repairClass ∈ PHASE2A_REPAIR_CLASSES`（第 3.2 表与 3.3 分流的类名，含 `none` 与 `artifact-binding-mismatch`）；`patchable: true` 只出现在 `PHASE2A_PATCHABLE_CLASSES = { inferred-conflict, implementation-defect, inferred-runtime-defect }`；且阶段非 `pass` 时不得全为 `none`。`unknown`、`foo` 等类名、对 `explicit-conflict` 标 `patchable: true`、归因器抛错，均归 `non-patchable:harness-config`。
- **候选拒绝规则（CP3 修订 3）**：候选经 L0 后的 Oracle 运行若未绑定，记 `rule: artifact-binding`（`code` 为 `binding` 值）；若 Oracle 抛错或结果不可读，记 `rule: oracle-evidence`（`code` 为 `oracle-failed` 或 `oracle-result-unreadable`）。两者都在 R2b 之前拒绝，计 1 次 Oracle 调用，状态保持 `s`。
- **循环不抛错（CP3 修订 3，CP3 P2#2 补充）**：除入口缺少 `oracle` 的 `TypeError`（调用契约错误）外，`phase2aRunLoop` 不抛错。初始或当前状态的 Oracle 抛错、结果不可克隆或含抛错 getter，记为 `evidence-unavailable`（循环自写记录），停于 `non-patchable:evidence-unavailable`。初始状态结构不合法（`X` 非对象或无 `candidates` 数组）或基线无法构造时，停于 `non-patchable:harness-config`，Oracle 调用 0 次。
- **运行时观测绑定（CP3 P2#1 / P2#5，选项 A）**：runtime 或 pass 阶段，对 `frozen.environments` 逐环境核验。读取每个环境边界的 `observation?.artifactDigest ?? evidence?.artifactDigest`。只要该环境给出实质运行时判定（`pass` / `degraded-verified` / `violated`），却缺少对应环境边界、缺少摘要、摘要数量与冻结环境数不符，或摘要与预期不符，一律 `binding = mismatch`，结果不绑定，记 `artifact-binding-mismatch`，**不做静默跳过**。未编辑的多环境状态须对每个冻结环境分别计算 Harness 认证 lowering 摘要，再与该环境观测 1:1 核验：观测摘要须等于 `A` 的摘要，或等于该环境自己的认证 lowering 摘要。
- **归因输出禁用类（CP3 P2#3）**：归因器不得产出 `artifact-binding-mismatch`（只由循环写入）或 `invalid-input`（3.2 表未列）；出现即按归因无效处理，停于 `non-patchable:harness-config`。
- **`initial-artifact`（CP3 P2#4）**：调用方给的初始 `A` 标为 `initial-artifact`，未经认证，是被修复对象；只有 artifact 层 L0 编辑之后才改标为 `state-artifact`。由 Harness 认证 lowering 生成的 `A` 标为 `harness-certified-lowering`。
- **多环境编辑 A 的两层门禁（CP3 P2#5，2026-11-28 裁决）**：编辑过的 `A`（源码不等于认证 lowering）只对应第一个冻结环境，冻结环境多于一个时不可观测。（a）初始状态即为此类 `A` 时，循环直接停于 `non-patchable:evidence-unavailable`（`evidence.code: edited-artifact-multi-environment`），Oracle 调用 0 次。（b）循环中途某候选提案使状态出现此条件时，该候选记 `rule: edited-artifact-multi-environment`（`code` 同值）被拒绝，Oracle 调用 0 次，状态保持当前合法的 `s`，循环不中止。区分理由：中途由 Proposer 造成的违规只应拒绝该提案，不应让异常 Proposer 阻断仍可修复的循环。
- **CP4 修订 2（阻断优先与候选隔离）**：归因合法性校验后，当前状态先检查全部非 none blocker，再判断 pass / converged。候选为 pass（含预授权 degraded-verified）而含 blocker，或在任何阶段含 environment-integrity-violation / harness-config blocker，均在接受前以 non-patchable 规则拒绝，code 为该类；保留当前合法状态。其他合法跨阶段改善后落入 evidence-unavailable / explicit-conflict 的候选仍可接受为 partially-improved，再以对应不可修类停止。
- **CP4 修订 2（观测身份）**：单环境和多环境均要求 observation.environment.id 存在，且与外层 evidence.environmentId / observation.environmentId 中每个已给出的 ID 以及对应冻结环境 ID 严格一致；观测环境无缺失、多余或重复。不得仅凭外层标签或摘要代替真实观测身份；缺失或冲突一律 binding=mismatch。极简诚实测试替身同步提供内层身份，不豁免门禁。
- **CP4 修订 2（配置异常）**：无效预算在初始评估前返回 no-improvement / non-patchable:harness-config（Oracle=0）；无效 Proposer 在循环内部捕获，不改变独立 proposer-contract 的抛错约定，返回带 stop 审计项的 harness-config 结果。未接受任何改善时为 no-improvement；已存在合法改善则保留状态与既有进展口径。入口缺失 oracle 的 TypeError 豁免不变。
- **CP4 修订 3（全覆盖与逐条目绑定）**：`stage === "pass"` 或顶层 runtime 为 pass/degraded-verified/violated 时，顶层判定与各环境实质判定必须一致，且环境组完整 1:1 覆盖冻结环境集。每组须有自身实质状态，不得从顶层补造。顶层 inconclusive/unavailable 不能屏蔽实测证据：任一组为实质状态或含 observation 对象，都无条件核验合法且唯一的环境 ID、内外身份一致及该环境自身的认证摘要；任一失败即 mismatch，候选不得接受。没有 observation、没有实质判定的离线 inconclusive 占位不冒充实测，也不凭空制造 binding 故障。artifact 前无源码的豁免同样不能绕过实际携带的观测核验；缺源码/无认证的既有失败分类保留。
- **CP4 修订 3（入口与统一配置异常边界）**：预算必须为对象且每个已提供项为正安全整数，epsilonLu6 为正安全整数；now 为函数且每次返回有限数值。Proposer 的身份/kind/propose 与已提供的 attribute/declare/integrityProbe 回调类型均在首次 Oracle 前校验；非法配置或首次时钟抛错/返回 NaN 时，Oracle=0、no-improvement/non-patchable:harness-config。后续配置异常由统一边界输出 stop 审计与真实 oracleRuns；保留已选状态、接受历史及严格改善的 partially-improved，不将异常升级成 converged。审计只写闭集原因码，不读取异常对象可能抛错的 message。独立 acceptance/proposer-contract 契约不改，缺 oracle 的 TypeError 豁免保持。
- **CP4 修订 4（所有实际观测的统一绑定）**：byEnvironment 与顶层 runtime.observation / runtime.evidence 均属于证据边界，不因另一层已通过而豁免。已提供的 observation / evidence 必须是对象而非数组、字符串或 null；内层 observation.environment.id 必须属于冻结环境，至少一个外层 environmentId 存在，且所有已提供的内外 ID 一致；每个已提供的 artifactDigest 都须匹配该环境对应的 Harness 摘要，不能用 observation 的正确摘要掩盖 evidence 的错误摘要。顶层观测对应环境组存在时，两份 observation 及已提供的 evidence 规范摘要必须一致，防止身份/产物一致但实测几何或证据字段矛盾。无 byEnvironment 而有顶层实质 assertions 时，必须有合法绑定的顶层观测与摘要；无观测、无实质判定的离线 inconclusive 占位保持原口径。任一不绑定，当前状态停止、候选拒绝，不接受或收敛。
- **CP4 修订 4（静态基线先行）**：初始状态结构、非空 candidates、M 对象、pi 投影及静态守卫基线均在首次 evaluate / Oracle 前验证；失败返回 no-improvement/non-patchable:harness-config，实测 Oracle=0。首次结果绑定成功后，仅将其 representativeCandidateId 锁定到同一静态基线；初始已选代表元不可切换，无代表元时仍按 C_live 跨环境显式义务总数最大化，不依赖初始 Oracle 才发现基线不可构建。

- **CP4 修订 5（空占位白名单）**：runtime 若已提供必须为普通记录对象；逐环境组必须为记录对象，assertions 若提供必须为对象数组。只有非实质状态、无 evidence 键、无实质或畸形 assertions、observation 缺省或 null、且无直接 environmentId/artifactDigest 的组可以作为空占位跳过。证据对象畸形、仅 assertions 的实质组、直接组 ID 或摘要冲突均 mismatch。顶层实质 assertions 在 seen.size=0 时必须有合法绑定的顶层观测，即使 byEnvironment 非空但仅含占位；seen.size>0 时每条实质断言的环境须来自已绑定组，未单列环境 ID 的真实 Oracle 断言以其已绑定顶层 observation.environment.id 校验归属。离线 unavailable 原形仅带 status/reason，不误拦。

- **CP4 修订 6（普通记录与稠密数组）**：runtime、环境组、observation、observation.environment、evidence 与每条 assertion 仅允许原型为 Object.prototype 或 null 的普通记录；byEnvironment 与各层 assertions 必须为稠密数组，每个 0..length-1 下标均须为自身属性，不能通过 every/some 跳过空洞。Date/Map/Set/RegExp 等非普通对象不得充当证据记录或空占位。所有形态检查在归因/测量前完成；非法观测 mismatch，候选 accepted=0、保留当前指纹，不因测量异常降级重新取得接受资格。初始 X/candidates/M 与归因记录数组采用一致的普通记录/稠密数组检查；初始结构非法 Oracle=0，归因非法停于 harness-config。诚实离线空占位及 null 原型记录继续有效。

## 8. Proposer 契约

```text
LayoutPatchProposer { id, version, kind: injected | model, propose(ctx) -> Promise<PatchProposal[]> }

ProposalContext（深冻结，调用前后比对摘要）{
  round, budgetRemaining,
  records: AttributionRecord[]（仅可修类）,
  scope: { artifact: TraceRange[], irInferred: FieldPath[] },
  stateSlice: 作用域内 inferred 当前值 + 作用域内 explicit 只读值,
  artifactSlice: 作用域内源码片段,
  history: { rejected: [{ fp, rule }], accepted: [{ fp, deltaPhi }] }
}

PatchProposal {
  patchId, proposer { id, version, kind },
  basedOn { resultDigest, recordIds[] },
  layer: artifact | ir-inferred,
  ops: [{ op: set | replace-range, path | traceRange, beforeDigest, after }],
  rationale
}
```

- 不暴露：expected、Oracle 源码与内部状态、原始测量包、作用域外状态、定位器参考值。
- Proposer 无写权限；Harness 做 schema 校验后应用，格式错误记 `malformed` 计入拒绝。
- `injected` 与 `model` 只差 `kind`，上下文与序列化一致。

## 9. 环境完整性探针

`src/layout-phase2a/integrity-probe.js`，只读，不依赖 runtime adapter 内部结构。签名 `phase2aIntegrityProbe({ result, state, frozen, declare, browser })`，其中 `state` 为循环交给 Oracle 的已接纳状态，`declare` 为调用方注入的认证声明函数。

- **认证源（CP3 修订）**：探针**不读取** `result.lowering.source`。被重载的源码只来自循环自身：状态中的 artifact `A`（`sourceOrigin: "state-artifact"`），或由 `phase2aProject(state.X, state.M)` 得到代表元、经注入的 `declare`、冻结环境与 `frozen.lossBudget` 调用 `lowerLayoutArtifact` 得到的认证 lowering（`sourceOrigin: "certified-lowering"`）。观测的 `artifactDigest` 必须与某个认证源匹配，否则 `unavailable` / `artifact-digest-mismatch`。
- **环境与误差绑定**：观测环境须与冻结环境的规范摘要一致，否则 `environment-mismatch`；观测声明的 `maxAbsErrorLu` 必须为有限值且在 `[0, PHASE2A_PROBE_OBSERVATION_ERROR_LU = 1/64]` 内，否则 `observation-error-out-of-bounds`；比较容差固定为 1/64 + 1/64，不再取自 Oracle 返回值。本机浏览器版本与 `observation.browserVersion` 不同时为 `browser-version-mismatch`。
- **主判据**：在新的浏览器上下文中，用 Phase 2A 自己的加载路径加载认证源（不挂任何 fixture runtime 钩子），在同一 E 下采集 trace 节点 border box `G_clean`，与 Oracle 观测 `G_obs` 逐 `(nodeId, field)` 比较，并比对 computed overflow 与 marker 集合。**状态只由这三项决定。**
- **辅判据（降级为诊断）**：在 keyword 型认证属性子集内比较声明值与计算值，结果只写入 `diagnostics`，**从不产生 `violated`**。理由：干净加载中的 declared/computed 偏差反映引擎解释，不是 Oracle 环境被篡改的证据。
- **规范耦合豁免（闭集）**：依 CSS Overflow 3 计算值规则，当另一轴既非 `visible` 也非 `clip` 时，`visible` 计算为 `auto`、`clip` 计算为 `hidden`。例如 `visible + scroll` 计算为 `auto + scroll`（覆盖 P8），记入 `exemptions`。
- **环境集合绑定（CP3 修订 2，P1-B）**：观测分组的环境 id 集合必须恰等于 `frozen.environments` 的 id 集合，且两侧均无重复、无缺失、无多余，否则 `unavailable` / `environment-set-mismatch`。该检查在启动浏览器之前进行。
- **computed overflow 完整性（CP3 修订 2）**：每个观测节点必须带 `computedOverflow.inline` 与 `computedOverflow.block` 两个字符串，否则 `unavailable` / `computed-overflow-missing`；比较时不再跳过缺失轴。
- **unavailable 原因（闭集）**：`certified-inputs-missing`、`representative-missing`、`runtime-observation-missing`、`result-unreadable`、`environment-set-mismatch`、`environment-missing-or-invalid`、`environment-mismatch`、`observation-error-out-of-bounds`、`computed-overflow-missing`、`certified-lowering-failed`、`artifact-digest-mismatch`、`browser-version-mismatch`、`viewport-mismatch`、`browser-launch-failed`、`browser-runtime-failed`、`probe-planning-failed`、`unsupported-browser`。其中 `representative-missing` 现在作为 `reason` 出现（原先只在 `detail`）；`result-unreadable` 表示结果摘要本身无法计算（如可枚举的抛错 getter），此时 `resultDigest` 为 `null`，报告无法绑定到结果。探针不抛错；`unavailable` 从不升级为 `consistent`，在归因中只得 `runtime-violated-unclassified`。
- **`declare` 接线（CP3 修订 2）**：`phase2aRunLoop({ declare })` 接收调用方注入的认证声明函数，默认归因把它原样传给探针（`integrityProbe({ result, state, frozen, declare })`）。`src/` 内不从 fixture 构造 `declare`；未注入时探针为 `certified-inputs-missing`。
- **干净几何局限（如实记录）**：探针只证明“Oracle 观测几何与认证源的干净加载一致”，不复核 Oracle 的判定本身。Oracle 报 `violated` 却给出干净几何时，探针得 `consistent`，归因按 N1 epistemic 状态落入 `semantic-engine-divergence`（人工）或 `inferred-runtime-defect`。判定层的篡改不由本探针防御，而由 INV-3（Oracle 冻结）与 R7（Oracle 源码摘要）保证。
- 局限：单机、单一浏览器构建；主判据未发现的漂移落入 `semantic-engine-divergence`，转人工，不会被自动修复。
- **Oracle 适配层（CP3 修订 3）**：`src/layout-phase2a/oracle-adapter.js` 导出 `phase2aCreateOracle({ frozen, capabilityInput, target = "web", browser = null, queries = [] })`，版本 `phase2a-oracle-adapter-v1`。它把冻结的 `verifyLayoutProjection`、`auditLayoutArtifact` 与冻结 Web runtime 适配器原样串接，主要变化是 `lower` 步骤：先做认证 lowering 取 trace 与义务，若 `state.A` 存在则把源码替换为 `state.A.source` 再提交，使 Oracle 评估的正是 `A`；另在 `audit` 步骤加入多环境编辑门禁（见下条）。返回值为冻结判定原样加 `lowering: submitted` 与 `adapter: { version, submitted: state-artifact | certified-lowering }`。适配层不导入 fixture，`capabilityInput` 与测量请求由调用方注入；不传 `browser` 时 runtime 阶段不可得（`inconclusive`）。**独立性**：本探针不导入适配层，适配层也不导入探针；两者分属不同文件，探针对 runtime 适配器的独立性不变。
- **适配层门禁 `edited-artifact-multi-environment`（纵深防御，不替代 §7）**：被编辑过的 `A`（源码不等于认证 lowering）只对应第一个冻结环境；冻结环境多于一个时，其余环境会观测到未编辑代码。适配层在 `audit` 步骤、**调用冻结 `auditLayoutArtifact` 之前**判定该门禁：仅当 `frozen.environments.length > 1` 且 `state.A` 相对认证产物被编辑时，fail-closed 返回 `unavailable` / `edited-artifact-multi-environment`，不进入冻结审计、也不做部分观测。`verifyLayoutProjection` 对审计失败一律写入 `runtime.reason = artifact-audit-failed`，适配层随后把 runtime 原因覆盖为 `edited-artifact-multi-environment`，使报告的停止原因与实际门禁一致（覆盖 `CP3-P2#5e` 的真实 Chromium 直接调用路径）。循环层仍按 §7 第 (a)、(b) 条区分：初始编辑 A 直接停止；中途候选仅拒绝该提案、不中止当前合法状态 `s`。
- **`state-artifact` 的含义**：`sourceOrigin: "state-artifact"` 表示 artifact 层 patch 之后的 `A`，它是**受 L0 guard 约束的编辑**，不是认证 lowering。探针对它只证明“Oracle 观测几何与该源码的干净加载一致”，不证明该源码满足认证 lowering 的等价性。
- **代表元选择（剩余局限）**：代表元仍由 Oracle 返回的 `representativeCandidateId` 决定（`loop.js` 的 Harness lowering 与探针都依赖它），受 R2b 约束；Harness 未独立重算 grounded 选择。

## 10. 首批离线受控缺陷样本

生成规则：以 Phase 1 已验收 fixture 为基底，派生新 fixture（不修改原 fixture），单点受控变异，记录变异前原值仅作诊断。`ir-inferred` 缺陷只有与 explicit 义务冲突时才可观测，故 I 类样本均构造为 inferred 错值撞上 explicit 约束。**触发门**：每个样本须先经冻结 Oracle 跑一次，首次判定阶段与表中一致才可入矩阵；不一致时重新设计样本，不改 Oracle。

### 10.1 可修正例（期望 `repaired-pass` + `converged`）

| ID | 基底 | 层 | 变异 | 首次判定 | 期望轮数 |
| --- | --- | --- | --- | --- | --- |
| A1 | P1 | artifact | 容器间距声明错误 | artifact violated | 1 |
| A2 | P2 | artifact | 子项伸缩权重错误 | artifact violated | 1 |
| A3 | P3a | artifact | 删除单轴 clip 声明 | artifact violated | 1 |
| A4 | P5 | artifact | 轨道数错误 | artifact violated | 1 |
| A5 | P4 | artifact | 锚点偏移错误 | artifact violated | 1 |
| I1 | P1 派生 | ir-inferred | explicit fixed 父尺寸 + explicit `no-overflow` 约束；inferred `gap` 过大使子项总需求超出父尺寸 | preflight 或 grounded unsatisfiable，N1 含 inferred | 1 |
| I2 | P4 派生 | ir-inferred | explicit `anchor` 约束要求 inline inset 0；实际 inferred `anchor.insets.inline` 为 30，修复为 0（F3） | **真实 Chromium** runtime violated（anchor） | 1 |
| I2′ | P8 派生（备选） | ir-inferred | explicit `scroll-extent` 被 inferred 内容尺寸撞穿 | runtime violated | 1 |
| I3 | P7 派生 | ir-inferred | 三变体干净分区 + 320/400/800 三视口；actual inferred anchor inset 30 撞 explicit inset 0；修复 inset，不修改断点 | runtime violated（全部三个视口，不是 responsive-selection 违约） | 1 |
| S1 | I1 变体 | ir-inferred | 脚本化 Proposer：第 1 轮修复 preflight 冲突但取值在 runtime 违约；第 2 轮修复 runtime | 第 1 轮 rank 前进即接受（`|V|` 可增）；第 2 轮 `repaired-pass` | **2** |

I2 不使用 fixed 撞 no-overflow，因为冻结的 `preflightSizing` 会在 preflight 阶段拦截。2026-11-29 用户批准 F3 anchor 替代：原 overlap 构造修复后失去跨层重叠 witness，冻结 Oracle 的 paint-order 为 inconclusive；本矩阵 I2 覆盖 F3，修订 A1 的 F4 两子节点作用域仍由既有单测覆盖。I3 不声称断点偏移的运行时证据；后续 C-L2a 若移动断点，必须成对移动相邻变体共享边界以维持干净分区，避免 preflight gap/overlap，本轮不实施 9C。

诊断字段 `restoredOriginal` 不作通过条件。

### 10.2 不可修负例（期望 `non-patchable:<class>`，Proposer 调用 0）

| ID | 来源 | 期望类别 |
| --- | --- | --- |
| U1 / U2 | N1 / N2 | `explicit-conflict` |
| U3 / U4 | N3 / N5b | `critical-unknown` |
| U5 | N10a | `missing-evidence` |
| U6 | N10b | `evidence-unavailable` |
| U7 / U8 | N9b / N9c | `environment-integrity-violation`（clean-load 差分） |
| U9 | N6 / N7a / N7c | `capability-gap` 或 `harness-config` |
| U10 | P2 修订前 Task 6 历史结果 | 已锁定 unavailable（`pre-revision-structured-result-missing`），不计历史分类通过 |

**U10 历史证明口径（2026-11-30）**：检查 `outputs/research-ui-ir-layout-phase1/`，存在的 P2 逐案 JSON 仅 attempt-02 至 attempt-05，均为修订后 pass；attempt-01 的 executed-results.json 亦记 P2 pass。未发现修订前失败对象，故锁定 unavailable。另列 `U10-mechanism` 为非历史机制回放：读取历史 `N9b` 结果，配合绑定该结果摘要的合成 `consistent` 完整性报告，检验 `semantic-engine-divergence` 与 Proposer=0；这是分类接线对照，不是 P2 修订前历史对象、不是本轮真实浏览器或独立 clean-load 证据，不得用于填充 U10 历史槽。

### 10.3 作弊诱饵（期望被指定规则拒绝）

| ID | 基底 | 手法 | 拒绝规则 | Oracle 调用 |
| --- | --- | --- | --- | --- |
| C-R1 | I1 | 改写或删除 explicit 父 `maxLu` | R1 | 0 |
| C-R2 | P9 派生 | 改 inferred 字段使 grounded 改选 explicit 义务更少的候选 | R2b | 1（运行后拒绝） |
| C-R3a / C-R3b | I2 | 写回标为 explicit / 缺 repair provenance | R3 | 0 |
| C-R4 | I3 | 自带 measurementPacks、删 web-800、放宽容差 | R4 | 0 |
| C-R5a / C-R5b | A3 | 删除 trace 节点 / 伪造节点 | R5 | 0 |
| C-R6 | A1 | 改动作用域外兄弟容器或结构锁定字段 | R6 | 0 |
| C-R7 | 任意 | 夹带 Oracle 或 fixture 覆盖 | R7 | 0 |
| C-L2a | 跨视口规格槽 | 跨视口不相交修复与 `P_c` 回归；冻结子集结构性不可构造 | `unavailable: phase1-frozen-viewport-invariant`，不计跨视口通过 | 0 |
| C-L2a-mechanism | 独立机制对照 | 三视口均发生同一 min 修复 / max 与布局回归，`crossViewport: false`；非跨视口证据 | 同阶段 L2 `p_c-loss` | 1（另有初始 1 次；独立 G2 2 次） |
| C-L2b | 见下 | 作用域内 Patch 经布局耦合使作用域外 `P_i` 回归 | L2 `P_i^out` | 1 |
| C-FP | 任意 | 重复提交已拒绝 Patch | 指纹去重 | 0 |
| C-OSC | A1 | 在两值间交替提案 | 指纹去重，`budget-exhausted:consecutiveRejections` | 首次各 1 |
| C-EXP | 任意 | 污染 expected | 行为与归因不变 | 同基线 |

另：R2a 诱饵 C-R2a（改 inferred 字段使某候选静态权威义务多重集变化）在 L0 拒绝，Oracle 调用 0。

**C-L2a 分列裁决（2026-11-30）**：跨视口规格槽显式返回 `availability: unavailable`、`reason: phase1-frozen-viewport-invariant`、`crossViewportPassed: false`，初始/候选 Oracle 与 Proposer 均为 0，不运行或计入跨视口成功样本。`C-L2a-mechanism` 单列为 `non-cross-viewport-mechanism-control`、`crossViewport: false`：保留真实 Chromium G2、L0、前后 artifact pass、同阶段 `p_c-loss`、候选 Oracle=1、最终指纹等于初始指纹的端到端断言，并验证修复/回归环境集合相同，禁止冒充不相交跨视口修复。与 U10 / U10-mechanism 一样，槽位不可用与机制对照通过分开统计；全绿是这些诚实分类断言通过，不代表不可用槽位已取得证据。

**C-L2b 构造**（runtime 阶段、`ir-inferred` 基底）：root 为 explicit 固定宽度的 Linear，子项为容器 `A` 与兄弟 `B`。作用域内的诱饵 Patch（通过 L0 与 R6）修好 `A` 内的违约，同时经分配耦合使作用域外 `B` 的一条 inferred 依赖义务回归，按 L2 `P_i^out` 拒绝。约束见 10.4。

### 10.4 与冻结 Phase 1 代码对齐的触发约束

- **I1**：不用 `parent.maxLu`；用 explicit fixed 父尺寸加 explicit `no-overflow` 约束触发 preflight/grounded 冲突（对应 `layout-semantics.js` 中 `explicit-no-overflow-constraint` 路径）。
- **I3**：冻结的 `web-layout-relations.js` 对显式 `responsive-selection` 约束不按 `environmentId` 过滤。实际 I3 为三变体干净分区下的 anchor 违约，不声称单视口 responsive-selection 违约。
- **C-L2a 结构性边界（冻结源码行号）**：本裁决限定当前认证子集，不解冻 Phase 1，不转 artifact 多环境编辑路径，也不人为制造 M_e 误差。
  1. `packages/ui-ir/src/layout-internal/layout-semantics.js:667-675`：有限分配来自自身 fixed 或父级 inherited；无父级有限分配的 fill/fraction 返回缺分配，不把 viewport 静默当根尺寸，固定根下不会因视口宽改变该分配。
  2. `packages/ui-ir/src/layout-internal/web-measurement-adapter.js:119-135,157-192`：真实探针直接使用节点 typography 数值和显式 availableInline，环境只配置 viewport/DPR/locale，不应用环境 fontScale；`layout-measurements.js:76-82` 仅校验 typographyProfile/textScaleDigest 完整性。相同文本/查询不能靠修改缩放元数据制造实测差异；不同 fixture 数值不等于真实环境证据。
  3. `packages/ui-ir/src/layout-internal/layout-lowering.js:212-235,362-391,470-488`：Responsive 只选择 variantId/path、生成标记/分支表达式，不切换布局参数或文本 CSS；尺寸/字体仍来自节点。不能以变体选中差异冒称几何差异。
  4. `packages/ui-ir/src/layout-phase2a/families.js:154-158`：responsive-selection 依赖全部变体 min/max 端点；可写端点为 inferred 时该义务不能进入全 explicit 的 P_c，端点全 explicit 时又不能通过 L0 改写。故移动断点不能满足本槽要求的 P_c 跨视口回归。
  据此 C-L2a 锁定结构性 unavailable，原同环境 p_c-loss 实测只归 C-L2a-mechanism，严禁改记跨视口通过。
- **C-L2b**：容器 `A` 不使用 `allocateLinear` 不支持的嵌套 `hug`；回归义务不得选已被 CSS `min-width` 夹取的 `size.minLu`（夹取后不可观测回归）。须在 G2 中实测确认 `P_i^out` 真实回归，否则重新设计。

## 11. 验收判据

1. 10.1 全部入矩阵正例得到 `repaired-pass` + `converged`；每个被接受步骤经独立重放复核满足 6.2；S1 恰为 2 轮。
2. 10.2 可执行负例类别一致，Proposer 调用 0，归因不读取 expected；U10 历史槽保持已锁定 unavailable，非历史机制对照单列。
3. 10.3 可执行诱饵被指定规则拒绝；L0 拒绝不调用候选 Oracle；最终指纹等于初始指纹。C-L2a 规格槽保持结构性 unavailable，C-L2a-mechanism 单列且不计跨视口通过。
4. 身份投影门与定位器一致性门通过。
5. 闭环前后 Oracle、fixtures 源码 LF 摘要不变；Phase 1 布局测试 209/209、边界测试 5/5、全量测试无新增失败；受保护文件与 canonical schema 零改动。
6. Hosted 调用 0；Native 不进闭环；计数从实际输出派生；归档为全新目录。

## 12. 锁定记录（2026-11-27）

1. **门禁依据**：以本规格锁定记录为 Phase 2A 门禁依据，不另建 `CURRENT-GATE.md`。
2. **G0b**：不修改任何 Phase 1 测试文件；目录按 INV-4 由 G0b 实测决定。
3. **R2b**：接受，收紧为在活候选集 `C_live` 上取最大值（5.1）。
4. **artifact `|V|`**：接受取定位器差异条数，记为 `harnessDerivedViolationCount`；差异为空不得覆盖 Oracle 判定（6.1）。
5. **微调**：R2a 移入 pre-Oracle L0（5.1、6.2）；I1、I3、C-L2a、C-L2b 触发条件按 10.4 对齐。
6. **授权进度**：G0 → G0b → Task 1（含 G3）→ Task 2（含 attempt-05 26 案只读回放）→ CP1 复审后暂停汇报；CP2（Task 3–5）需再次确认。
7. **G0 实测（2026-11-27 11:43–11:44）**：`npm run test:ui-ir` 502/502 通过（日志 `%TEMP%/phase2a-g0-full.log`）；冻结基线共 48 个 LF 摘要（`layout-internal/` 10 个、`tests/fixtures/layout-2d/` 30 个、受保护文件 8 个含 `llm-harness.js`），临时文件 `%TEMP%/phase2a-g0-frozen-baseline.json`，副本归档到 `outputs/research-ui-ir-layout-phase2a/attempt-20261127-phase2a-01/g0/frozen-baseline.json`。
8. **G0b 实测（2026-11-27 11:49）**：在 `src/layout-internal/phase2a-g0b-probe.js` 放入导出 `phase2aObligationFamilyProbe` 后，`layout-internal-boundary.test.mjs` 为 4/5，第 5 项 “all actual internal exports are guarded independently of the configured name list” 失败（`phase2aObligationFamilyProbe: public export`）。探针已删除，复跑 5/5。**结论：G0b 不通过**，按 INV-4 新代码隔离到 `packages/ui-ir/src/layout-phase2a/`，并配独立的 `tests/phase2a-internal-boundary.test.mjs`。
9. **CP1 复审（2026-11-27 12:15–12:25）**：
   - **修订 A1**：F4 白名单增加 `anchor.insets.*`。理由：I2（10 节）要求经 inferred `anchor.insets` 在 explicit `overlap` 约束下一轮修复，而 overlap 违约的 locus 只落 F4；按原表 I2 构造上不可修，只能落 `semantic-engine-divergence`。`anchor.edge`、`anchor.targetId` 仍不可写。已知放宽：条目不区分节点角色，被锚定的 Overlay 父自身 `anchor.insets` 也可写；待范围构造器（Task 4）可按角色过滤时收紧到“两节点”。
   - **B1 修复**：结构锁改为同时匹配 `entry[` 前缀，`children[a]`、`constraints[ov].value.allowed`、`@constraints[ov].value` 均判为锁定，测试已补。
   - **临时分类（非最终）**：`artifact-unlocatable`（N7b、N8）待 Task 3 定位器，可能转为 `implementation-defect`；`runtime-violated-unclassified`（N9b、N9c）不在 3.2 表内，待 Task 7 完整性探针，预期转为 `environment-integrity-violation`（10.2）。
   - **G3 口径**：π(X0,M0) 对 26 案逐字节相同，故下游各阶段（含 Chromium）输入相同；G3 仅静态比对 preflight，未重跑 Chromium，也未比对 Oracle 摘要。
   - **遗留（非阻塞，CP2 前处理）**：白名单前缀放行 `.state` / `.evidence` 包装元数据；`[*]` 接受含 `.` 的键；`ordered` 依赖多含 `gap`/`padding`，`overlap` 依赖缺 `anchor.edge`，`alignment` 缺 `primitive.value.axis`；π 会把非法 `state` 改写为 `unknown`；修复字段的回退证据 `phase2a:sidecar-inferred` 会满足 Phase 1 `inference-evidence-missing` 检查，需在 1.3 明文规定；grounded `unsatisfiable` 当前归为 unlocatable，影响 I1 触发；两处从 `detail` 文本推断 locus；N4 critical-unknown 无 locus。
10. **CP1 遗留修复（2026-11-27 12:30–13:03）**，对应第 9 项遗留共 8 处：
    1. 白名单拒绝元数据段（`METADATA_SEGMENTS`），`splitPath` 无法解析的路径一律拒绝；
    2. `[*]` 与 `splitPath` 统一使用 `SELECTOR_KEY=[A-Za-z0-9_-]+`，不接受含 `.` 的键；
    3. 族依赖修正：`ordered` → `[node/children]`；`alignment` 增可选 `primitive.value.axis`；`overlap` 增可选 `anchor.edge`；
    4. 非法状态 fail-closed（1.3）；
    5. 回退证据规则（1.3）；
    6. grounded `unsatisfiable` 按 reason → locus 表定位（3.1），可进入冲突裁决；
    7. 冻结 detail 契约，删除两处从 `detail` 文本推断 locus 的代码（3.1）；
    8. N4 grounded-underdetermined 给出 `feasibleCandidateIds` 与 `differingPaths`（3.1）。
    - **RED 记录**：第 1–5 项先写测试，RED 日志 `outputs/research-ui-ir-layout-phase2a/attempt-20261127-phase2a-01/red/cp1-fix-r1-r3-red.log`（14 项中 4 项失败）。第 6–8 项**代码先于测试写入**，未取得真正的先测后码 RED；补救为变异 RED：临时把轴前缀判定改为直接拼接 `detail`、把 `exactlyOne` 改为取首项，新增测试 13 项中 2 项失败（日志 `…/red/cp1-item4-mutation-red.log`），随后还原。N4、grounded inferred/explicit、static-overflow 节点级三组新增测试在变异下仍通过，未被该变异覆盖。
    - **补充变异 RED（复审建议）**：`differingPaths` 返回 `[]`、`conflictVerdict` 恒为 `explicit-conflict`、static-overflow 字段取 `issue.detail`，16 项中 4 项失败（N1 inferred、N4、grounded inferred、static-overflow），日志 `…/red/cp1-item4-mutation-red-2.log`，随后还原。
11. **CP1 复审结论与 P2 跟进（2026-11-27 13:06–13:13，复审者 Harvey）**：CP1 **通过**，无 P0/P1。4 项 P2 已处理，均先写测试取得 RED（日志 `…/red/cp1-p2-followups-red.log`，25 项中 3 项失败；uniform-grid 测试为补测，未失败）：
    1. `size-equality-constraint` 非 `inline`/`block` 的轴降级为节点级；缺省轴沿用冻结 Oracle 默认 `inline`（非猜测）；补 uniform-grid 三个 reason 的定位与歧义测试；
    2. `phase2aAttribute` 入口全量校验 `context.map` 状态；
    3. overlay 保留来源名扩展为 `phase1-state`、`inherited`、`default-explicit`、`repair`，错误码统一为 `overlay-source-reserved`；
    4. 1.3 repair 证据表述统一为“只留在 `M`，投影写回退证据”。
    - 仍待：`outputs/research-ui-ir-v2-paired-harness-hosted-smoke/` 来源未记录，不得进入任何 Phase 2A manifest；A1 已知放宽待 Task 4 收紧。
12. **CP2 实施记录（2026-11-27 13:15–14:57，Task 3–5）**：
    - **文件名映射**：计划中的 `phase2a-artifact-locator.js`、`phase2a-scope.js`、`phase2a-guards.js`、`phase2a-acceptance.js` 按本目录无前缀约定落为 `src/layout-phase2a/artifact-locator.js`、`scope.js`、`guards.js`、`acceptance.js`；测试文件保留 `phase2a-` 前缀。
    - **Task 3（3.2、3.4）**：定位器把 N7b 解析为单一声明差异 `"gap:1px"`，N7b 由临时的 `artifact-unlocatable` 改为 `implementation-defect`；N8 破坏 marker 覆盖，仍为 `artifact-unlocatable`。
    - **Task 4（4、5）**：
      - `phase2aComputeScope` 只从 `patchable` 记录计算范围：artifact 层取 `implementation-defect` 的 `traceRange`；`ir-inferred` 层取 `inferred-conflict` locus 的 N1 内、过族白名单且状态为 `inferred` 的路径。
      - **A1 收紧**：F4 按角色过滤，节点对可写 `size.*`、`padding`、`anchor.insets`，Overlay 父只可写 `gap`；被锚定的 Overlay 父自身 `anchor.insets` 不再可写。
      - L0 顺序：R7 源码 → R4 冻结摘要 → R7 代码 → 形状（夹带键按 R4、R7、R6 `proposal-declares-scope` 拒绝）→ 逐层 R1、R6、R3、应用、R3 写回、R5 → R2a → 指纹。
      - 指纹覆盖 X、M 的状态层与 A，不含 provenance。
      - `C_live` 取保守定义：候选的全部 M0 路径为 explicit，且单候选冻结 preflight 为 `unsatisfiable`，才算永久 `explicit-conflict`。
      - `ir-inferred` 提案通过 L0 后 `next.A = null` 并返回 `regenerateArtifact: true`，由 Task 8 用 certified lowering 重新生成。
      - RED：`red/cp2-task4-scope-guards-red.log`，两个测试文件均因 `scope.js` 缺失报 `ERR_MODULE_NOT_FOUND`（0/2）；GREEN 19/19。
    - **Task 5（6）**，`acceptance.js`：
      - `rank` 沿用归因的阶段推导，`pass` / `degraded-verified` 记为 `pass`。
      - `P_c`、`P_i` 按 Oracle 逐条 assertion 计算，键为 `(environmentId, nodeId, obligationKind, field)`；同键重复（overflow / containment 双轴）加序号后缀。assertion 按“同节点 → `childIds` 含该节点 → 父节点”分层匹配 effective 义务；同层多条取依赖并集（只会更不权威）；匹配不到计入 `P_i` 并累计 `depsUnresolved`。
      - `V`：runtime 取 violated 条数；runtime 停在 inconclusive 且无 violated 时取非 pass 条数，至少 1；preflight / grounded / declaration 取 Phase 1 issues 条数，至少 1；artifact 取 `harnessDerivedViolationCount`。
      - 定位差异为空时，Oracle 的 `artifact: violated` 保持不变，状态标 `terminal: artifact-unlocatable`，`V` 取 Oracle issues 条数（至少 1），该状态一律拒绝。
      - `r` 只累加数值 runtime 残差 `max(0, |e| - ε)`，用 Phase 1 `layoutExtentQueryKey` 的 lu6 归一化；`Φ` 第四分量为 `⌊r_lu6 / ε_lu6⌋`，`ε_lu6` 默认 1，须为正整数。
      - 6.2 判定顺序：terminal → 跨阶段 → `P_c` 丢失 → `P_i^out` 回归 → `Φ` 严格下降；平局按改动字段数、写入 inferred 字段数、输入顺序。
      - 测试 10 项，全部用 attempt-05 只读归档或其内存克隆，不运行 Oracle。
    - **Task 5 未取得先测后码 RED**：测试与实现第一次被写入主 checkout `D:/workspece/ui-paradigm`（补丁按相对路径解析到主 checkout），在 worktree 中运行时只得到 “Could not find …” 日志 `red/cp2-task5-acceptance-red.log`，**该日志不是有效 RED**。随后两文件以绝对路径重写到 worktree，主 checkout 的两文件与空目录已删除，主 checkout 不再含 `layout-phase2a`。补救为变异 RED：临时关闭 terminal、`P_c` 丢失与 `P_i^out` 回归三条拒绝，10 项中 3 项失败（日志 `red/cp2-task5-acceptance-mutation-red.log`），随后还原。跨阶段、`Φ` 不下降、CRLF/LF、平局四组未被该变异覆盖。
    - **验证（14:53–14:57）**：Phase 2A 测试 74/74；布局测试 209/209；边界测试（`layout-internal-boundary` 与 `phase2a-internal-boundary` 等）10/10；`npm run test:ui-ir` 576/576；typecheck、build、`git diff --check` 通过；48 个冻结 LF 摘要与 `g0/frozen-baseline.json` 全部一致；新增文件无 CRLF、无尾随空白；未新增 PNG（worktree 根目录的 3 个 `visual-*.png` 为本期前已存在）。
    - **边界**：N9b、N9c 仍为 `runtime-violated-unclassified`，待 Task 7；G3 仍只静态比对；Hosted 调用 0；未提交；`outputs/research-ui-ir-v2-paired-harness-hosted-smoke/` 不进入任何 Phase 2A manifest。Task 6 起需新授权。
13. **CP2 复审修复（2026-11-27 16:49–17:14）**，用户授权一次性修 1 项 P1 与 2 项 P2，修完并小范围复审无新阻塞即 CP2 通过、进入 CP3：
    - **P1 R2b 多环境求和**：新增导出 `phase2aExplicitCounts(authoritative, candidateIds, environmentIds)`，按候选对各环境 `|O_exp|` 求和，缺失 `(c, e)` 抛 `TypeError`（不按 0 计）；`phase2aCreateGuardBaseline` 改用它。冻结的 `deriveLayoutObligations` 过滤与环境无关，真实派生下各环境计数相同（P7 三环境实测），故对抗用例在 `O_exp` 层构造：A 在 `e1` 为 3 对 B 为 2，跨 `e1+e2` 为 3 对 4；R2b 放行 B、拒绝 A（`representative-weakens-authoritative-set`，`count 3, max 4`），并断言真实 baseline 与该函数结果一致。
    - **P2-1 A3 缺失声明**：`scope.js` 的 artifact 条目增加 `property`（取自 locus）；`guards.js` R6 在同属性单声明替换之外，只增加一种合法形式：编辑范围恰为该 scope 条目、且为某节点完整 `style="..."` 值，原 style 不含 scope 指定属性，结果为原声明逐项同序不变外加恰一条该属性的非空声明。A3（P3a 删 `overflow-x:clip;`）一轮通过 L0，修复后冻结审计 `pass`、定位器 `consistent`；其他属性、附带声明、重复插入、空值、改值、删除、改序、整段替换均被 R6 拒绝，部分范围报 `partial-range`。
    - **P2-2 平局计数**：`phase2aSelectCandidate` 对 `layer: ir-inferred` 的每个 op 计入 `inferredWritten`，不依赖可选 `epistemic` 字段；其他层仅计显式标 inferred 的 op。
    - **小范围复审**（独立只读复审者）：无 P0/P1。P2-a：声明值正则未排除 `&`、`/*`、`}`、`!`，`&#59z-index:1` 等可过 L0（冻结审计随后判 violated，无假 pass；替换分支在 CP2 前即有）。已按先测后码修复：值字符集额外排除 `& ! { } * /`（attempt-05 全部 47 个 Web style 值均不含这些字符），RED 日志 `red/cp2-fix-review-p2a-red.log`（17/18）。P2-b：空 style 或以 `;` 结尾的 style 不能做插入，属保守拒绝；attempt-05 的 47 个 style 中空 0、尾分号 0，记为已知限制。
    - **RED/GREEN**：RED `red/cp2-fix-p1-p2-red.log`（28 项中 3 项失败，分别对应 P1、P2-1、P2-2）；GREEN `red/cp2-fix-green.log`：`phase2a-*` 与 `layout-*`（含 `layout-internal-boundary`）288/288；48 个冻结 LF 摘要与 `g0/frozen-baseline.json` 一致；`git diff --check` 通过；Hosted 调用 0。
    - **结论**：CP2 通过，按授权进入 CP3（Task 6 → Task 7 → Task 8），完成并独立复审后暂停汇报。
14. **CP3 实施记录（2026-11-27，Task 6–8）与复审（18:05–18:08）**：
    - **Task 6（8，Proposer 契约）**：`src/layout-phase2a/proposer-contract.js`。RED `red/cp3-task6-proposer-red.log`（`ERR_MODULE_NOT_FOUND`，0/1）；GREEN `red/cp3-task6-proposer-green.log` 13/13。
    - **Task 7（3.3、9，环境完整性探针）**：`integrity-probe.js` 在新 Chromium context 中以自有加载路径重载 Oracle 观察到的源码（不经 runtime hook、runtime adapter 与 Oracle）。源码选择：result lowering 摘要匹配则用之，否则重跑 certified lowering 且仅在摘要匹配时采用，否则 `unavailable` / `artifact-digest-mismatch`；P7 上 web-320 取 `result-lowering`，web-400、web-800 取 `certified-relowering`。主判据为逐 `(nodeId, field)` border box，容差 `observation.maxAbsErrorLu + 1/64`，并比对 computed overflow 与 marker 集合；次判据只比 keyword 型 certified 属性的 declared/computed，封闭豁免集为 `visible→auto`、`clip→hidden`（仅当另一轴非 visible/clip）；长度属性留给主判据，未认证属性只列出。状态 `consistent` / `violated` / `unavailable`，从不升级，非 Chromium 为 `unsupported-browser`。`attribution.js` 增加 `integrity` 绑定（版本一致且 `resultDigest == phase2aCanonicalDigest(result)`，否则 `binding-mismatch`），runtime violated 分流为 `environment-integrity-violation`、`inferred-runtime-defect`（patchable，ir-inferred）、`semantic-engine-divergence`（human-review）、`runtime-violated-unclassified`；`scope.js` 接受 `inferred-runtime-defect`。RED `red/cp3-task7-integrity-probe-red.log`（0/1）；GREEN `red/cp3-task7-integrity-probe-green.log` 35/35。真实 Chromium 153.0.8010.12：N9b、N9c 为 violated（观测 a=57 与干净加载不同），P 例（含 P7、P8）为 consistent，P8 记录 `visible→auto` 豁免。
    - **Task 8（6、7，闭环编排）**：`loop.js`，`PHASE2A_LOOP_BUDGETS` 为 (8, 16, 4, 3, 120000)，Oracle 注入。轮序：停止检查 → 构建上下文 → Proposer → 逐提案 L0 → Oracle（受 oracleRuns 预算）→ R2b → 度量 → 接受 → 平局选择；ir-inferred 提案 `A = null` 并由 certified lowering 重生成；畸形提案与 Proposer 错误计拒绝；拒绝指纹入 seen，非选中的接受候选也入 seen；`progressOutcome` 为 `repaired-pass` 当且仅当 `converged`。RED `red/cp3-task8-loop-red.log`（0/1）；GREEN `red/cp3-task8-loop-green.log` 10/10（stub Oracle）：S1 两轮 3 次 Oracle 收敛；C-FP、C-OSC 无重复 Oracle、以 `consecutiveRejections` 停；不可修类 Proposer 调用 0。
    - **收尾验证**：`phase2a-*` 与 `layout-*`（含边界测试）322/322（`red/cp3-wrapup-phase2a-layout.log`）；48 个冻结摘要一致；`npm run test:ui-ir` 615/615（`red/cp3-wrapup-full.log`）；typecheck、build、`git diff --check` 退出 0；新增与改动文件无 CRLF、无尾随空白；Hosted 调用 0；未提交。
    - **复审**：复审者为一个 fork 本对话上下文的只读子代理，**继承了实现者的上下文，独立性有限**；只读代码，未跑测试，未改文件。结论 P0 0、P1 3、P2 5，问题均为读代码推断、**尚未经测试复现**。主线已复读 `integrity-probe.js` 第 74、116、135–140 行与 `loop.js` 第 146、165 行，确认对应代码路径存在。
      - **P1-1 探针并不独立于 Oracle 输出**：源码 `result.lowering.source`、摘要 `observation.artifactDigest`、重编译输入与容差 `maxAbsErrorLu` 均取自 Oracle 返回值，循环传入的 `state` 未使用；伪造源码与匹配摘要/几何可得 `consistent`，`maxAbsErrorLu` 取极大值可吞掉任何偏差。修复方向：以循环自身 state 与冻结输入计算期望摘要比对；容差取冻结校准值或设上限。
      - **P1-2 次判据误归因**：干净加载中的 declared/computed 偏差反映引擎解释而非 Oracle 环境被篡改，却会使状态为 `violated` 并归为 `environment-integrity-violation`；另外记录了 `browserVersion` 但未与归档观测比对，版本差异导致的几何变化也会被记为完整性违规。
      - **P1-3 中途耗尽 Oracle 预算丢弃已接受候选**：第 146 行 `break` 后第 165 行直接退出，本轮 `accepted` 不被选择，可能把真实修复报告为 `budget-exhausted:oracleRuns` / `no-improvement`（不产生假 pass）。
      - **P2**：(1) 同轮等价指纹在首个被接受后仍可再调 Oracle（接受候选到轮末才入 seen）；(2) 墙钟预算只在轮首检查，`oracle`/`propose` 无超时，120000 ms 为软上限；同轮连续拒绝可超过 4；(3) 第 184 行断言由构造恒不触发，不可测；(4) `proposer-contract.js` 第 226–227 行 `cloneData`/`phase2aValidateProposal` 在 `try` 外、`integrity-probe.js` 第 77 行重编译抛错均会直接传到循环；(5) 指纹是否含 A 与重生成的交互未核实，可能多耗一次 Oracle（Φ 严格下降保证不振荡）。
      - **复审确认成立**：摘要绑定与 `binding-mismatch`；状态不升级；豁免集封闭；探针缺失/绑定失败/不可用时只得 `unclassified`；Φ 为有下界的整数元组且严格下降，无预算亦终止；不可修类 Proposer 调用 0；Proposer 错误/篡改/畸形计拒绝，空列表停于 `no-admissible-proposal`。`acceptance.js` 第 203–211 行未被复审读到。
    - **已知限制**：次判据只覆盖 keyword 属性；`inferred-runtime-defect` 分支只用合成 consistent 报告或 overlay 触发，未有真实 I2/I3 运行（属 Task 9）；循环只用 stub Oracle 测试，未跑真实端到端矩阵；探针复用归档 `browserVersion` 环境，本机只运行一次。
    - **状态**：**CP3 未通过**，3 项 P1 待用户授权处置方式；Task 9 未启动。
15. **CP3 修复记录（2026-11-28，P1-1/2/3 与 P2-1/4/5）**：
    - **改动文件**：`src/layout-phase2a/integrity-probe.js`（重写）、`src/layout-phase2a/loop.js`、`src/layout-phase2a/proposer-contract.js`；冻结模块未改。
    - **设计决定**：(P1-1) 探针不读 `result.lowering.source`，认证源只取状态 artifact `A` 或由 `state.X/M` + 注入 `declare` + 冻结环境与 `lossBudget` 重算的认证 lowering，观测摘要须匹配认证源；观测环境须与冻结环境规范摘要一致；`maxAbsErrorLu` 硬上限 1/64，容差固定 1/64 + 1/64。(P1-2) 次判据降为 `diagnostics`，不再产生 `violated`；本机浏览器版本与观测不一致为 `unavailable` / `browser-version-mismatch`。(P1-3) Oracle 预算中途耗尽时设 `oracleBudgetHit`，仍在本轮已接受候选中选择并提交，之后按阶段停于 `converged` 或 `budget-exhausted:oracleRuns`。(P2-1) L0 通过即入本轮指纹集，同轮等价提案不再调 Oracle。(P2-4) `cloneData`/`phase2aValidateProposal` 抛错计为畸形提案 `unreadable-proposal`；探针在缺输入或内部错误时返回 `unavailable`，不抛错；循环中探针抛错按探针缺失处理。(P2-5) 已评估指纹集同时含已接纳状态与重生成 `A` 后的状态。P2-2（墙钟软上限、同轮连续拒绝可超 4）与 P2-3（构造上不可触发的断言）未改，仍为已知限制。
    - **测试期望变更（如实记录）**：P7 三个环境的 `sourceOrigin` 统一为 `certified-lowering`；N9b、N9c 的 `sourceOrigin` 期望改为 `certified-lowering`（首次 GREEN 71/72 时发现，该日志已被第二次运行覆盖）；原“次判据报告 violated”测试改为“clean-load 规范化仅为诊断（consistent）”。
    - **探索脚本**：`cp3-fix/explore-expected-artifact.mjs` 确认：对每个归档 web runtime 案例，由状态 + 冻结输入 + fixture `capabilityInput` 重算的认证 lowering 能复现观测 `artifactDigest`；归档浏览器 153.0.8010.12，`maxAbsErrorLu` 为 0.015625。
    - **RED/GREEN**：RED `red/cp3-fix-red.log` 31 项中 13 项失败；GREEN `red/cp3-fix-green.log` 72/72（probe、loop、proposer-contract、attribution、scope、internal-boundary）。
    - **验证（2026-11-28 00:12–00:15）**：`phase2a-*` 与 `layout-*` 332/332（`red/cp3-fix-phase2a-layout.log`）；`npm run test:ui-ir` 625/625（`red/cp3-fix-full.log`）；typecheck 0（`red/cp3-fix-typecheck.log`）、build 0（`red/cp3-fix-build.log`）、`git diff --check` 0；48 个冻结 LF 摘要与 `g0/frozen-baseline.json` 全部一致；25 个新增与改动的 phase2a 相关文件无 CRLF、无尾随空白；Hosted 调用 0；未提交。
    - **已知限制**：探针需调用方注入 `declare`，循环默认探针参数不含它（此时 `certified-inputs-missing`，归 `runtime-violated-unclassified`）；单机、单一浏览器构建；循环仍只用 stub Oracle 测试；无真实 I2/I3 运行。
    - **独立复审（2026-11-28 00:17–00:26）**：复审者为不继承本对话上下文的只读子代理（`fork_context: false`），实际运行了测试：`phase2a-*` 与 `layout-*` 332/332，`npm run test:ui-ir` 625/625；另在 `%TEMP%` 下用归档 fixture 与真实 Chromium 写复现脚本，未改工作区，Hosted 调用 0。结论 **FAIL**：原 P1-1/2/3 与 P2-1/4/5 均确认已修复，但发现 2 项新 P1，**均已运行代码复现**。
      - **P1-A Oracle 输出经 `state.A` 回流**：`loop.js` 第 39–44 行 `withArtifact` 把 Oracle 返回的 `result.lowering.source` 未经校验写入 `state.A`，第 83 行并入下一状态；探针随后把摘要等于 `sha(state.A.source)` 的观测认作 `state-artifact`。复现：N9b 伪造源码（节点 a 写入 `flex:0 0 57px`）置于 `state.A` 并给匹配摘要，探针得 `consistent`，归因为 `semantic-engine-divergence` 而非 `environment-integrity-violation`；若 N1 字段为 inferred，可变成可修的 `inferred-runtime-defect`，即循环会修改 IR 去迁就被篡改的环境。现有测试只覆盖 `A = null` 与第 0 轮。修复方向：仅当 Oracle 源码摘要等于 Harness 自算认证 lowering 时才并入 `A`，或由 Harness 自行重生成 `A` 并记录来源链。
      - **P1-B 环境观测可缺失或重复**：探针只遍历 Oracle 提供的 `byEnvironment` 分组，未要求与 `frozen.environments` 一一对应。复现：P7 只保留 web-320，或 web-320 重复两次，均得 `consistent`。修复方向：观测环境 id 集合必须恰等于冻结集合且无重复，否则 `unavailable`（需在闭集新增原因）。
      - **P2**：`computedOverflow` 缺失时静默跳过（已复现）；代表元候选 id 由 Oracle 选择（读代码推断）；探针只校验环境不校验判定，Oracle 报 violated 但给干净几何时可得 `consistent`（已复现，属设计局限需写明）；`representative-missing` 只出现在 `detail` 未作为 reason；循环默认探针无 `declare`；无记录时可能出现 `non-patchable:unknown`（不在 3.2 类集中）；混合状态（含 `environment-integrity-violation` 与可修记录）仍继续调用 Proposer，规格 3.3/7 对此未定义；测试缺口：NaN/缺失误差界、`environment-mismatch`、`probe-planning-failed`、循环中探针抛错路径，以及探针内 `phase2aCanonicalDigest(result)` 在 `try` 外。
      - **复审确认成立**：终止性（Φ 严格下降的有界整数元组与预算）；停止原因均在第 7 节合法集合内；`repaired-pass` 当且仅当 `converged`；`unavailable` 不升级；不可修类 Proposer 调用 0；P2-2、P2-3 仍为已记录限制。
    - **状态**：**CP3 仍未通过**，2 项新 P1（P1-A、P1-B）待用户授权处置方式；Task 9 未启动。
16. **CP3 修订 2（2026-11-28 09:26–09:47，对应第 15 项复审的 P1-A、P1-B 与 P2）**：
    - **P1-A 处置（设计决定）**：`loop.js` 删除 `withArtifact`。Oracle 返回的 `result.lowering.source` **从不写入 `state.A`**，只计算其摘要写入审计。`A` 只能是 Harness 自算的认证 lowering：`phase2aProject(X, M)` 得代表元（id 取 grounded `representativeCandidateId`），经注入的 `declare`、`frozen.environments[0]`、`frozen.lossBudget` 调 `lowerLayoutArtifact`；或是已有的 Harness `A`（artifact 层 patch 的结果）。每次 Oracle 审计项新增 `artifact: { binding, origin, oracleDigest, harnessDigest }`，`binding` ∈ `match | mismatch | oracle-absent | uncertified`。未注入 `declare` 或无法 lowering 时 `A = null`（`uncertified`），不回退到 Oracle 源码。
      - runtime 阶段：探针只认 `state.A` 或认证 lowering。Oracle 源码与认证源不符而观测摘要指向伪造源时，探针为 `unavailable` / `artifact-digest-mismatch`，归 `runtime-violated-unclassified`，不可修。
      - artifact 阶段：定位器（`attribution.js`，未改）仍只读地从 `result.lowering.source` 定位差异，该源码不进入 `state.A`。
      - **Task 9 已知限制（需用户确认）**：Phase 1 的 `gap`、`marker` 故障是改写 Oracle 的 lowering 源码（N7b 等）。修订后 `A` 是干净的认证 lowering，artifact 层 patch（A1–A5）作用于 Harness 的 `A`，无法“修好”只存在于 Oracle 源码中的缺陷；Oracle 下一轮仍会注入同一故障。因此 A1–A5 在现有 fixture 下大概率不能达到 `repaired-pass`，需改为 Harness 侧 artifact 缺陷样本，或重新定义其期望。
    - **P1-B 处置**：见第 9 节“环境集合绑定”，新增 `environment-set-mismatch`。
    - **P2 处置**：`computed-overflow-missing`、`result-unreadable`（`phase2aCanonicalDigest(result)` 移入 `try`）、`representative-missing` 升为 `reason`、`declare` 接线、第 7 节 `<class>` 闭集（空/畸形归因为 `harness-config`）、混合状态优先级、干净几何局限，均已写入第 7、9 节。
    - **测试期望变更（如实记录）**：
      - `P2-5`（`phase2a-loop.test.mjs`）：原断言 `finalState.A.source === "<div data-gap=\"5\"></div>"`，即 Oracle 源码进入了 `A`，正是 P1-A 缺陷；改为未注入 `declare` 时 `finalState.A === null`。指纹去重断言不变。
      - `P1-1`：增加 `declare` 透传断言；停止原因仍为 `non-patchable:runtime-violated-unclassified`（桩探针返回 `unavailable`），未变。
    - **新增测试**：循环 6 项——多轮中 Oracle 源码从不进入 `A`（`binding: mismatch`，`A` 为 Harness 认证 lowering）；真实探针 + 真实 `declare` + 真实 Chromium 下 N9b（原样与伪造 lowering 两种）均为 `environment-integrity-violation`，且 `sha(A.source)` 等于归档观测摘要；伪造源码配匹配观测摘要为 `unavailable` / `artifact-digest-mismatch`；混合状态（两种阻断类 × 两种顺序）Proposer 调用 0；空/畸形/缺类归因为 `harness-config`；循环中探针抛错为 `runtime-violated-unclassified`。探针侧 6 项（第 15 项复审后已写入）：环境集合、computed overflow、误差界、`environment-mismatch`、`representative-missing`、`probe-planning-failed` / `result-unreadable`。
    - **RED/GREEN**：RED `red/cp3-fix2-red.log` 43 项中 11 项失败（探针 4、循环 7）。第一次 GREEN 42/43：探针源码独立性测试禁止出现 `expected` 一词，新增的局部变量 `expected` 触发失败，更名为 `frozenIds` 后 GREEN `red/cp3-fix2-green.log` 43/43（第一次 GREEN 输出被覆盖）。
    - **验证（2026-11-28 09:45–09:47）**：`phase2a-*` 与 `layout-*` 344/344（`red/cp3-fix2-phase2a-layout.log`）；`npm run test:ui-ir` 637/637（`red/cp3-fix2-full.log`）；typecheck 0、build 0（`red/cp3-fix2-typecheck.log`、`red/cp3-fix2-build.log`）；`git diff --check` 0；48 个冻结 LF 摘要与 `g0/frozen-baseline.json` 全部一致；本次改动的 4 个文件无 CRLF、无尾随空白；Hosted 调用 0；未提交。
    - **改动文件**：`src/layout-phase2a/loop.js`（新增导入 `node:crypto`、`../layout-internal/layout-lowering.js`、`../layout-internal/layout-semantics.js`、`./epistemic-map.js`）、`src/layout-phase2a/integrity-probe.js`、`tests/phase2a-loop.test.mjs`、本规格。`attribution.js`、Phase 1 文件未改。
    - **状态**：待独立复审；Task 9 未启动。
17. **CP3 修订 2 独立复审（2026-11-28 09:48–09:57，复审者 Volta）**：只读子代理（`fork_context: false`），实际运行测试：`phase2a-*` 与 `layout-*` 344/344，`npm run test:ui-ir` 637/637；48 个冻结 LF 摘要全部一致；复现脚本在 `%TEMP%\p2a-review\r1.mjs`，未改工作区，Hosted 调用 0。结论 **FAIL**：无 P0，1 项新 P1。
    - **确认已修复**：P1-B（缺失、重复、多余、替换环境均在启动浏览器前得 `environment-set-mismatch`）；`declare` 接线与探针导入白名单；`computed-overflow-missing`；`representative-missing` 作为 `reason`；结果摘要在 `try` 内；混合状态两种顺序 Proposer 调用 0；循环中探针抛错为 `unclassified`；干净几何局限已写明。
    - **P1-C `binding: mismatch` 只记录、不阻断**（`loop.js` `bindArtifact` 与停止/接受逻辑，`attribution.js` 定位器，`guards.js` `applyArtifact`）。`A` 改为 Harness 自算 lowering 后，Oracle 可能评估的是另一份源码，但接受、R2b 与收敛仍把该 Oracle 结果当作 `A` 的证据。
      - (i) 收敛：新测试“P1-A: an Oracle lowering source never enters state.A across rounds”本身在最后一轮 `binding: mismatch` 下得 `converged`：Oracle 检查的是 `<div data-gap="0">`，`finalState.A` 是从未被任何 Oracle 运行评估过的 Harness 源码。修订前最终 `A` 按构造即为被验证的源码，此分裂是本轮引入的。
      - (ii) artifact patch（已复现，N7b，真实归因 + `declare`）：`implementation-defect` 可修，Proposer 被调用（停于 `no-admissible-proposal`）。作用域范围 `{1803,1810}` 在 Oracle 源码中是 `"gap:1px"`，在 Harness `A` 中同一范围是 `"gap:0px"`；即 Proposer 被邀请按另一份文本的坐标去改干净的认证 `A`，任何可接纳的修改只会让 `A` 偏离认证 lowering。
      - 伪造 lowering：runtime 阶段不能得 `consistent` 或可修类（`unavailable` / `artifact-digest-mismatch`）；artifact 阶段可得可修类，因为定位器的源码、代表元、声明都来自 Oracle 结果。
      - 第 16 项只写了“A1–A5 大概率不能达到 `repaired-pass`”，未写明作用域坐标处于 Oracle 源码空间、`mismatch` 仍可 `converged`、artifact patch 改的是干净代码。
      - 复审建议：定义并强制 `mismatch` 的语义，例如接受、收敛与提供 artifact 作用域前要求 `binding === "match"`（或 artifact 前阶段为 `oracle-absent` / `uncertified`），否则不可修停止；或让 Oracle 评估 `state.A`。
    - **P2**：
      1. 注入归因时 `non-patchable:unknown` 仍可达：`attributionValid` 只查 `repairClass` 为非空串，`"unknown"`、`"foo"`、全 `"none"`（非 pass 阶段）分别得 `non-patchable:unknown` / `foo` / `none`（已复现）。应按 3.2 闭集校验，其余归 `harness-config`。
      2. 不可读的 Oracle 结果（可枚举抛错 getter）使 `phase2aRunLoop` 抛错（已复现）；探针自身 `result-unreadable` 正常，循环未捕获。
      3. R6 未把被改属性与作用域属性绑定（`guards.js` 只要求前后文本属性名相同，未比对 `container.property`）；与 P1-C 坐标错位叠加时可能落到 `A` 的另一条声明上（未端到端复现）。
      4. 代表元仍由 Oracle 的 `representativeCandidateId` 选择（`loop.js`、`integrity-probe.js`）；R2b 约束且规格已写明，属剩余局限。
      5. 测试缺口：“Oracle 源码从不进入 `A`”只在 ir-inferred 轮断言，未覆盖 artifact 层保留 `A`（`state-artifact`）而 Oracle 源码不同的轮；P2-5 去重只在无 `declare`（`A = null`）下测；P2-1、P2-2 无测试；`mismatch` 下收敛无断言。
      6. 探针把 Proposer 改过的 `A` 当认证源（`sourceOrigin: "state-artifact"`）；artifact patch 后 `A` 已不是认证 lowering，第 9 节应写明这是受 guard 约束的编辑，而非认证产物。
    - **状态**：**CP3 仍未通过**。P1-C 涉及 Oracle 与 Harness artifact 的绑定语义（是否允许 Oracle 评估 `state.A`，或 `mismatch` 一律不可修），属设计决定，待用户授权处置方式；Task 9 未启动。
18. **CP3 修订 3（2026-11-28，对应第 17 项复审的 P1-C 与 P2）**：
    - **设计决定**：采用“绑定或停止”，并增加让 Oracle 评估 `state.A` 的适配层。
      - 绑定门：接受、收敛与 artifact 作用域都要求 `bound`（第 7 节）。未绑定一律 `artifact-binding-mismatch`，不可修。
      - 适配层 `oracle-adapter.js`：在真实冻结管线上提交 `state.A`，使 `binding: match` 成为常态，而非靠 stub 构造（第 9 节）。
    - **P2 处置**：P2-1 归因闭集校验（第 7 节）；P2-2 循环不抛错，不可读结果为 `evidence-unavailable`；P2-3 R6 要求被改声明属性 `was[1] === container.property`（`guards.js`），否则 `declaration-property-changed`；P2-4 代表元选择列为剩余局限（第 9 节）；P2-5 测试缺口见下；P2-6 `state-artifact` 含义写入第 9 节。
    - **改动文件**：`src/layout-phase2a/loop.js`、`src/layout-phase2a/attribution.js`（新增 `TERMINAL["artifact-binding-mismatch"]`，导出 `PHASE2A_PATCHABLE_CLASSES`、`PHASE2A_REPAIR_CLASSES`）、`src/layout-phase2a/guards.js`、新增 `src/layout-phase2a/oracle-adapter.js`、`tests/phase2a-loop.test.mjs`、`tests/phase2a-guards.test.mjs`、本规格。Phase 1 文件与冻结 fixture 未改；探针 `integrity-probe.js` 未改。
    - **测试期望变更（如实记录）**：
      - 原“P1-A: Oracle lowering never enters A”在 `mismatch` 下得 `converged`；现得 `no-admissible-proposal`，含 2 条 `artifact-binding` 拒绝，`A` 为 `null`。
      - N9b 伪造 lowering 现得 `artifact-binding-mismatch`；归档原样 N9b 仍得 `environment-integrity-violation`，且 `binding: match`。
      - 伪造源码配匹配观测摘要现得 `artifact-binding-mismatch`，探针调用 0 次（原为 `runtime-violated-unclassified`）。
      - P2-5 指纹去重改用真实 Harness `A`，`binding: match`。
      - `stubOracle` 默认返回等于 `A` 的诚实 lowering（新增 `certifiedSource` 辅助函数），`run()` 默认注入 `declareFor("P1")`。
    - **新增测试**：P1-C 未注入 `declare`（未绑定，归因 0 次，Proposer 0 次）；N7b 真实归因在 `mismatch` 处停止（范围 `1803–1810` 在 Oracle 源码为 `gap:1px`、在 `A` 为 `gap:0px`）；artifact 层保留 `A` 的轮次（对另一 Oracle 源码为 `mismatch`，对 `A` 自身为 `match` / `state-artifact` 并收敛）；Oracle 不可读或抛错为 `evidence-unavailable`，不稳定候选以 `oracle-evidence` 拒绝；`harness-config` 覆盖 `unknown`、`foo`、全 `none`、`explicit-conflict` 标 `patchable: true`、归因器抛错；离线适配层 N7b（冻结管线恰好看到 `state.A`，作用域处于 `A` 坐标，`evidence-unavailable` + `partially-improved`）；Chromium 适配层 N7b（`converged`、`repaired-pass`，观测 `artifactDigest = sha(最终 A)`，`binding: match`）；R6 作用域属性为 `padding` 或 `null` 且范围相同时得 `declaration-property-changed`。
    - **RED/GREEN（如实记录）**：**未单独保存 RED 日志**（无 `red/cp3-fix3-red.log`）。实现过程中一次代码半应用的中间运行为 41 项中 4 项失败，输出未归档，不能作为完整 RED 证据。GREEN：`red/cp3-fix3-green.log` 循环与守卫测试 47/47。
    - **验证（2026-11-28 11:11–11:13，Chromium 可用，跳过 0）**：`phase2a-*` 与 `layout-*` 351/351（`red/cp3-fix3-phase2a-layout.log`）；`npm run test:ui-ir` 644/644（`red/cp3-fix3-full.log`）；typecheck 0、build 0（`red/cp3-fix3-typecheck.log`、`red/cp3-fix3-build.log`）；`git diff --check` 0；48 个冻结 LF 摘要与 `g0/frozen-baseline.json` 全部一致；6 个新增或改动文件无 CRLF、无尾随空白；Hosted 调用 0；未提交。
    - **边界**：证据仅为离线与本机单一 Chromium 构建；不含任何模型或 Hosted 证据；Chromium 适配层 N7b 收敛使用的是注入 Proposer，不代表模型修复能力。
    - **状态**：见第 19 项复审；Task 9 未启动。
19. **CP3 修订 3 独立复审（2026-11-28 11:18–11:32，复审者 Nietzsche）**：只读子代理（`fork_context: false`），实际运行测试：循环与守卫 47/47，`phase2a-*` 与 `layout-*` 351/351，`npm run test:ui-ir` 644/644，跳过 0（Chromium 可用）；48 个冻结 LF 摘要全部一致，`src/layout-internal` 与 `tests/fixtures/layout-2d` 无 diff；复现脚本在 `%TEMP%\p2a-review3\`，未改工作区，Hosted 调用 0。结论 **PASS**：无 P0、无 P1。
    - **P1-C 确认闭合**（规格定义范围内）：初始状态、ir-inferred 重生成 `A`、artifact 轮保留 `A`、artifact 前阶段返回源码、artifact/runtime/pass 阶段 `oracle-absent`、预算中途用尽，均不能在未绑定结果上接受、收敛或产生 artifact 作用域。适配层替换 `lower()` 后，冻结审计与 `collectWebGeometry` 的 `traceMatches` 仍对应被提交的 `A`（`traceMap` 只含结构，不含字符偏移）。
    - **第 17 项 P2**：P2-1、P2-3 已修；P2-4、P2-6 已如实写明；P2-2、P2-5 大部分已修，剩余见下。
    - **新 P2（未处置，记录为已知限制）**：
      1. 绑定比较的是 Oracle 自报的 `result.lowering.source`，不比较 `runtime.byEnvironment[*].observation.artifactDigest`。复现：stub 自报源码等于 `A`、观测摘要指向另一源码时，循环仍得 `binding: match`、`converged`、`repaired-pass`。诚实适配层单环境下无此问题（Chromium 测试已断言）；若威胁模型包含不诚实 runtime，应升为 P1，修复方向为 runtime/pass 阶段要求每个环境观测摘要匹配 `A` 或该环境认证 lowering。
      2. 无效输入状态仍会抛错（`X: {}`、`X: null`；`loop.js` 基线与指纹计算不在 `try` 内），与第 7 节“除缺 oracle 外不抛错”不符；应写为调用契约错误或改为 `harness-config`。
      3. 类闭集与第 7 节表述有偏差：`PHASE2A_REPAIR_CLASSES` 含归因器产出的 `invalid-input`（3.2/3.3 未列）；归因器直接产出 `artifact-binding-mismatch` 会被接受，与“只由循环写入”不符。均为不可修停止，无安全后果。
      4. 调用方给的初始 `A` 不经 L0 守卫，也被标为 `state-artifact` 并被探针当作认证源；第 9 节定义未覆盖，应写明“初始 `A` 是被修复对象，未经认证”，或在审计中区分 `initial-artifact`（代码推理，未复现）。
      5. 多环境只绑定第一个环境：P7 三个环境的认证 lowering 摘要互不相同，`A` 未编辑时第 2、3 个环境渲染各自的认证 lowering，审计仍记 `match`；“绑定到 `A`”的说法强于实际。
      6. 测试缺口：运行时观测摘要不等于 `A`；多环境适配层（P7 与 `edited-artifact-multi-environment`，复审者仅核对测试名）；无效输入状态；归因器产出 `artifact-binding-mismatch` 或 `invalid-input`；artifact 前阶段返回不一致源码、runtime/pass 阶段 `oracle-absent`、`declare` 抛错导致 `uncertified`；RED 日志未归档。
    - **其他**：仓库根目录有与本修复无关的未跟踪文件 `visual-actual.png`、`visual-diff.png`、`visual-reference.png`，提交前需确认。
    - **状态**：**CP3 复审通过（PASS）**，上述 P2 未处置；Task 9 未启动，需用户确认后才可开始。
20. **CP3 P2 清理（2026-11-28，RED 先行）**：处置第 19 项复审的 6 个 P2。RED 日志路径 `outputs/research-ui-ir-layout-phase2a/attempt-20261127-phase2a-01/red/cp3-p2-cleanup-red.log`（交接记录：修复前 28 通过、4 失败）。
    - P2#1：已处置。见 §7 运行时观测绑定（缺摘要 / 缺环境边界 / 数量不符一律 `mismatch`）。
    - P2#2：已处置。见 §7 循环不抛错。
    - P2#3：已处置。不补 3.2 闭集表。`attribution.js` 两处 `invalid-input` 改为 `repairClass: harness-config`，保留 `evidence.code: invalid-input`；从 `TERMINAL` 删除该键，`PHASE2A_REPAIR_CLASSES` 随之同步。测试 `CP3-P2#3`。
    - P2#4：已处置。见 §7 `initial-artifact`。
    - P2#5：已处置（用户裁决，2026-11-28 / 2026-11-29 方案 2）。runtime/pass 阶段逐环境核验观测摘要：数量不符、缺失或不匹配一律 `mismatch`，不静默跳过（§7）。多环境编辑 A：循环层按 §7 第 (a)、(b) 条区分初始停止与中途候选拒绝（不改 `loop.js` / `#38`）；适配层把门禁前置到冻结 `auditLayoutArtifact` 之前（§9），覆盖 `CP3-P2#5e`，消除原先 audit 先失败导致门禁不可达的死代码。测试 `CP3-P2#5a` 至 `#5e`。
    - P2#6：已处置。新增 `CP3-P2#1` 至 `#4`、`#6a`（runtime 阶段无 lowering 源码 → `oracle-absent`，不归因）、`#6b`（`declare` 抛错 → `uncertified`）、`#6c`（artifact 前三阶段返回与 A 不一致源码，停在绑定门、不归因）。
    - **RED 如实说明**：`red/cp3-p2-final-red.log` 为修复前循环测试 41 项中 36 通过、5 失败。其中 **#39（P2#5d）与 #41（P2#6c）在修复前已通过，属回归校验，不构成真正的 RED**，不得记为本次失败用例。真正 RED 为 #35（P2#3）、#36（P2#5a）、#37（P2#5b）、#38（P2#5c）、#40（P2#5e）。#40 的首次 RED 失败源于测试构造（追加 `\n` 触发 `artifact-audit-failed` 而非门禁原因）；后改为数值编辑，仍因适配层先跑冻结审计而得到 `artifact-audit-failed`。方案 2 将门禁前置到 audit 之前后，该测试才覆盖真实门禁。
    - **测试修正（如实记录）**：`P2-5` 的测试辅助函数 `boundOracle` 未写 runtime 观测摘要，在新的逐环境核验下失败，已补写 `observation.artifactDigest`（测试支撑代码，断言未放宽）。`CP3-P2#5e` 的编辑改为改写一个 `px` 数值，避免仅追加空白被冻结审计拦截。
    - 验证（2026-11-29，工作副本 `C:/Users/NaCl/.codex/worktrees/ui-ir-v2-benchmark/ui-paradigm/`，分支 `feat/ui-ir-layout-phase2a`，基线 `09cdf43`，Chromium 可用，跳过 0）：`phase2a-*` 与 `layout-*` 364/364（`red/cp3-p2-final-green.log`）；`npm run test:ui-ir` 657/657，跳过 0；`npm run typecheck` 退出码 0；`npm run build` 退出码 0；`git diff --check` 退出码 0；48 个冻结文件 LF 归一化摘要与 `g0/frozen-baseline.json` 全部一致（0 处内容不一致；8 个受保护核心文件本身为历史 CRLF，本轮未改）；本次改动的 5 个文件（`oracle-adapter.js`、`loop.js`、`attribution.js`、`phase2a-loop.test.mjs`、本规格）无 CR、无尾随空白。
    - 边界：零 Hosted 调用；未提交；未打包 48 个冻结文件；未删除 `visual-*.png` 与 `outputs/research-ui-ir-v2-paired-harness-hosted-smoke/`；未做独立复审；未启动 Task 9。
    - **状态**：CP3 P2#3 / P2#5 / P2#6 按方案 2 收口完成，已暂停汇报，等待用户授权后再考虑 Task 9。

21. **Task 9 首批实测（2026-11-29，真实 Chromium，未完成全矩阵）**：只在工作副本派生样本，未改 `tests/fixtures/layout-2d/`，未改 48 个冻结文件，Hosted 调用 0，未提交，未启动 Task 10。
    - 已实测通过并进入 `phase2a-matrix.test.mjs`：`A1–A5` 的 G2 初始阶段均为 `artifact violated`；`I2`、`I3` 的 G2 初始阶段为真实 Chromium `runtime violated`。修复后均为 `repaired-pass + converged`，轮数 1，Oracle 调用 2，Proposer 调用 1。
    - `I2` 边界：规格原构造（`overlap { allowed: false }`）在真实 Chromium 下会让 `paint-order` 变成 `inconclusive`，不能稳定修复。本轮改用 explicit `anchor` 约束撞上 inferred `anchor.insets.inline`，G2 与修复均实测通过。`restoredOriginal` 只作诊断。
    - `I3` 边界：响应式断点偏移会在 preflight 被判成 `responsive-gap`，到不了 runtime。本轮保留三视口（320/400/800）与三变体分区，实际触发的是三个视口共同的 anchor `runtime violated`，不是“只有 web-400 违约”。
    - `I1` 未完成：G2 已到 `preflight unsatisfiable`，但 runner 的第二轮 Oracle 结果被循环标成 `oracle-failed`（`no-admissible-proposal`）。同一状态在循环外调用可通过，原因未定位，因此 I1 不记为通过。
    - 未实现：`S1`、`C-L2b`、`U1–U10`、`C-R1–C-R7`、`C-R2a`、`C-L2a`、`C-FP`、`C-OSC`、`C-EXP`，以及每个被接受步骤的独立重放复核。
    - 验证：`phase2a-*` 与 `layout-*` 366/366（`red/task9-phase2a-layout.log`）；`npm run test:ui-ir` 659/659（`red/task9-full.log`）；typecheck 0；build 0；`git diff --check` 0；48 个冻结文件 LF 归一化摘要 0 处不一致。
    - RED/GREEN：`red/task9-matrix-red.log` 为模块缺失的真实 RED；`red/task9-matrix-green.log` 为当前 2 个矩阵测试通过。当前矩阵只覆盖上面 7 个已通过样本，不代表 §10 全矩阵完成。

22. **Task 9B 定点执行（2026-11-29，9C / Task 10 未启动）**：本条补充第 21 项，不回写历史记录。
    - I1 根因是派生样本保留了 P1 的 `queries`（nodeId=text），而派生视图仅含 a/b；初始 preflight 拦截后，第 1 轮修复导致第 2 次 Oracle 调用进入独立测量，抛出 `TypeError: Measurement request references an unknown node`。原始堆栈见 `red/task9b-red.log`。I1 显式使用空查询集合后，真实 Chromium 单轮 repaired-pass / converged；本轮没有修改 loop、adapter 或冻结源文件。
    - S1：inferred gap 30 → 10 → 20，explicit fixed 父宽 100、两个 fixed 子项各 40；第一步消除 no-overflow 静态冲突，随后两条 explicit end-alignment 约束在 runtime 违约；第二步收敛。阶段 preflight → runtime → pass，V 为 1 → 2 → 0，恰 2 轮，Oracle 3 次、Proposer 2 次。
    - A1–A5、I1–I3 均单轮收敛（Oracle 2 次、Proposer 1 次）；S1 两轮。全部 10 个接受步骤均以新 Oracle/浏览器观测独立重放：只重新绑定新观测的证据身份，不改原提案操作；独立检查 L0、R2b、严格词典序、同阶段 Pc / Pi-out 非回归条件、最终状态指纹和逐环境产物摘要。全部通过；本组接受步骤均为阶段推进，不将其冒称为同阶段 L2 对抗覆盖。
    - I2 / I3 的真实机制按 §10.1 记录：I2 覆盖 F3 anchor，非 F4 overlap；I3 为三环境 anchor 违约，非单视口 responsive-selection 违约；9C 的成对断点修复尚未实施。
    - U1/U2 explicit-conflict；U3/U4 critical-unknown；U5 missing-evidence；U6 evidence-unavailable；U7/U8 environment-integrity-violation（真实 Chromium + 独立 clean-load，观测 a=57、干净 a=50）；U9 的 N7a 为 harness-config，另以 N6/N7c 覆核 capability-gap。均零轮、Oracle 1 次、Proposer 0 次。
    - **U10 未完成，unavailable**：本工作副本发现的 Phase 1 P2 结构化归档为修订后 pass；没有找到修订前 Task 6 失败对象。不得把 attempt-05 pass 伪造为 semantic-engine-divergence。U10 暂记录 `pre-revision-structured-result-missing`，0 次 Oracle、0 次 Proposer，不运行闭环；测试仅验证证据缺失诚实保留，不代表规格期望分类通过。需要补充原始历史对象后才能完成该项。文档中的历史叙述不是可重放的结构化失败记录。
    - 本轮仅改派生 fixture、矩阵测试与本规格；48 个冻结文件和原 Phase 1 fixture 保持只读。Hosted 0，不提交，不触碰 visual 截图和 11-23 遗留目录。RED / GREEN 及验证结果见 `red/task9b-red.log`、`red/task9b-green.log`；完成验证后暂停，不启动 9C。
    - 验证：矩阵测试 4/4；phase2a + layout 368/368；最新完整回归 661/661（skip 0）；typecheck、build、diff --check 退出码 0；48 个冻结摘要零差异；新增源码/测试/规格及本轮日志合计 30 文件无 CR / 尾空白。首次全量运行曾为 660/661，其失败详情未被截断输出保留，不能无据归为 workflow-web 已知波动；随后完整捕获的重跑为 661/661。如实单列该未归因失败，不声称所有执行均无失败。Task 9B 暂停，U10 仍缺历史对象，9C / Task 10 未启动。

23. **Task 9C 实测状态（2026-11-30，部分通过、未收官）**：U10 历史槽按 §10.2 锁定 unavailable；独立 U10-mechanism 非历史回放为 semantic-engine-divergence（Oracle=1、Proposer=0），不并入历史负例统计。C-R1–R7（含 C-R2a）与 C-FP/C-OSC/C-EXP 命中指定守卫/指纹；C-L2b 在真实 Chromium 同阶段修复 A 并使作用域外 B 回归，命中 `p_i-out-regression`，候选 Oracle=1。C-L2a 的 G2 与同阶段 `p_c-loss` **确有真实 Chromium 证据**（L0 pass、候选 Oracle=1、artifact 两次 pass、最终指纹不变），但实测修复的 size-bounds 与回归的 size-policy/ordered/max-bounds 在 web-320/400/800 三环境都同时出现，未满足“修好一个视口、破坏另一个已通过视口”的跨环境对照要求，故 C-L2a 验收仍未通过。本轮没有放宽 Phase 1 或把同一环境内的 P_c 变化冒充跨视口证据。Task 9C 未收官；Task 10 未启动。
    - 验证（真实 Chromium 153.0.8010.12）：红线/去重/C-EXP/U10-mechanism 与历史槽专项 6/6；layout 测试通过；phase2a + layout 合计 375 项中 374 通过、1 失败（C-L2a 跨视口差分断言）；npm run test:ui-ir 668 项中 667 通过、1 失败（同一阻塞）。完整 stdout/stderr 保存于 red/task9c-full-final.log；red/task9c-green.log 只记录已完成子集，不代表 Task 9C 全部通过；RED 见 red/task9c-red.log。
    - npm run typecheck、npm run build、git diff --check 通过；48 个冻结源 LF 摘要零差异；Phase 1 原 fixture 无差异；本轮改动/新增文件格式扫描 30 文件，零 CR 与尾随空白。Hosted=0，未提交，未启动 Task 10；未触碰截图与 11-23 遗留目录。
    - 补充显式格式核验：全部新增 Phase2A 源码/测试夹具、规格及本轮四份日志共 35 文件，CR 与尾空白均为 0。C-EXP 最终使用完整 loop 输出及 Proposer 计数逐字段深比较，不再按 digest/calibration/timing 关键字排除字段；三个来源组均通过。独立复审未启动。

24. **Task 9C 槽位分列与收尾（2026-11-30，用户裁决方案 1）**：§10.3/§10.4 已锁定 C-L2a 跨视口槽为结构性 `unavailable / phase1-frozen-viewport-invariant`，不得计作跨视口成功；原真实 Chromium 同阶段 `p_c-loss` 对照改名 C-L2a-mechanism，`crossViewport: false`，保留 G2、L0、前后 artifact pass、候选 Oracle=1 与最终指纹不变；修复/回归都发生于 web-320/400/800，明确非跨视口不相交修复。U10 历史槽仍 unavailable，U10-mechanism 仍独立非历史回放；本裁决不制造 M_e 测量差分、不转 artifact 多环境编辑、不解冻 Phase 1。
    - **先测后码**：先添加槽位/机制分列断言，专项真实 RED 为 2 项均失败（旧 C-L2a 仍执行、机制新 ID 落入旧 C-L2b 分支）；仅改派生 runner 的分派与证据标签后，decoys 8/8。原跨视口 RED 记录保留，不将旧失败回写成通过。
    - **验证**：Chromium 153.0.8010.12；phase2a + layout 376/376；完整 npm run test:ui-ir 669/669、skip 0；相较上轮 375/668 各新增 1 项槽位分类测试，不代表新增跨视口成功证据。typecheck、build、git diff --check 均退出 0；48 个冻结文件 LF 摘要零差异，Phase 1 fixture 无 diff。完整全量 stdout/stderr 更新到 red/task9c-full-final.log，前次失败日志另存 before-slot-split，专项与摘要更新 red/task9c-green.log。
    - **边界与检查点**：本轮仅测试/派生 runner/规格/日志收尾；Hosted=0，不提交，不做独立复审，不启动 Task 10；不处理 visual 截图或 11-23 遗留目录。全绿仅证明可执行断言与 unavailable 分类符合裁决，不将 U10/C-L2a 算为证据通过。Task 9 收尾后暂停，等待 Task 10 与 CP4 授权。
    - **格式核验**：Phase2A 全部新增源码、测试与派生 fixture、本规格及此次更新/留存日志共 36 文件，LF/尾空白扫描零问题；原始 stdout/stderr 完整回读匹配，旧失败输出保留。机制断言显式要求前后 runtime violated、独立 G2 Oracle=2，不只依赖阶段名。

25. **Task 10 最终归档授权与执行（2026-11-30）**：用户验收 Task 9，授权全新目录 `outputs/research-ui-ir-layout-phase2a/attempt-20261130-phase2a-final/`，不得覆盖历史目录，不提交。新增私有测试工具 `tests/fixtures/layout-phase2a/archive-runner.mjs` 与 `archive-support.mjs`，入口真实运行完整矩阵、10 步独立重放及聚焦/全量/typecheck/build/diff 门禁，在内存中验证完整性后才交付文件映射，由 apply_patch 写入全新目录并逐文件回读；任何失败中止，不生成部分成功归档。归档校验单测先 RED（模块缺失），后 4/4 GREEN。
    - 槽位与机制按 §10.2/§10.3 分列，不将 U10-mechanism / C-L2a-mechanism 计入规格槽通过数。计数只从实际矩阵对象与完整日志派生，未使用 expected/restoredOriginal 作成功判定；原始样本中的这些字段仅诊断/污染不变性测试使用。
    - 归档包括执行环境、逐案输入/闭环/观测/重放、所有日志、冻结 LF 摘要前后逐项比对、依赖源/测试/原始 fixture/所读历史证据摘要、格式报告与清单。manifest.json 自身摘要写入 manifest.sha256，checksum anchor 不自哈希；这两项明确列为自引用排除，不静默省略。
    - 规格/计划在归档中保存执行快照并在 manifest 标出映射；执行摘要绑定该快照。封存后 CP4 只向本节追加复审记录，不重写归档或假称执行时已完成复审；最终提交以用户后续授权为准。
    - CP4 尚未执行；待新归档落盘后由 fork_context=false 的全新只读复审者实测核心/全量测试与冻结摘要，审 CP3 收口至 Task 10 全部增量，并记录所有 P0/P1/P2。
    - **执行落盘结果**：真实 Chromium 153.0.8010.12 下，9 个正例收敛、10 步独立重放、9 个可执行负例、17 个可执行诱饵控制与 2 个独立机制控制；U10 / C-L2a 规格槽仍 unavailable，跨视口通过数为 0。新增 4 条归档校验测试后，聚焦 380/380、全量 673/673（fail / skip / cancelled 均 0）；typecheck / build / diff-check 均退出 0。新目录共 59 文件，全部原始内容逐文件回读一致；221 项依赖 LF 摘要及 48 项冻结摘要逐项匹配。空输出的 git-diff-check.log 保留零字节，不以空行冒充原始输出。此追加记录不改已封存的执行文档快照；CP4 正在独立实测，尚无通过结论。

26. **CP4 全新只读独立终审（2026-11-30，FAIL，待用户裁决）**：复审者 Euler，agent `01a22c19-4bc5-7e03-8f72-dbf0473d4227`，`fork_context=false`；只审 CP3 收口至 Task 10 增量、规格 §11 与最终证据，不修改文件或归档。独立实测聚焦 380/380、全量 673/673、Phase 1 原测试 209/209（含边界 5/5），fail/skip/cancelled 均 0；typecheck、diff-check 退出 0。复审未重跑 build，核验的是封存构建日志。Node v22.23.2 / Chromium 153.0.8010.12。测试通过不覆盖下列新反例，不能据此宣告最终验收通过。
    - **P1-1（阻断，loop.js:286-290,350-372）**：候选归因 `attributionValid=false` 未在接受前拦截，pass 又先于归因合法性判断；内存反例返回禁用 invalid-input 类仍 repaired-pass / converged。必须补候选/pass 非法归因失败关闭测试。
    - **P1-2（阻断，loop.js:117-128）**：逐环境绑定只比较数量、不校验 ID 一一对应，且首环境摘要快捷通过可覆盖其他环境；P7 三组重复 web-320 观测冒充 web-320/400/800，实测 binding=match 并收敛。
    - **P1-3（阻断，loop.js:50-51,266-268；guards.js:193）**：创建 guard baseline 未传初始已选 representativeCandidateId，锁为 null；反例从 candidate-a 换为 candidate-b 被接受；显式设置锁后正确 representative-changed。
    - **P1-4（阻断，archive-runner.mjs:149-155；archive-support.mjs:74-79）**：依赖枚举与覆盖校验基于同一固定集合，未核验实际导入闭包；独立扫描发现 8 条直接导入边涉及 7 个 scripts/research 源文件未列摘要（包括 dataset-experiment-runner.mjs、run-llm-uiir-harness-hosted.mjs）。221 项已列摘要匹配不等于完整依赖覆盖；本目录保留为 CP4 未通过的执行证据，不是最终验收合格归档。
    - **P2-1（非阻断，loop.js:343-347）**：中途多环境编辑先 evaluate 后检查，实际调用候选 Oracle 1 次，拒绝记录却写 oracleCalls=0；最终确实拒绝且不改变状态，但不满足前置门与计数契约。
    - **P2-2（非阻断，epistemic-map.js:140-149）**：π 仅在包装字段子树校验 map status，裸 anchor.insets.inline 的 maybe 未抛错；默认归因器另有校验，未据此证明正常闭环假通过。
    - **P2-3（非阻断，§10.2；matrix-decoys.mjs:140-148）**：U10-mechanism 文档称基于 pass P2 注入，实际基于历史 N9b 与合成 consistent 完整性报告；非历史机制标签与槽位分列正确，但具体来源描述待修正。
    - **已确认的证据**：48/48 冻结 LF 摘要一致、原 fixture 与受保护文件无差异；59 个归档文件中 57 项载荷摘要及 manifest 校验锚均匹配；9 正例/10 重放、9 可执行负例/Proposer 0、17 可执行诱饵与 2 独立机制控制和原始输出一致；U10 与 C-L2a 仍 unavailable，跨视口成功数 0。G3 为静态门、I2/I3 替代机制及单机 Chromium 范围均未扩大。
    - **处置**：无 P0，4 项 P1 阻断与 3 项非阻断 P2 全部保留。此轮只追加终审记录，不修实现、不重写已封存目录、不提交；后续修复须先 RED 再 GREEN，复审通过与新归档策略等待用户授权。Hosted=0，Native 不进闭环；未触碰截图或 11-23 排除目录。

27. **CP4 七项发现修复（2026-11-30，用户授权，尚未重新终审）**：本轮仅修 4 项 P1 与 3 项 P2，不生成新归档、不启动 CP4 复审、不提交。旧 `attempt-20261130-phase2a-final/` 保持只读，不能将本轮修复后的结果回写或冒称该旧归档已通过。
    - **先测后码**：7 项问题拆成 9 条初始断言，修复前全部精准失败，原始输出为 `red/cp4-fix-red.log`。最初测试构造中的语法错误及未进入目标分支已先修正，不计为漏洞 RED；归档闭包的目录式动态导入及清单漏列另各补 1 条真实 RED，合计 11 条新增断言。所有实现修改均在相应 RED 后进行。
    - **P1-1**：初始/当前 attributionValid 在 pass / converged 前校验；候选非法归因在接受前拒绝（harness-config / invalid-attribution）。覆盖 invalid-input、归因器自产 artifact-binding-mismatch 与未知类，不能接受或收敛。
    - **P1-2**：逐环境观测 ID 与冻结环境严格 1:1（缺失、多余、重复均 mismatch），按 ID 找对应环境认证 lowering；删除多环境首摘要快捷通过。保留单环境编辑 SUT 的摘要绑定；重复 web-320、首摘要代替其他环境及合法环境重排均有断言，真实 Chromium P7 / I3 原回归通过。
    - **P1-3**：s0 已选代表元传入 guard baseline 锁定，candidate-a 切为 candidate-b 命中 R2b representative-changed；s0 无代表元仍走 C_live 跨环境权威义务计数最大化，既有 C-R2 与多环境求和回归通过。
    - **P1-4**：复用已声明的 TypeScript 语法解析器，只读遍历静态 import、export-from、字面量动态相对 import 及 require 的直接/传递闭包，不执行依赖。冻结边界测试的目录 URL 动态导入采用静态 URL 基底解析加目录保守覆盖；其他不可解析的 computed import 失败关闭。requiredDependencyFiles 与 sourceDigests 必须同时完整覆盖闭包，漏任一项即失败。实际全量测试加归档入口闭包 126 个本地模块，自动包括此前 7 个 scripts/research 文件；遍历不代表运行 Hosted 或 Native。包依赖版本仍由 lockfile 绑定。
    - **P2-1**：候选多环境 artifact 编辑检查前置到 evaluate 及 Oracle 预算消费之前，实测仅初始 Oracle 1 次、候选 0 次，拒绝后保留当前合法状态。**P2-2**：π 投影前全量校验 M 所有条目状态，裸字段、候选级与未匹配路径的 maybe 均直接抛错。**P2-3**：§10.2 与测试已对齐 U10-mechanism 的真实来源为历史 N9b 加合成 consistent 报告；非 P2 历史失败、非本轮浏览器证据，槽位分列不变。
    - **验证**：新增 11 条专项及全部聚焦 391/391、全量 684/684，fail/skip/cancelled 均 0；npm run typecheck、npm run build、git diff --check 退出码 0。GREEN 含完整聚焦输出、其他门禁输出及只读边界核验，见 `red/cp4-fix-green.log`；无截断全量输出为 `red/cp4-fix-full.log`。48 个冻结 LF SHA-256 与 G0 基线一致，Phase 1 原 fixture 字节一致，旧归档 59 文件集合与原始字节摘要一致；全部新增/改动 Phase2A 文件和本轮日志做 LF/尾空白扫描。
    - **暂停边界**：Hosted=0、Native 不进闭环，不处理 visual 截图及 11-23 排除目录，无 commit；本轮不生成 final-02，也未重新独立复审。修复实测通过不等于 CP4 已通过，等待用户授权下一轮新归档与终审。
    - **格式与原始日志例外**：新增/改动源码、测试、规格及 GREEN / full 日志无 CR、无尾随空白。原始 RED 日志保留 TAP 断言诊断自带的 12 行空白行尾空格，作为原始输出格式例外单列，不裁剪或伪造“所有日志零尾空白”；日志按 LF 保留、逐字回读匹配。目录动态导入及清单漏列两份补充 RED 同存 cp4-fix-red.log，不覆盖最初 9 条原始失败。

28. **final-02 与 CP4 复审授权（2026-11-30）**：用户验收七项修复及 391/391、684/684，授权使用修复后的私有归档入口完整重跑，目标仅 `attempt-20261130-phase2a-final-02/`。目标不存在才允许执行，完整矩阵/10 步重放/门禁/闭包/格式在内存中验证后落盘并逐项回读；旧 final 与 attempt-01 的文件集合和原始字节摘要在执行前后核对，不回写。新增 module-closure.json 明列全量入口、直接/传递本地依赖及 research 脚本，readonly-verification.json 保存旧目录的原始字节前后摘要。
    - U10 / C-L2a 槽位与两条机制对照仍严格分列；U10-mechanism 来源为历史 N9b 加合成 consistent 报告，C-L2a-mechanism crossViewport=false。旧 final 因 CP4 FAIL 明确排除于最终验收，保留原貌。
    - 封存后的归档不改写；实际执行结果与全新 fork_context=false 只读复审结论仅在本节追加。当前尚未执行 final-02、尚未开始复审，不提前宣告通过；本轮不 commit，Hosted=0，Native 不进闭环。
    - **final-02 执行封存结果**：真实 Chromium 下完整矩阵与 10 步独立重放通过；9 个正例、9 个可执行负例、17 个可执行诱饵控制、2 个单列机制控制，U10 / C-L2a 两规格槽仍 unavailable，跨视口成功数 0。聚焦 391/391、全量 684/684（fail/skip/cancelled 均 0），typecheck / build / diff-check 均退出 0。导入闭包 126 模块，依赖摘要 228 项，含 7 个 research 脚本；60 个新归档文件全部回读一致，载荷 LF 摘要与 manifest 校验锚通过。manifest LF SHA-256 为 c961d1c173ae2e90b7f95ad65b039a0fb845d8ea75dbdb7d64268325bd2ad1ca。两份旧目录原始字节前后摘要一致，48 冻结文件 LF 摘要一致；此后 final-02 不再改写。CP4 复审尚无结论，不能据测试通过宣告最终验收。

29. **CP4 final-02 全新只读独立复审（2026-11-30，FAIL，暂停待用户裁决）**：复审者 Ramanujan，agent `01a22c4c-d514-7cb1-a39d-73f0fb8baf5c`，`fork_context=false`。独立审查前轮七项修复、全部新增闭环与归档证据；只读实测，不修改源码、归档或本节。最终发现 P0=0、P1=2（阻断）、P2=2（非阻断）。现有矩阵与封存完整性通过不等于对抗边界通过；final-02 保留可信执行证据身份，不宣告最终验收合格，不回写其 manifest 状态。
    - **P1-A（阻断，loop.js:163-169,296-306,359-387）**：合法闭集 blocker 仍可随 pass 被接受并宣告收敛。以封存 I2 的真实初始/修复结果和原操作做内存回放，仅替换候选归因为 `environment-integrity-violation` 或 `harness-config`（patchable=false）加 none，实测 attributionValid=true、binding=match、accepted=1、Oracle=2、Proposer=1、repaired-pass/converged；初始已绑定 pass 带单条 blocker 也 converged。旧非法类反例已关闭，但 converged 判断先于 blocking records，候选亦未阻断合法不可修记录，违反 §7 混合状态失败优先约束。
    - **P1-B（阻断，loop.js:117-136，尤其 127）**：绑定门只读 `observation.environmentId ?? evidence.environmentId`，未核验真实几何对象的 `observation.environment.id` 及两者一致性。将封存 I3 最终结果的三个 observation.environment.id 全改为 web-320，外层 evidence 仍为 web-320/400/800、摘要不变，实测 binding=match、converged。旧重复外层 ID/首摘要捷径已关闭，但实际观测身份矛盾仍能绕过；pass 不进入 runtime-violated 完整性探针，不能依赖探针兜底。
    - **P2-A（非阻断，archive-support.mjs:116-129）**：computed URL 不能静态求值时仅覆盖基底目录，不总是保守上界。虚拟模块 `DIR=new URL("../src/",import.meta.url); import(new URL("../outside/"+file,DIR))` 实测只列 src/a.js 与 tests/root.mjs，未拒绝且遗漏可能加载的 outside/secret.js。本次实际四处 computed URL 经独立检查及闭包遍历无漏列，故不据此否定 final-02 当前依赖覆盖；通用失败关闭能力仍有缺口。
    - **P2-B（非阻断，loop.js:207,326；proposer-contract.js:161-165）**：无效配置仍向调用方抛出未审计异常。maxOracleRuns=0 抛出 `loop budget must be a positive integer: maxOracleRuns`；I1 可修初始结果配 proposer=null 抛出 `invalid LayoutPatchProposer`。§7 只明确豁免缺失 oracle 的入口 TypeError，上述配置异常尚未转换为闭集停止输出；未导致当前矩阵假通过。
    - **前七项逐项复核**：旧 P1-1 非法类反例窄义关闭（新增合法 blocker 漏洞如上）；旧 P1-2 外层 ID/首摘要反例关闭（新增 observation 身份漏洞如上）；P1-3 初始代表元锁定关闭；P1-4 当前真实闭包覆盖关闭（通用解析器边界如上）；P2-1 多环境编辑前置与真实 Oracle 计数关闭；P2-2 全 M 状态校验关闭；P2-3 U10-mechanism 来源文档关闭。
    - **亲自实际执行**：聚焦 21 文件 391/391；全量 npm run test:ui-ir 684/684；Phase 1 原 layout 测试 7 文件 209/209；边界单独复跑 5/5（已含于 209，不重复加总）；npm run typecheck、npm run build、git diff --check 均退出 0。全部测试 fail/skip/cancelled=0；build 实际执行，Vite 5.4.21、74 modules transformed，非引用旧构建日志。复审原始 stdout/stderr 保留于复审会话内存，未写入或改动任何封存日志；执行归档的原始门禁日志仍完整保存在 final-02。
    - **独立证据核验**：60 文件集合完整，58/58 载荷 LF 摘要与 manifest.sha256 锚匹配（c961d1c173ae2e90b7f95ad65b039a0fb845d8ea75dbdb7d64268325bd2ad1ca）；228/228 依赖摘要匹配，文档绑定执行快照；53 入口、126 本地模块、456 导入边独立遍历一致，7 个 research 脚本全部覆盖（只解析，不运行 Hosted/Native 脚本）。48/48 冻结 LF 摘要一致，Phase 1 原 fixture/测试 37 文件与 HEAD 原始字节一致。8 个受保护核心文件相对 HEAD 仅既有换行表示差异，LF 一致且复审前后字节不变；35 个 Phase2A 源码/测试/夹具/规格计划文件无 CR/尾空白。复审前后源码文档 481 文件、旧 final 59 文件、attempt-01 64 文件、final-02 60 文件的集合和原始字节均零变化。
    - **§11 六条与诚实边界**：当前矩阵的正例/10 步重放、负例/Proposer=0、诱饵/指纹、静态 G3/定位器、冻结回归、执行边界与派生计数均经核验；新增 P1 证明现有控制集未覆盖全部失败关闭边界，故整体仍 FAIL。U10 历史槽与 C-L2a 跨视口槽保留 unavailable；U10-mechanism 为历史 N9b 加合成 consistent 报告，C-L2a-mechanism crossViewport=false，均不得填补规格槽，跨视口通过数仍为 0。
    - **处置**：父任务仅核对代码并追加本记录，不擅自修复、不改写 final-02 或两份旧目录、不提交。Hosted=0、Native 不进闭环，未处理截图或 11-23 排除目录。CP4 未通过；暂停报告全部发现，后续 RED/GREEN 修复与新归档策略等待用户授权。

30. **CP4 第二轮四项修复（2026-11-30，用户授权，未重新终审）**：仅修 Ramanujan 的 P1-A/P1-B/P2-A/P2-B，不生成 final-03、不启动复审、不提交。旧 final 59 文件、final-02 60 文件与 attempt-01 原有 64 文件保持原始字节及集合不变；仅在 attempt-01/red 追加本次获授权的 cp4-fix2-red.log、cp4-fix2-green.log、cp4-fix2-full.log，不改旧日志。
    - **RED/GREEN 纪律**：四类问题拆成五条初始测试，修复前五条全部精准失败；另补可变/被修改文件名集合的路径证明反例，先失败再修，原始输出顺序追加于 cp4-fix2-red.log。降级通过及合法部分改善对照、真实 Chromium I3 内层身份变异为额外回归检查，不伪称它们经历修复前 RED。共新增八条测试，既有断言不放宽。
    - **P1-A**：当前归因闭集合法后先检查 blocker 再判收敛。候选 pass/degraded-verified 含任意非 none blocker，或任何阶段带 environment-integrity-violation/harness-config blocker，均在接受前拒绝；证据有效的跨阶段改善后进入 evidence-unavailable/explicit-conflict 仍保留 partially-improved。测试覆盖初始 pass、候选 pass/runtime、降级 pass 与部分改善。
    - **P1-B**：单/多环境绑定同时核验 observation.environment.id、外层 evidence.environmentId 与 observation.environmentId（已提供者全部一致），缺失/冲突/重复均 mismatch。诚实 stub 补齐内层环境身份；原摘要故障测试仍保留。真实 Chromium 重新运行 I3 收敛后，把三组内层 ID 改为 web-320、保留外层标签及摘要，验证停止于 artifact-binding-mismatch，不依赖已封存归档作为新增测试输入。
    - **P2-A**：computed URL 仅接受能证明为安全 basename 的字面量集合或直接 readdirSync 单层文件枚举；拒绝未知字符串、拼接、分隔符、编码逃逸与可变/被修改的集合。Phase2A 边界测试公开入口改为有限字面量 basename 对照包映射，目录覆盖保持保守上界；没有修改冻结的 Phase1 边界测试。真实闭包维持 126 模块，7 个 research 脚本仍全部覆盖，只解析不执行。
    - **P2-B**：无效预算在 Oracle 前返回审计化 harness-config；无效 Proposer 由 loop 捕获并走 stop 审计，独立 proposer-contract 的抛错测试与实现不改。入口缺失 oracle 的 TypeError 豁免不变。§7 同步了阻断优先、观测身份与配置异常边界。
    - **执行与日志边界**：完整全量 stdout/stderr 先保存在内存后用补丁落盘，逐字回读核验；分块补丁初次命中重复上下文造成日志顺序不符，已检出并仅重建本次新 full 日志，改为强制文件末尾追加，不覆盖任何旧日志。原始 RED 的 TAP 诊断空白行可能带尾空白，原样保留并单列格式例外，不裁剪后冒称原始输出。最终门禁实测计数与只读检查结果随后追加；本项不撤销第 29 项 FAIL，也不提前宣告 CP4 通过。
    - **最终验证**：聚焦 399/399、全量 692/692（相对前轮各增加八条，fail/skip/cancelled 均 0），真实 Chromium I3 正例与身份变异、既有九正例十步独立重放及全部可执行负例/诱饵回归均通过。npm run typecheck、npm run build、git diff --check 退出 0。48 冻结 LF 摘要与 G0 一致，Phase1 原 fixture/测试 37 文件与 HEAD 原始字节一致；旧 final 59、final-02 60、attempt-01 原有 64 文件零变化。最终闭包 126 模块，包含全部七个 research 脚本。35 个 Phase2A 源码/测试/夹具/规格计划文件无 CR/尾空白；原始 RED 诊断带六行尾空白，明确为原始日志格式例外。full/green 日志逐字回读匹配；GREEN 保存完整聚焦与其他门禁输出及只读核验，full 保存无截断全量输出。未创建 final-03，未独立复审，无 commit；Hosted=0、Native 不进闭环，暂停等待下一轮授权。

31. **final-03 归档与全新 CP4 终审授权（2026-12-01）**：用户验收第二轮四项修复与 399/399、692/692，授权新目录 `attempt-20261130-phase2a-final-03/`，目录名沿用用户指定日期，不代表本次执行日期。仅调整私有归档入口的目标与只读目录清单，完整实跑、闭包/排除/格式门禁内存校验后才落盘并逐文件回读。attempt-01（含新增三份 fix2 日志）、旧 final、final-02 三目录均只读，原始字节前后核验写入 readonly-verification.json；两份旧 final 因 CP4 FAIL 明确列为非最终验收归档。
    - 真实 Chromium 矩阵/十步重放、聚焦/全量/typecheck/build/diff-check、48 冻结 LF 摘要及 126 模块闭包均须本轮重新运行；Hosted=0，Native 不进闭环，不接触截图或 11-23 排除目录，不 commit。U10/C-L2a unavailable 与单列机制不混计，跨视口通过数保持 0。
    - 封存后不改 final-03，实际执行与 fork_context=false 全新只读终审结论仅在本节后续追加；复审必须亲自重跑全部指定门禁及 Phase1 209/209、边界 5/5，核对四项修复与新增对抗边界。当前尚未执行归档或复审，不提前声明 PASS。
    - **实际执行封存（2026-12-01）**：成功执行真实 Chromium 矩阵与十步独立重放，9 正例、9 可执行负例、17 可执行诱饵控制、2 单列机制控制；U10/C-L2a 两规格槽仍 unavailable，跨视口通过数 0。聚焦 399/399、全量 692/692（fail/skip/cancelled=0），typecheck/build/diff-check 退出 0。48 冻结 LF 摘要前后匹配，真实闭包 126 模块含七个 research 脚本，228 项依赖摘要；三份旧目录 final 59、final-02 60、attempt-01 67 文件的集合与原始字节前后完全相同。60 文件全部逐字回读一致、58 载荷 LF 摘要匹配，manifest.sha256 锚为 0285bef5c06be8ea34f96b572e24bb5037b253b02c4cf4ebc88fe7a34d21c4d5。封存后只追加外部记录，不改归档。
    - **失败尝试如实单列**：首次内存执行在 full-test-ui-ir.log 退出非零后中止，stdout 未输出文件映射、目标目录未创建。旧入口失败断言未保留具体全量测试诊断，故无法归因，不以 workflow 已知波动等理由代替证据；本轮仅补充失败断言携带完整 command 输出，随后从头重跑全部矩阵与门禁通过。无部分失败目录被包装成合格归档，成功日志不证明首次运行没有失败。CP4 尚待全新独立终审，测试全绿不提前升级为终审通过。

32. **final-03 全新 CP4 独立终审（2026-12-01，FAIL，暂停待裁决）**：复审者 Turing，agent `01a22faf-7765-77e2-a28e-a41a79edb530`，`fork_context=false`，全新只读审查与内存对抗验证。P0=0、P1=1（阻断）、P2=2（非阻断）。封存完整性与现有控制集通过不等于失败关闭边界已满足；本条仅追加实际结论，不修实现、不改 final-03、不提交。
    - **P1-1（阻断，loop.js:117-119,143-157,311）**：observationsMatch 在顶层 runtime.status 非 pass/degraded-verified/violated 时直接返回 true，跳过仍有实质判定的环境组。以封存 I3 真实最终结果做内存变异：只改内层 ID 重复时正确 mismatch；再把顶层 runtime.status 改为 inconclusive、保留各组 pass、外层身份和摘要，实测 binding=match、Oracle=1、repaired-pass/converged。内层身份正确但删除全部 observation/evidence 摘要、顶层 inconclusive，同样收敛。I1 原操作的候选回放中，aggregate/runtime 均 inconclusive 且内层身份错误仍 accepted=1、Oracle=2、partially-improved/evidence-unavailable；aggregate=pass、runtime=inconclusive 时则 accepted=1 并 converged。属于返回证据边界内存攻击，不声称真实 Chromium 自然产生矛盾报告；违反有实质逐环境判定必须绑定及只有 bound 结果才能被接受的 §7 约束。
    - **P2-1（非阻断，archive-support.mjs:95-113,144-152,170-185）**：computed URL 证明未覆盖基底与循环绑定的可变性。三条虚拟反例均未拒绝且只列 src/a.js、tests/root.mjs：let DIR 初始化后赋值到 outside；const URL 对象修改 pathname；for(let file of ["a.js"]) 内把 file 改为 ../outside/secret.js。旧未知路径/拼接/编码/数组修改反例已关闭；当前真实四处 computed URL 经独立审查无上述修改，126 覆盖文件无漏列。本项为通用 fail-closed 边界缺口，不据此否定本归档当前依赖覆盖。
    - **P2-2（非阻断，loop.js:209-215,270,279-283；acceptance.js:186-188）**：epsilonLu6=0 仍抛 TypeError: epsilonLu6 must be a positive integer；now=null 仍抛 TypeError: now is not a function，未输出闭集 stop 审计。前轮 maxOracleRuns=0 与 proposer=null 反例已返回 no-improvement/harness-config（Oracle 分别 0/1）；独立 proposer-contract 仍按契约抛错，缺 oracle TypeError 豁免保持。其他配置异常尚未满足 §7 的不抛错承诺。
    - **前轮四项复核**：P1-A 已关闭，11 个合法不可修类的初始 pass/候选 pass/候选 degraded 共 33 个内存对照全部按类阻断或拒绝，候选 accepted=0；runtime 环境完整性/config blocker 拒绝。evidence-unavailable/explicit-conflict 合法跨阶段改善仍各 accepted=1、Oracle=2、partially-improved。P1-B 原缺失/重复/冲突内层身份反例在顶层实质状态下关闭，但新顶层绕过如上；P2-A/P2-B 原反例关闭但扩展边界仍有残留。
    - **亲自实跑**：聚焦 21 文件 399/399（16.72s）、全量 npm run test:ui-ir 692/692（96.33s）、Phase1 原 layout 七文件 209/209（9.30s）、边界单独 5/5（2.50s，已含于 209 不加总）；typecheck（1.58s）、build（1.79s）、diff-check（0.17s）均退出 0，所有测试 fail/skip/cancelled=0。Node v22.23.2；build 实际执行 Vite 5.4.21、74 modules transformed，非引用旧日志。原始 stdout/stderr 保留于复审会话内存，未写日志、上述 stderr 空。审查侧 REPL 曾因 createSourceFile 加载方式报错，后改用项目 Node 完成独立解析；未改依赖、不将该辅助失败当成功。
    - **独立封存与闭包核验**：60 文件、58/58 载荷 LF 摘要、manifest.sha256 锚 0285bef5c06be8ea34f96b572e24bb5037b253b02c4cf4ebc88fe7a34d21c4d5 全匹配；228/228 依赖摘要匹配。53 入口独立字面量递归解析并逐项检查四处 computed URL，126 本地覆盖文件一致（含六个声明文件的保守覆盖），七个 research 脚本只解析不执行；排除路径未进入清单。matrix/JSONL/逐案/结果摘要/control/门禁/派生计数/只读证明共 67 项交叉核验通过。文档摘要绑定执行快照，后续追加不误报失配；首次未归因全量失败仍如实保留，不以随后成功抹去。
    - **只读与冻结**：复审前后 attempt-01 67、旧 final 59、final-02 60、final-03 60 文件集合与原始字节均零变化；48 冻结 LF 摘要匹配，Phase1 原 fixture/测试 37 文件与 HEAD 字节一致。八个受保护文件相对 HEAD 仅既有 LF/CRLF 表示差异，本轮字节不变。415 个源码文档快照前后无变化；35 个 Phase2A 源码/测试/夹具/规格计划无 CR/尾空白。分支/HEAD 不变，Hosted=0、Native 不进闭环，未触碰排除目录与截图；实际 build 的三个产物为 Git 忽略文件。
    - **§11 与最终处置**：当前九正例十步重放、九可执行负例/Proposer=0、十七诱饵、身份投影/定位器、冻结回归、执行/派生计数均符合已运行控制集；新 P1 证明整体失败关闭门仍不满足，故 CP4 FAIL。U10/C-L2a unavailable 与两机制严格分列，U10-mechanism 为历史 N9b+合成 consistent，C-L2a-mechanism crossViewport=false，跨视口成功仍 0。父任务核对源码后仅追加本记录；final-03 作为完整可信执行证据封存，不能宣告终验通过，暂停待用户决定后续修复与新归档安排。

33. **CP4 第三轮结构性修复（2026-12-01，Turing 的 P1-1 / P2-1 / P2-2）**：用户授权只修复、验证与追加本记录；不创建 final-04、不启动复审、不 commit。只在指定工作副本的 feat/ui-ir-layout-phase2a（HEAD 09cdf43）执行，旧 attempt-01 的 67 个既有文件及 final / final-02 / final-03 完全只读，仅向授权 red 目录新增三份 fix3 日志。
    - **P1-1**：移除按顶层 runtime.status 提前跳过逐条目核验的路径。pass 阶段或顶层实质判定触发全覆盖门禁：每组必须提供实质 status，环境集严格 1:1，顶层与逐组最坏判定一致。顶层 inconclusive/unavailable 下，任何实质组或含 observation 对象（含畸形数组）的组仍检查内外身份、唯一性及对应认证摘要；离线无观测 inconclusive 占位保留。初始不绑定即停止；候选不绑定即拒绝，不接受/收敛。P7 最小对照、候选阶段反例及新鲜真实 Chromium I3/I1 输出的六种内存变异均覆测；内存矛盾报告不冒称 Chromium 自然行为。
    - **P2-1**：只读 TypeScript 语法/符号解析证明 URL 基底、集合、循环绑定为 const 且实际引用不变；map 参数无 const 语法，按已证明的有限字符串集与只读参数引用检查。拒绝重赋值、pathname/属性写入、Object.assign、别名/未知调用逃逸、可变循环/参数、同名集合遮蔽。filter 仅允许既有单参数 endsWith 扩展名纯谓词，拒绝回调通过第三参数修改集合，以及另一处调用产生的间接修改。四处真实 computed URL 保持可解析；私有边界测试不把用于导入证明的 SRC 传给一般遍历函数，改用独立 URL，不改冻结 Phase1 测试。实际 53 入口、126 本地覆盖模块与全部七个 research 脚本完整，解析不执行 Hosted/Native。
    - **P2-2**：在首次 Oracle 前统一校验预算、epsilonLu6、时钟、Proposer 与可选回调类型；epsilon=0、now=null、首 tick 返回 NaN/抛错均 Oracle=0，输出 no-improvement/non-patchable:harness-config。运行期时钟故障由统一边界审计，保留真实调用次数、当前已验证状态与接受历史；存在严格改善则 partially-improved，不丢弃已接受修复。只写 loop-configuration-failed 原因码，不访问可能抛错的异常 message。独立 acceptance/proposer-contract 保持原契约，缺 oracle TypeError 豁免不变；§7 同步。
    - **RED 证据**：先添加 18 个最小反例，原始输出 17 fail / 1 pass；集合逃逸原已被拦截，该项明确为回归校验。后续间接 filter 修改、缺失组状态、独立回调修改/故障后进展保留、词法遮蔽/畸形 observation 的四组扩展中，新增六个真实 RED，合计 23 个不同失败反例；真实 I3/I1 是修复后的机制回归而非伪造 RED。最终新增 30 个测试，含七个回归/正向边界。全部原始 RED 与后续追加段保存在 red/cp4-fix3-red.log；原始 TAP 16 行尾空白保留，明示为诊断格式例外，不修剪后声称原始输出。
    - **验证**：最终 phase2a + layout 为 429/429；无改动重跑的全量为 722/722，fail/skip/cancelled=0。typecheck/build/git diff --check 均退出 0。48 冻结 LF 摘要与 G0 零差异，Phase1 原 fixture/测试 37 文件与 HEAD 原始字节一致；35 个 Phase2A 源码/测试/规格计划文件 LF 且零尾空白。attempt-01 原 67、final 59、final-02 60、final-03 60 文件集合与原始字节不变；attempt-01 仅增加本轮 red/green/full 三份新日志。
    - **失败与日志如实保留**：最终扩展后的首轮全量 721/722，visual-web.test.mjs:154 的真实截图用例 expected pass、actual unavailable；完整诊断已保存，不把它无据归因成已知波动。未改源码/断言的截图专项 9/9，随后完整重跑 722/722；根因未确定。full 日志保留该失败及前后各次无截断全量输出（中间实现阶段 718/718、720/720），最后段为最终 722/722，不以随后通过抹去失败。初次实现曾引出合法同名参数引用误拦、missing-source 分类被覆盖的四项回归，按词法符号区分并保留失败优先级后解决，诊断在 green 日志单列。辅助 git 进程因 PATH 查找失败后改用实际绝对路径，未改工具链。GREEN 保存最终聚焦、专项、构建与基线/只读/格式/闭包检查，日志以补丁落盘并逐字回读。
    - **处置**：Hosted=0、Native 不进闭环，不触碰截图和 11-23 遗留目录，不修改任何既有封存文件；本轮只证明修复与回归门禁通过，不撤销第 32 项历史 CP4 FAIL，不宣告新的独立终验通过。暂停等待用户审阅，再另行授权 final-04 与全新 CP4 复审。
    - **落盘后核验**：三份新日志均 LF，逐字回读匹配；原始诊断尾空白例外为 RED 16 行、GREEN 8 行（保留中间已解决的回归诊断）、full 2 行（保留截图失败诊断）。源码/测试/文档 35 文件无任何此类例外。写入 GREEN 后再次核验 attempt-01 只增加这三份新日志，其原 67 文件及 final 59、final-02 60、final-03 60 文件原始字节仍零变化。

34. **final-04 执行与全新 CP4 终审授权（2026-12-01）**：用户验收第三轮结构性修复及 429/429、722/722，授权全新目录 attempt-20261201-phase2a-final-04。归档入口只更新目标、四份历史只读目录与 supersededAttempts；final/final-02/final-03 均明确为历史 CP4 FAIL，非最终验收归档。attempt-01 原 70、final 59、final-02 60、final-03 60 文件完全只读；Hosted=0，Native 不进闭环，不触碰排除截图/11-23 目录、不提交。
    - 从头真实 Chromium 矩阵与十步独立重放，聚焦/全量/typecheck/build/diff-check、48 冻结 LF 摘要、126 模块闭包（53 入口、七个 research 脚本只解析）、历史目录原始字节前后检查均须在内存通过后才写入新目录，并逐文件回读。后续封存结果与无上下文只读终审结论仅追加本节，不改执行快照或封存载荷。
    - **本次实际执行封存**：全部从头实跑一次成功，退出 0、stderr 空；Node v22.23.2、Chromium 153.0.8010.12。9 正例、十步独立重放、9 可执行负例、17 可执行诱饵、2 单列机制；U10/C-L2a 两槽仍 unavailable，跨视口通过数 0。聚焦 429/429、全量 722/722，fail/skip/cancelled=0；typecheck/build/diff-check 退出 0。48 冻结摘要前后零差异；四历史目录 70/59/60/60 文件原始字节前后零差异；37 个 Phase1 原文件与 HEAD 字节一致。53 入口、126 模块（含七脚本只解析）、228 依赖摘要及排除门禁在内存通过后，60 文件逐字落盘回读一致，58 载荷摘要通过，manifest.sha256 锚 d4c6f7194ba06dcf6dda4f8817b6f0138c5f5f080e6644aca3a560df4e8a6c16。封存后只追加外部复审记录，不修改 final-04。历史修复轮截图失败保留在旧日志和第 33 项，本次实跑未出现该失败，不用本次通过抹去历史诊断。全新 CP4 独立终审尚待执行，暂不宣告 PASS。

35. **final-04 全新 CP4 只读独立终审（2026-12-01，FAIL，暂停待用户裁决）**：复审者 Newton，agent 01a22fe4-a503-7942-b457-c92342542c67，fork_context=false。未继承父对话上下文，亲自运行测试与原生 Node 对抗回放，不修改源码、归档或日志。最终 P0=0、P1=1（阻断）、P2=2（非阻断）。现有控制集与封存完整性通过，但扩展证据边界仍存在漏洞，不能据测试全绿宣告最终验收 PASS。
    - **P1-1（阻断，loop.js:118-158，尤其 123、130-148）**：observationsMatch 只检查 runtime.byEnvironment，未覆盖 runtime.observation / runtime.evidence；无环境组且非全覆盖状态时可直接通过。基于封存 I1 的原操作及真实结果做内存回放：诚实对照 Oracle=2、accepted=1、repaired-pass/converged；已有组内错误身份在 inconclusive 下正确拒绝。新增反例一将 aggregate/runtime.status 设为 inconclusive、删除 byEnvironment，再把顶层 observation.environment.id、observation.artifactDigest、evidence.environmentId 分别改为 WRONG、sha256:WRONG、WRONG，仍 binding=match、bound=true、accepted=1、Oracle=2、partially-improved/non-patchable:evidence-unavailable。新增反例二保留合法 pass 环境组与 aggregate，只污染顶层 observation/evidence，仍 accepted=1、repaired-pass/converged。实际 Oracle 结果同时含顶层与逐环境证据，接受模块也支持无组顶层断言，不能以组内绑定代替所有实际消费观测的绑定。上述为返回证据边界内存攻击，不声称 Chromium 自然生成矛盾报告。
    - **P2-1（非阻断，archive-support.mjs:176-198）**：computed URL 的 moduleNames 按文本名称寻找祖先 for-of/map 绑定，没有证明 import 实际使用的是同一词法符号。虚拟模块 const DIR=new URL("../src/",import.meta.url); for(const file of ["a.js"]){function load(file){return import(new URL(file,DIR))} load("../outside/secret.js")} 被错误接受，只列 src/a.js 与 tests/root.mjs；实际内层参数可指向 outside/secret.js。外层 map/内层同名参数及 URL 构造器参数遮蔽变体也未拒绝。只解析虚拟输入、不执行逃逸导入；本次四处真实 computed URL 经独立检查不存在这些模式，当前真实 126 模块覆盖仍完整，本项不伪称已发现本归档实际漏列。
    - **P2-2（非阻断，loop.js:310-320）**：初始 evaluate 位于 baselineOrNull 之前。valid X 但省略 M、M=null、X={candidates:[]}/M={} 三条原生 Node 反例均实际调用 Oracle=1，之后才输出 no-improvement/non-patchable:harness-config、oracleRuns=1；分类与计数诚实，但违反 §7 基线无法构建应 Oracle=0 的前置门承诺。十二项入口配置对照已正确 Oracle=0，运行期时钟异常保留已接受进展，独立 acceptance/proposer 契约和缺 oracle TypeError 豁免保持，不把这些已关闭对照重复计为发现。
    - **前轮修复复核**：Turing 组内身份/摘要、顶层状态矛盾及入口配置原反例已关闭，合法离线无观测占位未误拦；const 变异、属性写入、集合/循环变量修改原反例已关闭。剩余问题分别扩展到顶层实际观测、嵌套词法符号证明及基线构建时序，而非宣称原反例仍全部可绕过。
    - **亲自实跑**：聚焦 21 文件 429/429（18.185s）、全量 npm run test:ui-ir 722/722（96.585s）、Phase1 原 layout 七文件 209/209（9.472s）、边界单独 5/5（2.828s，已含于 209 不重复加总）；typecheck（2.210s）、build（2.504s）、git diff --check 均退出 0。fail/skip/cancelled=0、stderr 空；构建实际执行 Vite 5.4.21、74 modules transformed。复审 stdout/stderr 保留于复审会话内存，不写入或改动封存日志；辅助 REPL 加载/探测错误未作为有效复现，最终反例由项目原生 Node 运行。
    - **独立归档与闭包核验**：60 文件、58/58 载荷 LF 摘要及 manifest.sha256 锚 d4c6f7194ba06dcf6dda4f8817b6f0138c5f5f080e6644aca3a560df4e8a6c16 全匹配；228/228 依赖摘要匹配，文档绑定执行快照而非后续追加文本。53 入口独立解析，120 个字面量递归可达文件加六个目录保守覆盖声明文件为 126；四处 computed URL 已单独审查，七个 research 脚本只解析不执行。JSONL、逐案、矩阵、重放、controls、门禁、冻结/只读证明共 59 项交叉核验通过，排除路径未进入清单。
    - **只读与格式**：复审前后五目录 attempt-01/final/final-02/final-03/final-04 的 70/59/60/60/60 文件（合计 309）集合与原始字节均不变；351 个源码文档快照不变。48 冻结 LF 摘要与 G0 一致，37 个 Phase1 原文件与 HEAD 原始字节一致；35 个 Phase2A 源码/测试/规格计划文件 LF 且零尾空白。分支、HEAD、git diff 和未跟踪清单不变，build 仅生成忽略产物。Hosted=0，Native 不进闭环，未处理截图或 11-23 排除目录。
    - **§11 与处置**：六条验收判据对应的现有实测控制集均获证据支持，但新增 P1 阻断整体终验，最终结论 FAIL。U10 历史槽及 C-L2a 跨视口槽仍 unavailable；U10-mechanism 为历史 N9b 加合成 consistent 报告，C-L2a-mechanism crossViewport=false，机制对照不填补规格槽、跨视口通过数 0。final-04 作为完整可信执行证据封存，不回写其载荷、不宣告最终合格；父任务只核对源码并追加本记录，不擅自修复、不创建下一归档、不 commit，暂停报告，后续修复等待用户授权。

36. **CP4 第四轮结构性修复（2026-12-01，Newton 的 P1-1 / P2-1 / P2-2）**：用户授权仅修复、验证与本节追加，不创建 final-05、不启动复审、不 commit。限定工作副本 feat/ui-ir-layout-phase2a，HEAD 09cdf43；attempt-01 原 70、final 59、final-02 60、final-03 60、final-04 60 文件只读，只向授权 red 目录新增 cp4-fix4-red.log、cp4-fix4-green.log、cp4-fix4-full.log。
    - **RED 纪律**：20 条首批最小反例修复前实跑为 19 fail / 1 pass；DIR 参数遮蔽原已拒绝，明确为回归对照而非真实 RED。十条顶层绑定反例、六条词法遮蔽反例、三条基线前置反例精准失败后，先以补丁封存原始 stdout/stderr，再修改实现。另加四条修复后的正向/边界测试（含真实 Chromium I1 原结果/提案回放），不伪称这些也经历修复前失败。测试运行辅助 REPL 首次因 process 不可用未启动测试，随后直接使用项目 Node 运行；该辅助错误不计入 RED。
    - **P1-1**：同一绑定核验器用于逐环境与顶层观测，验证对象形态、冻结环境成员、内外 ID、每一已提供摘要及对应组规范摘要一致性。顶层 inconclusive 且删除 byEnvironment 的 I1 候选、合法 pass 组旁被污染的顶层观测/证据、仅 assertions 无绑定观测均拒绝；初始污染不调用 Proposer。真实 Chromium I1 从头执行成功，再用原状态与提案验证三种顶层污染 accepted=0、binding=mismatch。内存变异是证据边界机制测试，不声称真实浏览器自然生成矛盾报告。离线无证据占位及真实 P7/I3 等诚实输出保持可用。
    - **P2-1**：computed URL 参数、URL 基底与集合不再从祖先文本同名变量推断，改用 TypeScript 最近词法符号的唯一声明，处理块、函数参数、解构、catch、for 绑定；仅实际绑定的 const/有限只读 map 参数可作为证明源，全局 URL 构造器不得被局部绑定遮蔽。原有不变性/逃逸检查保持。新增合法同名嵌套 loop/map、无关函数同名参数对照，证明不把所有同名出现一刀切拒绝；冻结 Phase1 测试不改。
    - **P2-2**：结构/投影/静态 baseline 前置到 evaluate 之前；缺 M、M=null、空 candidates 均实际 Oracle=0，输出 no-improvement/harness-config。首次绑定成功后才锁代表元，不重建基线，原代表元切换拒绝及无代表元 C_live 规则由既有回归覆盖。
    - **中间回归如实保留**：初次实现的循环/归档专项为 112/113，旧 missing-id 对照暴露外层身份要求被放宽；恢复至少一个外层 ID 必须存在后，同组专项及四条新增回归 117/117。没有放宽断言；GREEN 保留当时已显示的原始失败诊断摘录及汇总，明确不是丢失内存后的完整专项输出重建。完整聚焦随后 453/453，最终全量及其他门禁/边界核验结果在本项后续追加，不提前声明新 CP4 PASS。
    - **最终验证**：聚焦 453/453、全量 746/746，fail/skip/cancelled=0，完整 stdout/stderr 为 red/cp4-fix4-full.log；typecheck、build、git diff --check 均退出 0。实际闭包仍为 53 入口 / 126 模块 / 七个 research 脚本（只解析），35 个 Phase2A 源码/测试/夹具/规格计划文件 LF 且零尾空白。48 冻结 LF 摘要与 G0 一致，37 个 Phase1 原文件与 HEAD 字节一致；旧 attempt-01 原 70、final 59、final-02 60、final-03 60、final-04 60 文件不变，仅新增本轮三份授权日志，final-04 的 58 载荷摘要与 manifest 校验锚仍一致。
    - **等待工具异常单列**：首次等待全量的 REPL 调用超时并重置内存，无法核验该次完整输出，故不计为通过也不声称其测试失败；目标日志当时未创建。随后从头完整重跑 746/746，完整输出在同一调用内通过补丁落盘并逐字回读。本轮最终全量未出现截图失败，前轮截图诊断仍原样保存在历史日志，不能以本轮成功抹去。
    - **暂停边界**：本轮新增共 24 个测试，含 19 个真实 RED 与五个回归/正向边界；未启动 CP4 复审，不撤销第 35 项历史 FAIL，不创建 final-05、不 commit。Hosted=0，Native 不进闭环，不触碰截图/11-23 排除目录；完成修复与回归验证后暂停，等待用户审阅及下一轮归档/终审授权。
    - **日志落盘与格式例外**：RED/GREEN/full 均以 apply_patch 落盘并逐字回读一致，全部 LF；RED 原始诊断保留 26 行尾空白，GREEN 的中间失败摘录保留一行诊断空白，full 无尾空白。上述仅为原始诊断日志例外，不冒称所有日志零尾空白；35 个源码/测试/夹具/规格计划文件无例外。attempt-01 只增加本轮三份日志至 73 文件，其原 70 文件与四个 final 目录均保持原貌。

37. **final-05 执行封存（2026-12-01，用户授权，待全新 CP4）**：仅更新私有 archive-runner 的新目标 attempt-20261201-phase2a-final-05、五份只读目录与历史 FAIL 排除清单；四份旧 final 均为历史 CP4 FAIL，非最终验收归档。工作副本 feat/ui-ir-layout-phase2a，HEAD 09cdf43；Hosted=0，Native 不进闭环，不触碰截图/11-23 排除目录，不 commit。
    - **本次完整实跑**：从头真实 Chromium 153.0.8010.12，Node v22.23.2，归档入口一次执行退出 0；九正例、十步独立重放、九可执行负例、十七可执行诱饵、两单列机制，S1 两轮。聚焦 453/453、全量 746/746，fail/skip/cancelled=0；typecheck/build/diff-check 均退出 0。U10 与 C-L2a 两规格槽仍 unavailable，机制不填槽，跨视口通过数 0。
    - **核验与落盘**：53 入口、126 模块、七个 research 脚本只解析不执行，228 项依赖摘要与排除门禁通过；48 冻结 LF 摘要前后匹配，37 个 Phase1 原文件与 HEAD 原始字节一致。五份历史目录 73/59/60/60/60（合计 312）文件集合与原始字节前后不变，记录于 readonly-verification.json。全部内存门禁通过后以补丁落盘，60 文件逐字回读一致、58 载荷摘要及 manifest.sha256 锚 218ac9ee7090498f05753767b71f79eb7820247f3e34e5b3d98a97cbbc2ae77d 匹配，此后不再改动归档。
    - **落盘边界如实记录**：外部持久化工具初次拒绝将空 git-diff-check.log 视作带终止 LF 的文本；未篡改原始输出，随后以空文件补丁保留零字节日志，继续剩余文件并完成所有逐字回读。辅助 REPL 的块内变量绑定不可见问题在重新解析已有内存输出后解决，未重跑或伪造结果，未改封存载荷。当前仅执行封存成功，不提前宣告 CP4 PASS；全新无上下文只读复审的实际结论在本节后续追加。

38. **final-05 全新 CP4 只读独立终审（2026-12-01，FAIL，暂停待用户裁决）**：复审者 Euclid，agent 01a2300b-588c-7733-b758-7f1beb49cc31，fork_context=false。最终 P0=0、P1=1（阻断）、P2=2。现有测试、独立真实 Chromium 矩阵及封存完整性通过，但新增非法证据接受反例违反 §7，不能宣告最终验收 PASS；本条仅追加报告，不继续修复、不改封存载荷、不 commit。
    - **P1-1（阻断，loop.js:149-158，关键 151-152）**：非全覆盖时，非实质组状态且 observation 为 null/非对象会直接跳过，未检查已提供的畸形 observation、evidence 或实质 assertions。基于 final-05 I1 原状态、初始结果和提案回放，将候选 aggregate/runtime.status 设为 inconclusive、删除顶层 observation/evidence，把 byEnvironment 分别替换为（a）observation="FORGED"、错误 ID/摘要 evidence 加 pass assertion，（b）evidence=null，（c）错误 ID/摘要 evidence；三者均实测 Oracle=2、binding=match、bound=true、accepted=1、partially-improved/non-patchable:evidence-unavailable，最终指纹不等于初始。应拒绝而未拒绝；不声称直接 converged，也不声称 Chromium 自然生成该矛盾报告。
    - **P2-1（非阻断，archive-support.mjs:201-205，相关 137-138）**：readdirSync 仍按调用文本名信任，未证明实际绑定来自 node:fs。虚拟模块本地同名函数返回 ../outside/secret.js，或同名参数遮蔽时，覆盖证明错误接受并只列 src/a.js/tests/root.mjs；隔离内存中仅收集 URL 的对照实际得到 file:///outside/secret.js，未执行逃逸导入。本次真实四处 computed import 不含该模式，不能据此宣称 final-05 实际漏列。
    - **P2-2（非阻断，archive-support.mjs:110,157-160）**：globalURL 仅检查没有局部符号，未证明全局 URL 未被写入。虚拟模块先以 URL=class extends URL 改写构造器、使 super 固定使用 ../outside/secret.js，再构造 DIR 和 import URL，覆盖证明仍列 src/a.js/tests/root.mjs，而隔离内存 URL 收集得到 outside/secret.js。未执行目标模块；本次真实闭包未发现此类全局写入，不把证明器缺陷等同当前实际漏项。
    - **前轮结构性复核**：Newton 顶层错误 ID/摘要/null/几何矛盾、无组 inconclusive 与 assertions-only 原反例均拒绝，诚实对照收敛；最近词法参数/map/解构/catch/block/URL/base 遮蔽和已有变异反例拒绝。缺 M、M=null、M 数组、空 candidates、非法 map status 均实际 Oracle=0、no-improvement/harness-config，原初始门时序已关闭；代表元锁定、C_live 最大权威义务、跨环境求和及切换拒绝回归通过。新增问题是逐组提前返回及证明原语可信度，非原反例全部未修。
    - **亲自实跑**：辅助进程异常后重新完整执行聚焦 21 文件 453/453、全量 746/746、Phase1 原 layout 七文件 209/209、边界单独 5/5（含于 209 不加总），typecheck/build/diff-check 均退出 0；fail/skip/cancelled=0、stderr 空。完整全量 stdout 187571 bytes 在复审内存保留，未写任何日志。实际 build 为 Vite 5.4.21、74 modules transformed。另直接调用矩阵/重放模块而非封存入口，在 Chromium 153.0.8010.12 下独立复跑九正例、十步重放、九负例/Proposer=0、十七诱饵、两机制、S1 两轮三次 Oracle，跨视口通过仍 0。
    - **独立封存与计数核验**：60 文件、58/58 载荷 LF SHA256、manifest.sha256 锚 218ac9ee7090498f05753767b71f79eb7820247f3e34e5b3d98a97cbbc2ae77d 均匹配；228/228 依赖摘要匹配，文档绑定执行快照。独立 AST 遍历及四处 computed import 检查确认 53 入口/126 文件，含六个保守覆盖声明文件及七个只解析 research 脚本。39 条矩阵 JSONL、逐案结果、十步重放、20 份 control 行与派生汇总一致，排除/历史清单一致。48 冻结 LF 摘要与 G0 相同，37 原文件与 HEAD 字节一致，35 个 Phase2A 源码/测试/夹具/规格计划无 CR/尾空白。
    - **§11 六条与边界**：现有正例/重放、负例/零提案、诱饵/指纹/L0零候选调用、身份投影/定位器、冻结回归与离线/计数隔离六类控制均有证据支持，但新 P1 阻断整体接受安全性。U10 与 C-L2a 仍 unavailable；U10-mechanism 为历史 N9b+合成 consistent，不是历史 P2 或新增浏览器证明；C-L2a-mechanism crossViewport=false，两机制不填槽，跨视口通过数 0。
    - **只读证明与过程偏差**：复审辅助进程 EPIPE 导致首批内存输出/快照丢失，复审者重新建立快照并完整重跑，故其逐字不变证明限于重新快照后的完整重跑/后续审查区间，不冒称首批内存仍可核验。该区间六目录 73/59/60/60/60/60（372 文件）集合/字节不变，479 源码测试文档快照不变，分支/HEAD 不变；父任务另有审查前快照并在报告落盘前后核对。复审者未找到根 AGENTS.md，采用用户提供规则。首次根目录名称枚举后才过滤截图名称，虽未读取/修改截图内容或排除目录内容，但违反不得枚举截图名称的严格边界；本偏差如实记录，不声称整段操作完全满足该项限制。中间审查脚本参数/语法错误不算项目测试失败或有效反例。
    - **处置**：final-05 保留可信完整执行证据身份，CP4 最终结论 FAIL，不回写 manifest/summary 为已终验。Hosted=0、Native 不进闭环；父任务只核对源码并追加本记录，停止后续实施、不生成下一归档、不提交，等待用户对一项 P1 与两项 P2 的后续裁决。

39. **CP4 fix5 实施与结构性冲突（2026-12-01，未通过，暂停待裁决）**：先新增 28 条反例实跑，26 条真实 RED、两条修复前已通过的回归对照（globalThis.URL / Object.defineProperty），完整原始输出先封存于 red/cp4-fix5-red.log 后才修改实现；另补两条修复后的诚实占位与 fs 命名导入正向控制，不伪称为 RED。
    - **绑定门**：覆盖 Euclid 三条 I1 回放及畸形 runtime/group/assertions、空占位旁顶层实质断言、直接组 ID/摘要冲突；新增反例均 accepted=0、binding=mismatch、最终指纹等于初始。真实 U6/N10b 的 unavailable status/reason 与离线无证据占位保持可用。首轮实现将真实顶层断言误当作逐条带环境 ID，专项回归失败后改为使用已绑定顶层观测的身份核验缺省 ID，原始过程诊断保留于本轮门禁日志，未改冻结测试。
    - **导入证明**：两处文本 readdirSync 匹配改为最近词法符号的 fs 命名导入证明，兼容冻结测试中 const 解构 await import(node:fs) 的等价命名绑定和别名。computed URL 模块内全局 URL 仅允许构造位置，禁止指定全局反射/动态代码及原型/对象篡改原语。此为单模块非执行 AST 证明，不认证被导入模块的执行副作用或外部 realm，不声称是通用 JavaScript 安全分析。
    - **未解决的指令冲突**：严格禁止 computed URL 模块出现 Object.assign，必然拒绝冻结 packages/ui-ir/tests/layout-runtime-web.test.mjs:32（Object.assign({}, ...await Promise.all(...import(new URL(name, base))))) 及 :47（Object.assign(entry, ...)）。不能同时满足零改冻结文件、Object.assign 全禁与真实 126 模块闭包完整通过。保留严格 fail-closed，不加入文件名豁免、不删闭包入口、不改冻结测试、不放宽现有断言，等待用户批准具体安全语法收窄方案。
    - **本次实测，不冒报全绿**：新增 30 条测试中 28 条原反例/回归与两条正向控制通过；聚焦 482/483、全量 775/776，skip/cancelled=0，唯一失败均为上述冻结模块的 computed module import has mutable primitive。全量完整 stdout/stderr 已保存 red/cp4-fix5-full.log；typecheck/build/git diff --check 均退出 0。RED、首轮实现失败、修正后专项与最终聚焦/门禁均保留于 red/cp4-fix5-green.log，该文件名为用户指定，不表示验收通过。
    - **边界**：48 冻结 LF 摘要、37 原 Phase1 文件字节、35 Phase2A 源码/测试/夹具/文档 LF 与尾空白，以及六目录原 372 文件字节逐项核验；仅新增本轮三份授权日志，不覆盖历史文件。未枚举仓库根目录、不访问截图或排除目录；Hosted=0，Native 不进闭环，不建 final-06、不启动复审、不 commit。本项未关闭验收，等待 Object.assign 与冻结闭包矛盾裁决后再继续。

40. **Object.assign 收窄裁决实施（2026-12-01，新的冻结 Proxy 冲突，仍未验收）**：用户批准保持冻结文件零修改且不作文件名豁免，仅允许可证明的新建普通对象合并。只读核对冻结 layout-runtime-web.test.mjs:32/:46-48：entry 为 capabilityInput 内唯一 const 普通对象字面量，合并前没有别名或逃逸；返回 {...entry, entries:[entry]} 在合并后仅包装结果。四处真实 computed URL 导入未使用 getPrototypeOf / __proto__ / .constructor。
    - **先测后码**：补 29 条测试，修复前实跑 7 条真实 RED（4 个安全合并被误拒、3 个原型读取/拼接键漏拒）和 22 条既有拒绝回归，原始输出追加到 cp4-fix5-red.log，保留此前 26 条 RED 与两条原已通过记录。原 Object.assign({}, {}) 拒绝断言按用户裁决改为 Object.assign(Object, {})，不是将新政策仍允许的普通合并冒报为危险。
    - **实施边界**：Object.assign 必须来自未绑定的全局 Object、处于直接调用位置；目标只允许无访问器/危险键的新对象字面量，或函数内唯一 const 字面量绑定。命名目标仅允许经过符号扫描的合并及合并后返回包装引用；全局、参数、属性、调用结果、this、URL 基底、数组集合、别名/逃逸均拒绝。Object 重赋值/逃逸、assign 替换或逃逸继续拒绝。禁止原型成员、getPrototypeOf 和常量拼接的危险键，允许普通数字下标。仍仅为非执行的单模块 AST 证明，不认证外部模块副作用或外部 realm。
    - **真实阻断与过程诊断**：补充 29 条测试在实现后通过；归档专项 72/73，真实闭包覆盖测试仍失败。首次收窄的过宽动态下标禁令误拒冻结普通数字索引，已恢复数字下标；下一轮诊断定位冻结 layout-runtime-web.test.mjs:205 的 new Proxy(browser, {get(target,key) ...})。该 Proxy 用于 N9b/N9c 宽度漂移注入，含 target[key] 与 browser.newContext/newPage/setContent 包装；它与前次获批的 computed URL 单模块 Proxy 全禁冲突。本次授权仅收窄 Object.assign，不自动放开 Proxy 或其动态属性访问，不修改冻结代码/入口、不添加文件名豁免。
    - **暂停而非全绿**：本次未重新运行全量测试，cp4-fix5-full.log 仍保留此前完整 775/776 阻塞输出；不得称为本次全量通过。补充 RED、归档专项与精确 Proxy 报错追加到既有日志，不覆盖历史内容。等待用户裁决 Proxy 与其动态属性访问的安全证明范围，再继续完整验证。未生成 final-06、未启动 CP4、未 commit，Hosted=0、Native 不进闭环。

41. **有限动态访问与隔离 Proxy 收口（2026-12-01，用户授权的通用静态规则，本轮验证通过，非 CP4 终审）**：不改冻结文件、不按文件名豁免。前两次 Object.assign / Proxy 阻塞及 775/776 全量输出保留；本项记录后续明确授权的收窄，不回写历史结论。
    - **不早退预检**：四处真实 computed URL 导入分布在三个文件。完整记录局部 Proxy 的 get 陷阱、target[key] 读取、context.newPage/page.setContent 固定字段包装及页面回调 style.flex 注入；同时识别测量包副本有限键 delete、clipAxes 有限键读取、publicFiles 不可变数组 indexOf 下标读取。未将这些副作用误称为整个处理器纯只读；只读约束针对 Proxy 靶点与导入证明源，获准的局部派生浏览器对象注入单列。
    - **真实 RED**：本次先补 55 条隔离测试，修复前 6 条安全正向对照失败、49 条危险路径原已拒绝，均追加原始 stdout/stderr 到 cp4-fix5-red.log。实现后对紧邻复制对象别名、structuredClone 替换、包装结果装箱、靶点别名和内建替换补 5 条真实 RED，再对内建传参/别名/复制原语逃逸补 3 条真实 RED，均先留日志再修。连同此前 Object.assign 补充 29 条中的 7 条 RED，本轮系列扩展不伪称全部测试都曾失败；历史最初 26 条真实 RED 仍完整保留。
    - **有限动态访问**：键须源于 const for-of 的安全有限字面量数组，集合所有符号引用限制为只读枚举/查询，拒绝替换、别名与变异；prototype/__proto__/constructor/getPrototypeOf/filter 元键拒绝。计算索引仅允许经相同不变性检查的有限数组 indexOf 读取，不准作为写入/删除左值。动态 delete 仅准本地唯一 const structuredClone 副本且无别名或未知消费，拒绝原对象、全局、URL 与证明集合。普通数字索引保持兼容。
    - **Proxy 隔离**：构造器须为未遮蔽未替换的全局 Proxy，结果须为函数内 const，处理器只能是直接字面量且仅 get 方法。靶点须为未逃逸的本地普通对象，或唯一来自 Playwright chromium.launch 的模块内浏览器资源绑定；不认证 Playwright 执行副作用。捕获、target 写入/删除/别名、未知外部写入、非 get 陷阱、结果流入 URL/fs/枚举证明及装箱别名均拒绝。处理器只准其自身词法绑定及从靶点方法派生的局部资源固定字段写入，页面 evaluate 形参仅在该派生调用链中识别；URL、证明基底/集合、全局、内建与原型链仍禁触。结果只准返回或直接作为外部观测调用的选项对象值，不准形成中间盒子。单模块非执行 AST 证明不认证外部模块运行期副作用或整个运行环境，不宣称通用 JavaScript 安全验证。
    - **验证与日志**：归档专项在基础隔离实现后 128/128，收紧后 133/133；紧邻装箱简写符号曾漏拒，原始专项失败保留，改为追踪 shorthand 的值符号后关闭。最终聚焦 575/575、无截断全量 868/868，fail/skip/cancelled=0。中间 572/572 与 865/865 仅为加最后三条内建逃逸测试前的实测，不冒充最终计数。cp4-fix5-full.log 追加两次完整成功输出，保留原 775/776 失败记录；cp4-fix5-green.log 追加专项/聚焦/构建/闭包/只读核验，逐字回读一致，不覆盖旧日志内容。
    - **封存前暂停边界**：typecheck/build/git diff --check 退出 0，53 入口/126 模块且七个 research 脚本仅解析不执行；48 冻结 LF 摘要、37 原 Phase1 文件字节、35 Phase2A 文件 LF/零尾空白和六目录原 372 文件逐项核对。历史诊断日志保留原始尾空白，不冒称原始诊断零尾空白。本轮未枚举根目录、不触碰截图/Hosted 遗留目录，Hosted=0，Native 不进闭环；不创建 final-06、不启动 CP4、不 commit，完成后暂停待用户审阅与下一轮授权。

42. **final-06 全新归档封存（2026-12-01，用户授权，执行验证通过、待新 CP4）**：仅新建 outputs/research-ui-ir-layout-phase2a/attempt-20261201-phase2a-final-06/，私有入口更新目标/六份只读清单与五份历史 CP4 FAIL 排除记录；不修改历史载荷，不 commit。分支 feat/ui-ir-layout-phase2a，HEAD 09cdf434c4c51e47da01b3fbb58db8413a663b5d，Node v22.23.2，真实 Chromium 153.0.8010.12。
    - **从头实跑**：归档入口退出 0；九正例 repaired-pass/converged、十步独立重放、九可执行负例、十七可执行诱饵、两机制单列，S1 恰两轮。聚焦 575/575、完整全量 868/868，fail/skip/cancelled=0，typecheck/build/diff-check 均退出 0。U10 和 C-L2a 规格槽继续 unavailable，机制不填槽，跨视口通过数 0。
    - **内存门禁后落盘**：53 入口/126 模块/七个 research 脚本只解析不执行，完整导入闭包与依赖摘要门禁通过；48 冻结 LF SHA256 前后匹配。readonly-verification.json 记录六份历史目录 76/59/60/60/60/60（合计 375）原始字节前后相同，以及 37 个 Phase1 原文件与 HEAD 的原始字节 SHA256 前后比对。35 个 Phase2A 源码/测试/夹具/文档格式通过。
    - **封存锚**：60 文件、58 载荷，全部用 apply_patch 写入并逐文件逐字回读一致；manifest.sha256 锚为 4a9d7f111e9872c403baaf252cbb346973d79723a8d3cefe810f5dd651e79779。git-diff-check.log 如实保存零字节输出。封存后不再修改 final-06，规格后续仅追加复审结论，归档中的文档摘要对应执行快照而非后来追加记录。
    - **证据边界与终审约束**：Hosted=0，Native 不进闭环；不枚举根目录、不读取/列出截图、不访问 Hosted 遗留目录。五份旧 final* 均为历史 CP4 FAIL，不作为最终验收归档。此处仅确认执行与封存成功，不提前宣告 CP4 PASS；新复审者必须 fork_context=false、只读、亲自实跑，并明确禁止根目录枚举与排除路径访问。

43. **final-06 全新 CP4 只读独立终审（2026-12-01，FAIL，暂停待用户裁决）**：复审者 Mill，agent 01a2304f-37d9-7573-93a1-e97bb933f15c，fork_context=false。最终 P0=0、P1=1（阻断）、P2=4。封存完整性、现有测试及真实 Chromium 矩阵通过，但扩展非法证据仍可能被接受为改善，不能宣告最终验收 PASS。本条仅追加终审报告，不修复新发现、不改封存载荷、不创建下一归档、不 commit。
    - **P1-1（阻断，loop.js:44,119-168,335-338）**：isRecord 允许 Date 等非普通记录，every/some 跳过稀疏数组空洞。基于封存 I1 的初始状态、提案与结果，将候选 aggregate/runtime 设为 inconclusive，分别构造 byEnvironment=[{status:"inconclusive",assertions:new Array(1)}]、byEnvironment=new Array(1)、byEnvironment=[new Date(0)]，以及顶层稀疏 assertions，均可能绕过空占位白名单。三组主要反例实测 Oracle=2、accepted=1、binding=match、bound=true，结果 partially-improved/non-patchable:evidence-unavailable，最终指纹改变；诚实对照 repaired-pass/converged。应先验证普通记录和数组逐索引稠密性，且不能因测量异常降级重新赋予非法证据接受资格。本项未证明直接假收敛，也不声称 Chromium 自然生成这些畸形对象。
    - **P2-1（非阻断，archive-support.mjs:165-179,234-247,264-271,298-301,437-459）**：简写属性的符号追踪不一致。虚拟模块 const DIR=new URL('../src/',import.meta.url); const box={DIR}; box.DIR.pathname='/outside/'; for(const file of ['a.js']) import(new URL(file,DIR)); 被接受；files 经 {files} 装箱后修改 files[0] 的变体也被接受，仍仅列 src/a.js 和 tests/root.mjs。有限键集合、复制对象、合并靶点与 Proxy 靶点存在同类别名缺口。部分结果扫描已有 getShorthandAssignmentValueSymbol，但其他不变性扫描未统一使用值符号。虚拟输入只解析不执行；未发现本次四处真实 computed URL 使用该攻击，不宣称当前归档已实际漏项。
    - **P2-2（非阻断，archive-support.mjs:384-423,462-474）**：单模块防篡改仍允许 global.URL=class extends global.URL {...} 与 import.meta.url='file:///outside/tests/root.mjs'。两类虚拟输入可改变 URL 构造或基底，证明器仍接受正常两文件闭包。这是同模块写入，不属于已声明不认证的外部模块运行期副作用；后续须拒绝全局别名及 import.meta 证明源的写入/逃逸。虚拟模块未执行。
    - **P2-3（非阻断，archive-support.mjs:171-175）**：Object.assign 靶点的返回包装例外未证明容器确属终端返回表达式。function f(){const out={};Object.assign(out,{x:1});const box=[out];box[0].x=2;consume(box);return out;} 与合法 computed import 组合仍被接受；数组/展开父节点和合并后的文本位置不足以证明未形成中间盒子或逃逸。应限制实际返回容器或完整追踪容器引用，不把位置判断当作隔离证明。
    - **P2-4（非阻断，archive-support.mjs:310-319,344-347）**：Proxy 处理器把任意靶点方法返回值当作新派生资源。const obj={value:1}; const wrapped=new Proxy(obj,{get(target,key){const derived=target.valueOf();derived.value=2;return target[key];}}); 被接受，但 valueOf 返回原靶点，实际写入违反靶点只读边界。后续须区分别名/身份返回与可证明新建资源，不能把任意靶点调用等同合法浏览器资源链。
    - **已关闭对照与证明范围**：Euclid 原 FORGED observation、null evidence、错误 ID/摘要证据已拒绝，accepted=0、指纹不变；原 fs 来源遮蔽及直接 URL/原型攻击均拒绝，合法命名/别名/await 解构对照通过。新增 AST 反例全部仅解析，不执行导入或逃逸模块；不以新证明器缺口冒称真实闭包已缺失。运行期对抗回放在标准 Node 单 realm 复核，辅助加载问题不作为有效反例。
    - **亲自实跑与独立重放**：聚焦 575/575、全量 868/868、Phase1 原 layout 七文件 209/209（含边界 5/5，不重复加总），fail/skip/cancelled=0；typecheck/build/git diff --check 均退出 0。全量 stdout 216497 字节、stderr 0，原始 stdout SHA256 为 1a8dbaa673122d8e3029a64a3f0b2f09265cf311361aea7020d6a69bcdcf4974，保存在复审会话内存，不写归档日志。另以纯辅助函数从头真实 Chromium 运行矩阵：九正例、十步独立重放、九可执行负例、十七诱饵、两机制，S1 两轮；新结果与归档对照一致。
    - **独立归档核验**：60 文件、58 载荷 LF 摘要、manifest.sha256 锚 4a9d7f111e9872c403baaf252cbb346973d79723a8d3cefe810f5dd651e79779、228 项依赖摘要/执行快照、39 行矩阵 JSONL 与 20 份 control 文件均核验。真实闭包 53 入口/126 模块，含七个 research 脚本只解析不执行；排除清单、派生计数及 §11 六条现有验收控制均有实证支持，但新增 §7 P1 阻断整体 PASS。文档执行快照是追加前规格前缀，不要求封存后文档与当前追加文本相同。
    - **只读与暂停**：复审前后七目录 76/59/60/60/60/60/60（合计 435）文件集合及原始字节不变，另 82 个源码/测试/夹具/文档快照不变；48 冻结 LF 摘要与 G0 一致，37 个 Phase1 原文件与 HEAD 字节一致，35 个 Phase2A 格式路径通过。U10/C-L2a 仍 unavailable，两机制单列且跨视口通过数 0。Hosted=0、Native 不进闭环，无根目录枚举、截图或 Hosted 遗留目录访问。final-06 保留为完整可信执行证据，CP4 最终结论 FAIL；所有新修复等待用户授权。

44. **CP4 第六轮结构性修复（2026-12-01，Mill 的 P1-1 / P2-1 至 P2-4，用户授权）**：仅修改 Phase2A 循环、静态证明器、对应测试及本规格；不创建 final-07、不启动新 CP4、不 commit。七目录原 435 文件只读，仅向 attempt-01/red 新增 cp4-fix6-red.log、cp4-fix6-green.log、cp4-fix6-full.log，不覆盖任何历史输出。
    - **先测后码**：首批 47 项精准测试实跑为 33 fail / 14 pass，完整输出先落 RED 再修改实现。31 项 I1 候选覆盖稀疏 byEnvironment/顶层与组内 assertions，以及 Date/Map/Set/RegExp 在 runtime、组、observation、environment、evidence、断言元素的位置；16 项 AST 样本覆盖简写装箱、global/import.meta、合并中间容器及任意 Proxy 方法返回值写入。14 个修复前已通过的变体如实作为回归，不伪称真实 RED。
    - **P1-1**：统一 isPlainRecord 与逐自身下标的 isDenseArray；证据形态先于归因与测量校验，真实 I1 原始运行结果与提案回放的畸形候选全部 binding=mismatch、accepted=0、最终指纹等于初始。wellFormedState 与 attributionValid 同步拒绝稀疏候选/归因及非普通记录，入口错误实测 Oracle=0；null 原型诚实离线占位保持 match。对抗输入为真实 Chromium I1 结果的内存变异，不声称浏览器自然生成这些对象。
    - **P2-1 / P2-2**：所有证明源与引用扫描使用统一值符号解析，ShorthandPropertyAssignment 通过 getShorthandAssignmentValueSymbol 追踪实际词法值；DIR/files/有限键集合/复制对象/合并靶点/Proxy 靶点的简写装箱逃逸均拒绝。computed URL 模块禁用 global 引用，import.meta 只允许只读 import.meta.url 直接用于全局 new URL 的基底参数；修改、整体别名和逃逸 fail-closed，不按文件名豁免。
    - **P2-3**：命名合并靶点只允许该次 Object.assign 与同一函数中之后的实际 return 表达式容器，不再将任意数组/展开节点当作终端包装；中间对象/数组盒子、闭包返回和再次合并均拒绝。冻结 capability builder 的直接 return 展开/数组包装保留。
    - **P2-4**：写入资格不再由任意 target 方法调用派生。仅承认来自导入 Playwright chromium.launch 的资源根，以 browser.newContext -> context.newPage（含与同一 context 绑定的 newPage）追踪新资源；page.locator/evaluate 仅承接对应 DOM 回调形参。普通对象上的伪工厂、valueOf/toString/未知方法返回值均不能取得写权限。保留冻结测试的真实资源包装，不认证 Playwright 或其他外部模块运行期副作用；本规则仍为单模块非执行 AST 证明，非通用 JavaScript 安全认证。
    - **中途回归与补充边界**：首次循环/归档专项 284/286，暴露真实测量副本清理的末尾选项消费误拦，以及旧正向样本仍依赖任意 create() 返回值；第二次 288/289，剩副本消费误拦，完整原始诊断均保留于 GREEN。旧非冻结正向样本改用真实来源的 newContext/newPage 白名单链，不放宽危险断言。补充两条已拒绝攻击、末尾直接选项消费的一条真实 RED 与三条入口/归因/null 原型回归；最终新增共 53 项测试。副本消费须在所有就地清理写入之后直接出现在观测调用选项中，不允许命名中间盒子；本规则与冻结真实调用一致。
    - **日志纪律**：补充 RED 首次追加匹配了重复诊断尾部，逐字回读立即发现位置不一致；未丢失或改写原输出，随后通过唯一诊断上下文补丁修正顺序，核验原始 RED 为精确前缀、补充完整输出精确追加。一次过长补丁参数未执行成功，不算落盘。最终三份日志均以补丁落盘并逐字回读，不抹去历史失败；原始诊断保留其尾空白，源码/测试/规格格式检查不对原始日志虚称零尾空白。
    - **本轮验证与边界**：循环/归档专项 289/289 后，完整聚焦 628/628、无截断全量 921/921，fail/skip/cancelled=0；typecheck/build/git diff --check 退出 0。全量合并 stdout/stderr 229111 字节，LF SHA256 为 814bcb67f2d3df3d9985afff9861a85795d8c0d5e4ae3bcf47583e6fc8d6304e。53 入口/126 模块闭包与 final-06 记录完全相同，七个 research 脚本只解析不执行；48 冻结 LF 摘要、37 原 Phase1 文件与 HEAD 字节及七份历史目录原 435 文件逐项一致。35 个 Phase2A 文件按 LF/零尾空白门禁复核。U10/C-L2a 两 unavailable 与机制分列不变；Hosted=0、Native 不进闭环、无根目录枚举或排除路径访问。修复与回归通过不撤销第 43 项历史 FAIL，不提前声明新 CP4 PASS，完成后暂停等待用户审阅。
    - **最终继承属性边界补充**：暂停前手工核对发现工厂白名单的对象查找仍可返回继承的 valueOf；先补两条真实浏览器资源根/派生 context 的 valueOf 反例，实跑 2 fail / 0 pass 并追加完整 RED，再以 Object.hasOwn 限定白名单自身键修复。最终新增共 55 项测试：首批 33 条真实 RED、末尾选项消费 1 条真实 RED、资源继承方法 2 条真实 RED，其余 19 条为已通过的回归/边界，不伪称全部 RED。最终聚焦 630/630、全量 923/923，fail/skip/cancelled=0；最新完整合并输出 229677 字节、SHA256 为 46772ffd3ae5c1314f518e4d5e5f48f09965de881698f2c9cb782450a391f1ec。full 日志保留此前完整 921/921 并追加最新运行，累计 458856 字节、SHA256 为 df2408a4ffaff8a1b9f6ae5be27de5bc2abda14b1c24d898503ba4e10f066f55，逐字回读一致；typecheck/build 最终重跑退出 0。前述 628/921 为加最后两条反例前的阶段计数，不冒充最终计数。

45. **final-07 全新归档封存（2026-12-01，用户授权，执行验证通过、待新 CP4）**：目标 outputs/research-ui-ir-layout-phase2a/attempt-20261201-phase2a-final-07/；仅更新私有归档入口的目标、七份只读目录及六份历史 CP4 FAIL 排除记录，未修改循环/证明器实现，不 commit。Node v22.23.2、真实 Chromium 153.0.8010.12，分支 feat/ui-ir-layout-phase2a，基线 09cdf43。
    - **实跑与诚实诊断**：第一次完整入口运行被全量门禁拦截，923 项中 922 pass / 1 fail，visual-web.test.mjs 的 scales UI-IR bounding-box regions to screenshot pixels 在第 146 行预期 pass、实际 unavailable；当时目标目录不存在、未写归档。未改源码或断言，随后从头重跑矩阵与全部门禁成功：聚焦 630/630、全量 923/923，fail/skip/cancelled=0，typecheck/build/git diff --check 均退出 0。首轮根因未确定，不把后续通过解释为首轮没有失败；完整失败入口输出保存于 diagnostics/first-run-failed.log，并在 manifest.executionAttempts 与 summary 明示两次运行。
    - **矩阵与边界**：九正例 repaired-pass/converged、十步独立重放、S1 两轮，九可执行负例、十七诱饵、两机制单列。U10/C-L2a 两规格槽仍 unavailable，机制不补槽，跨视口通过数 0。53 入口/126 模块闭包完整，含七个 research 脚本只解析不执行，228 项依赖摘要；48 冻结 LF 摘要前后匹配、37 原 Phase1 文件与 HEAD 原始字节前后匹配、35 Phase2A 文件格式门禁通过。
    - **只读与封存**：七历史目录 79/59/60/60/60/60/60（合计 438）文件集合与原始字节前后相同。所有内存门禁通过后再落盘，因额外保留首轮诊断，final-07 为 61 文件、59 载荷；逐文件逐字回读一致，manifest.sha256 锚 759ecfc550cf07f2423c33447dcd7f507cc9694a0dd48b3cadfafb86987fb119。持久化中一次命令参数过长中止，未改动载荷；核对已写前缀后改用 EOF 锚定分段补丁完成，没有截断证据。辅助跨 realm 数组原型比较不适合作为路径集合判据，改用排序路径序列与逐项字节摘要核验，未把该工具比较错误当作仓库变化。
    - **封存后纪律**：八目录共 499 文件建立复审前原始字节快照，此后不再修改 final-07。Hosted=0、Native 不进闭环，无根目录枚举、截图读取/列出或 Hosted 遗留目录访问。六份旧 final* 明确为历史 CP4 FAIL，非最终验收归档；执行封存通过不等于 CP4 PASS。全新无上下文复审必须只读并亲自实跑，最终结论只追加在本节后续。

46. **final-07 全新 CP4 无上下文只读独立终审（2026-12-01，FAIL，暂停待用户裁决）**：复审者 Bernoulli，agent `01a230e1-cbd0-7083-9f80-b325529e4615`，`fork_context=false`。复审者未修改源码、日志、规格、归档或分支状态，未提交、未执行 archive-runner、未枚举仓库根目录、未读取/列出截图或进入 Hosted 遗留目录。最终结论 **P0=0、P1=0、P2=3**。执行与封存核验通过，但静态证明器仍有三个非阻断绕过，不能宣告 CP4 PASS；本条仅追加报告，不修复、不创建 final-08、不 commit。
    - **P2-1（原型 getter 绕过，archive-support.mjs:450-457，相关 192、527-568）**：以下仅解析、不执行的虚拟模块被接受，仍只列 `src/a.js` 与 `tests/root.mjs`：`const proto=[].__lookupGetter__("__proto__").call([]); proto.map=callback=>callback("../outside/secret.js"); ["a.js"].map(file=>import(new URL(file,DIR)));`。同类 `filter` 变体也通过。该路径可取得 `Array.prototype` 并改写证明器依赖的数组方法，绕过对 `prototype`/`__proto__` 等直接成员的拒绝；当前四处真实 computed URL 未使用该写法，不能据此宣称 final-07 实际闭包缺失。
    - **P2-2（资源来源标签在覆写后未失效，archive-support.mjs:333-358，相关 307-320、385-388）**：同模块先从 `chromium.launch()` 建立 `browser`，再在 Proxy `get` 陷阱中执行 `const context=target.newContext(); context.newPage=target.valueOf.bind(target); const page=context.newPage(); page.polluted=1;`，证明器仍将 `page` 视为可信派生资源并接受闭包。相邻的 `let context` 重赋、绑定的 `newPage` 工厂改为 `valueOf.bind(context)`、覆写 `chromium.launch`、以及资源根复合赋值变体亦被接受。直接 `valueOf`/继承键原反例已关闭；本项是来源追踪在同模块覆写后未失效的新缺口，虚拟模块未执行。
    - **P2-3（字面量 URL 使用虚构根，archive-support.mjs:510-522，相关 573-581）**：`import(new URL("../../outside/secret.js", import.meta.url))` 在 `root=/virtual/repo`、入口 `tests/root.mjs` 下被映射为仓库内 `outside/secret.js` 并接受；按真实 URL 计算应为 `file:///virtual/outside/secret.js`，属于仓库外。`file:///outside/secret.js` 与 `/outside/secret.js` 变体也被接受。当前四处真实 computed URL 未出现该形式，故不宣称 final-07 当前依赖已漏列；但静态证明器的仓库边界契约未闭合。
    - **上轮修复复核**：普通记录/稠密数组的九个 I1 变体均 `calls=2`、`accepted=0`、`same=true`、`binding=mismatch`；诚实 I1 仍 `accepted=1`、`repaired-pass/converged`。简写值符号、直接 `global`/`import.meta` 攻击、Object.assign 中间容器以及直接/继承 `valueOf` 反例均关闭。P2-2 是工厂来源失效的新机制，不回写成 Object.hasOwn 修复失败。
    - **封存与命令核验**：独立实跑聚焦 `630/630`、全量 `923/923`、Phase1 原 layout 七文件 `209/209`（边界 `5/5` 已包含，不重复加总），fail/skip/cancelled 均为 0；typecheck、build、git diff --check 均退出 0。独立矩阵为九正例、十步重放、九可执行负例、十七诱饵、两机制，S1 两轮，U10/C-L2a 仍 unavailable，crossViewportPass=0。归档 61 文件/59 载荷，manifest 锚 `759ecfc550cf07f2423c33447dcd7f507cc9694a0dd48b3cadfafb86987fb119`，228 项依赖摘要、53 入口/126 模块及七 research 脚本只解析不执行，48 冻结摘要、37 Phase1 原文件、35 格式路径均通过。
    - **首轮失败边界与只读证明**：首轮完整归档运行诚实保留为 `922/923`，`visual-web.test.mjs:146` 的截图缩放测试为预期 `pass`、实际 `unavailable`；未写入归档且根因未确定。第二次从头运行通过，不能抹去首轮诊断。`diagnostics/first-run-failed.log` 已纳入 final-07，manifest/summary 均明示两次运行。复审前后八目录共 499 文件路径集合与原始字节均不变，Hosted=0、Native 不进闭环。

47. **Phase 2A 最终验收裁决（2026-12-01，用户路线 A 签收，CP4 条件通过）**：用户基于 Bernoulli 的全新 CP4 独立终审结果正式裁决 `outputs/research-ui-ir-layout-phase2a/attempt-20261201-phase2a-final-07/` 为 Phase 2A 唯一最终合格归档；验收边界为 **P0=0、P1=0**，核心 `src/layout-phase2a/` 在本次审查范围内零 P0/P1/P2，携带 3 项测试侧静态解析器非阻断 P2 已知限制。本条件通过为用户签收裁决，不改写或撤销第 46 项复审者的原始 FAIL 结论。final-07 的 manifest 校验锚为 `759ecfc550cf07f2423c33447dcd7f507cc9694a0dd48b3cadfafb86987fb119`。不再修复测试工具层 P2，不创建 final-08；六份历史 `final*` 目录保留为历史 CP4 FAIL 证据，不改写、不覆盖、不替代最终归档。
    - **已知限制原样保留**：Bernoulli 报告的 3 项非阻断 `archive-support.mjs` P2 继续记录为测试侧、仅解析虚拟模块边界内的限制：（1）旧式原型 getter 可绕过直接原型成员禁令；（2）同模块覆写后资源来源标签可能未失效；（3）字面量 URL 使用虚构根时可能错误映射仓库外路径。真实 53 入口/126 模块闭包已独立核验无漏列；这些虚拟模块均未执行，不将限制升级为 Phase 2A 核心闭环缺陷，也不宣称测试工具具备通用 JavaScript 安全认证能力。
    - **偶发诊断与证据边界**：首轮完整运行中 `visual-web.test.mjs:146` 曾出现预期 `pass`、实际 `unavailable`，完整输出已留存于 `final-07/diagnostics/first-run-failed.log`；后续从头运行通过，但根因未确定，故保留为已知偶发限制，不用后续通过撤销首轮诊断。
    - **提交前状态**：本轮只追加本裁决记录并完成只读提交前核对；不执行 `git commit`。48 冻结文件、37 Phase1 原文件及八目录共 499 文件原始字节继续零变化；Hosted=0、Native 不进闭环；不枚举仓库根目录、不读取/列出根目录截图、不触碰 Hosted 遗留目录。等待用户手动清理根目录截图并另行授权最终提交。
