# UI-IR Phase 2A 实现计划：证据归因驱动的局部 Patch 闭环

- 状态：**已锁定**（2026-11-27）。当前授权：G0 → G0b → Task 1 → Task 2 → CP1 复审后暂停；Task 3 起需再次确认。
- 规格：`docs/superpowers/specs/2026-11-27-ui-ir-phase2a-attributed-patch-loop-design.md`
- 分支：`feat/ui-ir-layout-phase2a`，基线 `09cdf43`
- 方法：每个 Task 先写失败测试（RED），再写最小实现（GREEN），然后跑该 Task 测试与 Phase 1 布局测试；每个 Task 结束设复审检查点。

## 写入白名单

只允许新增以下路径；任何既有文件的修改都需另行授权。

- `packages/ui-ir/src/layout-phase2a/*.js` 加 `packages/ui-ir/tests/phase2a-internal-boundary.test.mjs`（G0b 实测不通过，已定；`src/layout-internal/phase2a-*.js` 不再允许）
- `packages/ui-ir/tests/phase2a-*.test.mjs`
- `packages/ui-ir/tests/fixtures/layout-phase2a/**`
- `outputs/research-ui-ir-layout-phase2a/attempt-<日期>-phase2a-<NN>/**`（新目录）
- `packages/ui-ir/daily doc/Summary-<日期>.md`（仅当日期对应文件不存在时新建）

## 开工前置门

| 门 | 内容 | 通过条件 | 不通过时 |
| --- | --- | --- | --- |
| G0 基线 | 工作区只有已知的 11-23 未跟踪目录；`npm run test:ui-ir`、布局测试、边界测试、`npm run typecheck`、`npm run build` | 502/502、209/209、5/5，typecheck 与 build 通过；记录 Phase 1 十个内部文件、七个受保护文件、`layout-2d` fixtures 的 LF 摘要为冻结基线 | 停止，报告差异 |
| G0b 边界测试兼容 | 在临时探针文件下实测 `layout-internal-boundary.test.mjs` 对 `layout-internal/` 新增导出的反应，测后删除探针 | 通过则用 `layout-internal/phase2a-*.js` | 不通过则改用 `src/layout-phase2a/` 加独立边界测试；零修改 Phase 1 测试 |

**门实测记录（2026-11-27）**

- G0：全量 502/502 通过；冻结基线 48 个 LF 摘要（`layout-internal/` 10、`layout-2d` fixtures 30、受保护文件 8），文件 `%TEMP%/phase2a-g0-frozen-baseline.json`，Task 1 首次写归档时复制到 `outputs/research-ui-ir-layout-phase2a/attempt-20261127-phase2a-01/g0/frozen-baseline.json`。
- G0b：探针 `src/layout-internal/phase2a-g0b-probe.js` 导出 `phase2aObligationFamilyProbe`，边界测试 4/5，第 5 项因该导出失败；探针已删除，复跑 5/5。**不通过**，新代码目录定为 `src/layout-phase2a/`。
| G1 门禁依据 | 规格第 12 节锁定记录 | 已满足（2026-11-27） | — |
| G2 触发门 | 每个派生样本经冻结 Oracle 运行一次 | 首次判定阶段与规格 10 节一致 | 重新设计样本；I2 与 I2′ 都不通过时标 unavailable |
| G3 身份投影门 | 26 个主 fixture 经 `π(X0, M0)` 投影 | 字节一致，Oracle 汇总与 attempt-05 一致 | 修投影实现，不改 Oracle |

G2 依赖 Task 1 与 Task 9 的样本加载器，所以在 Task 1 完成后先做 G2 的样本加载部分，并在 Task 9 中正式执行。

## Task 列表

### Task 1 义务族与 epistemic sidecar

- 文件：`phase2a-families.js`、`phase2a-epistemic-map.js`
- 内容：17 种 kind 到 F1–F7 的映射；每个 kind 的 `deps(o)`；白名单与结构锁定表；子路径语法；默认最严的初始化；sidecar overlay 校验（禁止升格为 explicit）；投影 π。
- RED 测试：17 种 kind 全部归族且无重复；结构锁定字段不出现在任何白名单；overlay 升格被拒；混合子路径状态投影为最弱状态；G3 身份投影门。

### Task 2 归因器

- 文件：`phase2a-attribution.js`
- 内容：Oracle 结果到 `AttributionRecord[]`；规格 3.2 的分类表；preflight/grounded 与 runtime 的 locus 提取；缺失时归为 `unlocatable`。
- RED 测试：以 attempt-05 中 26 个主案例的真实结果做只读回放，正例为 `none`，各负例类别与规格 10.2 一致；归因函数对 expected 污染不敏感；不读取 fixture 的 expected 字段。

### Task 3 artifact 源码定位器

- 文件：`phase2a-artifact-locator.js`
- 内容：先逐项核对 `layout-lowering.js` 的实际 Web 输出与 trace 格式，写入 artifact 层字段表；生成参考产物、逐节点参数比对、输出 locus。
- RED 测试：Phase 1 全部 artifact pass 案例差异为空（一致性门）；A1–A5 变异各给出唯一且正确的节点与字段；超出认证子集返回空差异；输出中不含参考值。

### Task 4 作用域与 L0 守卫

- 文件：`phase2a-scope.js`、`phase2a-guards.js`
- 内容：`N1` 计算、两层作用域、R1、R3–R7 与 R2a、R2b（R2 的静态提取覆盖无代表元的 `s0`）。
- RED 测试：C-R1、C-R3a、C-R3b、C-R4、C-R5a、C-R5b、C-R6、C-R7 各被指定规则拒绝；R2 在 `s0` 停于 preflight 时仍可计算。

### Task 5 接受判据与指纹

- 文件：`phase2a-acceptance.js`
- 内容：`rank`、`P_c`、`P_i`、`P_i^out`、`V`、`r`、`Φ`；6.2 的接受规则；`fp`；LF 归一化摘要工具。
- RED 测试：跨阶段前进时 `|V|` 增加仍被接受；同阶段 `P_c` 丢失一项被拒；`P_i^out` 回归被拒；`Φ` 不下降被拒；CRLF 与 LF 输入摘要相同。

### Task 6 Proposer 契约与注入 Proposer

- 文件：`phase2a-proposer-contract.js`
- 内容：上下文构造与深冻结、调用前后摘要比对、提案 schema 校验与 `malformed`；脚本化 Proposer（按轮返回预设提案）与作弊 Proposer 工厂。
- RED 测试：上下文不含 expected、测量包、参考值与作用域外状态；Proposer 篡改上下文被检测；格式错误计为拒绝。

### Task 7 环境完整性探针

- 文件：`phase2a-integrity-probe.js`
- 内容：独立 clean-load 加载与几何采集、主判据比较、辅判据与 CSS Overflow 3 豁免闭集。
- RED 测试：P8 的 `visible + scroll` 不报破坏；N9b、N9c 报 `environment-integrity-violation`；豁免表以外的偏差不被豁免；探针不调用 fixture runtime 钩子。
- 依赖真实 Chromium；不可用时该 Task 的测试结果记为 unavailable，不改判为 pass。

### Task 8 闭环编排

- 文件：`phase2a-loop.js`
- 内容：主循环、单层提案应用、`ir-inferred` 提案后用 certified lowering 重新生成产物、预算、终止枚举与合法组合校验、逐步审计日志。
- RED 测试：S1 恰 2 轮收敛；C-FP 与 C-OSC 不重复调用 Oracle；`repaired-pass` 只与 `converged` 同时出现；不可修类不调用 Proposer。

### Task 9 样本矩阵与真实执行

- 文件：`tests/fixtures/layout-phase2a/` 下的派生样本、sidecar overlay、manifest 与 runner；`phase2a-matrix.test.mjs`
- 内容：执行 G2 触发门；运行 10.1、10.2、10.3 全矩阵；独立重放复核每个被接受步骤。
- RED 测试：矩阵结果与期望一致，且 expected 被污染时结果不变。

### Task 10 验证、归档与报告

- 全量验证：Phase 2A 测试、布局测试、边界测试、`npm run test:ui-ir`、typecheck、build、`git diff --check`，以及新文件的 LF 与尾空白扫描。
- 新建归档目录，内容包括：逐样本记录、manifest（输入、源码、fixture、测试的 LF 摘要；E、测量来源、预算；浏览器实际版本；Hosted 调用 0）、从实际输出派生的计数、冻结基线比对结果。
- 独立复审：一名复审者负责守卫与接受判据，一名负责矩阵与归档。
- 新建当日 Summary（仅当文件不存在）；与 G0 冻结基线比对，确认只有白名单路径变化。

## 复审检查点

| 检查点 | 时机 | 重点 |
| --- | --- | --- |
| CP1 | Task 1–2 后 | 归族、`deps`、投影是否改变 Phase 1 语义 |
| CP2 | Task 3–5 后 | 红线是否可绕过；`Φ` 与接受规则是否一致 |
| CP3 | Task 7–8 后 | 完整性探针是否独立于 Oracle；终止性 |
| CP4 | Task 9–10 后 | 证据是否全部来自实际执行；归档完整性 |

## 风险

- I2 的 overlap 触发依赖 Overlay 在 explicit `overlap { allowed: false }` 下是否被 runtime 判定且不被 preflight 提前拦截，必须由 G2 实测确认。
- C-L2b 的耦合依赖 `allocateLinear` 在 `B` 触及 `minLu` 时的实际分配，同样由 G2 确认。
- 旧的 workflow-web 间歇失败与本期无关；出现时如实记录，不为追求全绿扩大范围。
