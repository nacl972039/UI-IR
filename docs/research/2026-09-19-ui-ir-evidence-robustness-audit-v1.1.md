# UI-IR Evidence Robustness Audit v1.1

## Scope

This audit checks whether observed channel loss can be distinguished from verifier, dataset, and toolchain artifacts. It does not change the canonical UI-IR schema.

## Web oracle changes

- The Web runtime now exposes state, transition, and binding outcomes as DOM attributes on `html`.
- The external workflow oracle reads DOM attributes, visible text, element visibility, values, and browser-observable event outcomes without reading `window.__UI_IR_RUNTIME__`.
- Event assertions use the browser-observable `defaultPrevented` result after the click. A capture-listener click alone is not sufficient evidence for the events channel.
- Transition and binding mutations now target runtime records instead of only the inline declaration manifest.
- Initial-state mutations target serialized runtime state entries. A mutation that does not match an observable target remains `not-applicable`.

The runtime hook remains an auxiliary diagnostic source. An external assertion is required before a behavior channel is treated as externally observed.

## Mutation interpretation

Detection is channel-specific: an arbitrary failure in another channel is not counted as detection of the expected mutation channel. `falseFail` records a run where another failure occurred but the expected channel was not located. This keeps cross-channel collateral failures visible instead of inflating recall.

The existing runtime-hook batch remains the historical baseline. The external-observable batch is archived separately under `outputs/research-robustness-v1.1/` and must not overwrite the baseline summary.

The final external-observable rerun covered 12 base cases, 108 candidates, 50 applicable mutations, and 58 explicit not-applicable cases. The entry-level detector found 46/50 mutations; the report-level estimate uses `baseCaseId` cluster-macro aggregation: detection recall `0.8472`, false-pass rate `0`, and false-fail rate `0.1528` (seeded CI is archived in `mutation-summary-external-visible-cluster-v1.1.json`). By channel, structure/assets/state/events/transitions/bindings were fully detected among cases with a declared oracle; content recall was `0.667`. The event oracle uses browser `defaultPrevented`, while state/transition/binding checks use visible DOM/ARIA effects. Cases without an external behavior oracle are not included in the applicable denominator; these are verifier-validity results, not projector-loss estimates.

## Native reference inputs

Compose, Flutter, and SwiftUI manifests now reference independent semantic-tree JSON files and provisional screenshot inputs. Each screenshot has a digest and provenance with `status: provisional-until-device-calibrated`. The PNGs are standalone layout-oracle inputs, not screenshots captured from a device or simulator.

Consequently:

- native CI may compare an actual screenshot against the input and archive a diff;
- a screenshot match alone is not a native runtime proof;
- `targetSpecificRuntimeRetained` remains false unless compile, runtime behavior, semantic-tree comparison, screenshot capture, and screenshot comparison all pass;
- local Windows execution remains `unavailable` when Gradle, adb, Flutter, Dart, or Xcode tooling is absent.

## Current claims

The evidence supports a narrower statement: UI-IR can expose Web structure, behavior, and visual observations as auditable channels, and the verifier can detect seeded mutations when the corresponding external oracle is available. The current package does not support claims of cross-platform losslessness, native runtime retention, or held-out generalization.
