# UI-IR Research Threat Model v1.1

## Research question

Does a versioned semantic-channel contract plus layered evidence verifier expose UI meaning loss more reliably than screenshot-only, structure-only, or token-only representations?

## Threats to validity

| Threat | How it can create a false conclusion | Mitigation | Remaining status |
| --- | --- | --- | --- |
| Projector-generated reference | The system validates its own output and hides renderer disagreement | Three manually authored Web references rendered by a standalone script | Web baseline added; native references still pending |
| Correlated runs | 43 runs can be mistaken for 43 independent samples | Cluster bootstrap by `baseCaseId`; paired ablations share the same cluster | Implemented in research protocol |
| Oracle leakage | Runtime hooks or markers can report the expected answer without user-visible behavior | External observable workflow using DOM, browser events, visible state, and accessibility observations | Web path implemented; coverage still small |
| Missing toolchain | `unavailable` can be misread as conversion failure | Separate `unavailableRate`; never convert it to pass or fail | Enforced |
| Synthetic distribution | Held-out cases may share the same generator rules | Record generator/provenance metadata and keep Stitch data blocked until audited | Still a limitation |
| Native evidence incompleteness | Sidecars, source markers, or digests can look like runtime proof | Require compile, runtime, semantic tree, screenshot comparison, and behavior fixture | CI lane exists; real archives not yet verified |
| Mutation harness edits its own trace metadata | A mutation can appear detected even though visible UI was unchanged | Target visible marker content, record `applied`, and exclude no-op mutations as `not-applicable` | Fixed in v1.1; transition/binding detector false-pass remains measurable |

## Claim boundary

The current evidence supports an auditable Web channel-loss method. The historical runtime-hook batch covered 12 eligible Web cases and 58 applicable mutations with entry-level recall 0.793 and false-pass rate 0.207. The final external-observable cluster batch reports 50 applicable mutations, 0.8472 cluster-macro recall, and zero false-pass; 58 cases without a declared external oracle remain not-applicable. Neither batch supports a claim of cross-platform losslessness, native runtime retention, or model generalization.
