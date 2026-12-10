# UI-IR Measurement Validity v1.1

## What is measured

- Declaration evidence: the source contract and declared capability.
- Artifact evidence: the projected artifact and its traceable markers.
- Runtime evidence: browser or device observations produced by an executable workflow.
- Visual evidence: deterministic PNG comparison with changed-pixel count and region attribution.

These layers remain separate. A source digest is an integrity check, not a compilation or device-runtime proof.

## Validity rules

1. `unknown`, `unobserved`, `unavailable`, and `not-applicable` remain explicit.
2. Visual similarity cannot override a failed behavior or accessibility assertion.
3. Bootstrap intervals are computed at the `baseCaseId` cluster level.
4. Paired ablations compare a full run and its ablation within the same case cluster.
5. A mutation is detected only when the expected channel is reported lost or a corresponding observable assertion fails.
6. Native runtime retention requires all required execution channels to pass.
7. Mutation applicability is checked before detection metrics; a no-op mutation is `not-applicable`, not a detected or missed mutation.
8. Mutation recall and false-pass/false-fail rates are reported at `baseCaseId` cluster level with a fixed bootstrap seed; entry-level counts remain audit detail.

## Known measurement limits

The external Web oracle currently covers DOM and browser-observable `defaultPrevented` event outcomes more strongly than full accessibility-tree extraction. The cluster-bootstrap mutation batch (`outputs/research-robustness-v1.1/mutation-summary-external-cluster-v1.1.json`) found recall gaps for state and bindings, which is evidence of verifier gaps rather than proof of projector loss. Native semantic-tree and screenshot archives require successful CI toolchains. These gaps are reported as limitations, not silently imputed values.
