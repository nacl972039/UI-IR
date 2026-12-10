# UI-IR Evidence Protocol v1

日期：2026-09-19

## 目的

本协议把 `Design -> UI-IR -> artifact -> runtime observation` 组织成可重复的研究实验。它是 benchmark/evidence 的版本化协议，不冻结 canonical UI-IR 的最终 schema。

## BenchmarkManifest

`createBenchmarkManifest()` 输出 `version: "1.0"` 的 manifest，至少包含：

- `caseId`、`family`、`target`、`activeChannels`。
- source UI-IR 的 canonical JSON `fnv1a32` digest。
- projected artifact 的 `fnv1a32` digest。
- workflow steps/assertions。
- viewport、device scale factor、browser、network、resource 和 animation policy。
- required runtime channels、loss budget 和 provenance。

`fnv1a32` 只用于确定性变更检测，不是密码学签名。

## EvidenceRun

Evidence run 独立报告：

1. `declarationVerdict`：contract、target、manifest 是否一致。
2. `artifactVerdict`：静态产物是否与 source/evidence mapping 一致。
3. `runtimeVerdict`：真实浏览器、设备或模拟器 observation。

通道状态使用 `retained`、`lost`、`unknown`、`unobserved`、`unavailable`。`unavailable` 不能升级为 `pass`；缺少 required runtime channel 时，顶层结果最多为 `inconclusive`。

## MetricVector

实验指标不再由单一平均分代表：

- compile/render success。
- channel retention rate。
- behavior scenario pass rate。
- visual pixel diff rate。
- accessibility status。
- critical loss count。
- provenance/integrity status。

`aggregateEvidenceRuns()` 输出 macro average、critical-loss rate、unavailable rate 和确定性 bootstrap confidence interval。critical loss 仍是独立 gate。

## Web 实验

`runWebEvidenceCase()` 一次返回 manifest、traceable projection、Chromium workflow、visual result、V1 verification report、EvidenceRun 和 MetricVector。

Web screenshot 使用固定 viewport、device scale factor、offline resource policy 和 disabled animation policy。PNG diff 只报告视觉产物差异，不能覆盖行为或语义 critical loss。

## Native 边界

Compose、Flutter、SwiftUI 的 source marker、sidecar manifest 和 digest 不是 runtime evidence。`createNativeEvidenceObservation()` 只有在 compile、runtime、semantic-tree、screenshot 四类证据全部为 `pass` 时，才会输出 `targetSpecificRuntimeRetained: true`；否则保留 `fail` 或 `unavailable`。

`createNativeEvidenceRun()` 和 `createNativeMetricVector()` 只负责把 native observation 聚合到统一的 `EvidenceRun` / `MetricVector` 协议。它们默认保留 `declarationVerdict` 与 `artifactVerdict` 为 `unknown`，并把四个执行通道分别映射为 `retained`、`lost` 或 `unavailable`。环境 digest 仅用于 provenance/integrity 指标，不构成编译、设备运行、semantic tree 或截图证据。

Native runner inputs use an explicit fixture `cwd` and per-channel `artifactPath`. Text channels archive UTF-8 command output; binary screenshots are archived as raw bytes. File-producing commands may declare `artifactSourcePath`, which is copied into the evidence output and becomes a channel failure if the source artifact is missing. An input with `enabled: false` is archived as `unavailable` with no execution claim. Compose and Flutter CI lanes require all four execution channels to pass; SwiftUI remains disabled until a versioned Xcode app fixture and simulator behavior fixture are available.

Compose and Flutter behavior fixtures declare an explicit marker (`UI_IR_BEHAVIOR_FIXTURE=pass`). In strict mode the runner upgrades the fixture to `pass` only when the runtime command succeeds and the marker appears in observed stdout; a missing marker is `fail`, and an unavailable runtime remains `unavailable`.

When a native command exits non-zero or cannot be launched, the runner still archives the declared artifact path with stdout, stderr, and launch diagnostics when available. That file is diagnostic evidence only; the channel remains `fail` or `unavailable`, and it cannot satisfy the execution-channel retention gate.

Binary command output is never decoded into the command log. Image stdout is kept in the declared binary artifact and represented in the log by a byte-count summary (`stdoutBytes`/`stderrBytes`), preventing PNG data from contaminating reproducible text evidence.

Native archives separate declared execution metadata from observed runner metadata. `environment.declared` records the lane input, while `environment.platform`, `environment.arch`, `environment.nodeVersion`, and the inspected toolchain record the actual runner context; the environment digest covers both.

The native runner accepts an optional `benchmarkManifest`. When supplied, it attaches the observation to the shared `EvidenceRun` and `MetricVector` contract; when absent, it emits only native execution evidence and does not synthesize declaration or artifact verdicts.

## 当前研究结论边界

现有协议可以支持 channel-level loss、Web 浏览器行为和视觉实验的可追溯记录，但在原生工具链接入前，不能声称跨平台无损、设备运行等价或真实泛化率。
