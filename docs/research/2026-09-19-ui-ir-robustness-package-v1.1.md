# UI-IR Robustness Package v1.1

日期：2026-09-19

## 本轮实际执行

- 数据范围：12 个 eligible synthetic Web base cases。
- 候选 mutation：9 类 × 12 cases = 108 个。
- 真正适用：最终批次 50 个；58 个因目标 channel 未激活或没有声明的外部 oracle 而记为 `not-applicable`。
- 归档位置：`outputs/research-robustness-v1.1/`。
- 每个适用 mutation 的 archive 保留 source UI-IR、mutated artifact、workflow/runtime observation、verification report，以及可用的 visual PNG。

## 结果

| 指标 | 结果 |
| --- | ---: |
| historical runtime-hook detection recall | 0.793 |
| historical runtime-hook false-pass rate | 0.207 |
| historical runtime-hook false-fail rate | 0.207 |
| applicable mutations | 50 |
| not-applicable mutations | 58 |

最新 external-observable + cluster-bootstrap 批次的结果单独报告如下：

| 指标 | 结果 |
| --- | ---: |
| entry-level detected | 46 / 50 |
| cluster-macro detection recall | 0.8472 |
| cluster-macro detection recall 95% CI | see `mutation-summary-external-visible-cluster-v1.1.json` |
| cluster-macro false-pass rate | 0 |
| cluster-macro false-fail rate | 0.1528 |
| cluster-macro false-fail 95% CI | see `mutation-summary-external-visible-cluster-v1.1.json` |
| bootstrap seed / samples | `ui-ir-web-v1.1-visible-cluster` / 256 |

历史 runtime-hook batch 显示 `transitions` 和 `bindings` 存在 false-pass。最新 external-observable rerun 使用 DOM/ARIA 可观察状态和浏览器 `defaultPrevented` outcome 判定行为，并以 cluster 为统计单位；目标 channel 检测采用互斥的 false-pass/false-fail 定义。可执行的 state、events、transitions、bindings 和 structure mutation 均被定位；content 仍有 4 个变体的 false-fail。没有外部行为 oracle 的静态 case 不进入 applicable 分母。这些结果不能解释为 projector 单独造成的损失，仍需把 verifier、oracle 和输入数据缺口分开报告。

## 解释边界

1. mutation runner 使用 artifact override，避免重新投影把篡改抹掉。
2. 文本 mutation 只修改可见 marker 节点；marker mutation 会保护 script/style，避免污染 runtime selector；inline trace manifest 不属于用户可观察文本。
3. `not-applicable` 不进入 recall 或 false-pass 分母；行为 channel 没有声明 external oracle 时明确记为 `not-applicable`。
4. 视觉相似不能覆盖行为、状态、transition、binding 或 accessibility 的失败。
5. Compose/Flutter 的行为 fixture 现在要求 runtime stdout marker，但本地 Windows 仍只能得到 `unavailable`；没有真实 GitHub Actions archive 前，不报告 native retained。
6. Stitch 样本仍为 blocked，不进入 pass/fail 或泛化统计。

## 下一步

- 为 state/binding mutation 建立更明确的用户可见 DOM 断言，不只依赖 trace runtime hook。
- 保留 runtime-hook 与 external-observable 两种 oracle 的独立归档，不混合计算 recall。
- 在 Linux/Android CI 运行 Compose 和 Flutter，并归档独立 semantic tree、reference/actual/diff PNG 和 marker-observed behavior fixture。
- 以 `baseCaseId` cluster 重新汇总 mutation 与 paired ablation，并在报告中同时列出 screenshot-only、structure-only、token-only、full-channel baseline。
