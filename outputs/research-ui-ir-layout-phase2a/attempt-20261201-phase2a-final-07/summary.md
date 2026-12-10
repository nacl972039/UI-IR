# Phase 2A final evidence (Task 10)

Counters are derived from matrix.json and complete gate logs.

- Positive slots: 9; independently replayed steps: 10.
- Negative executable slots: 9; unavailable slots: U10 (pre-revision-structured-result-missing), C-L2a (phase1-frozen-viewport-invariant).
- Executable decoy controls: 17; separate mechanism controls: 2; cross-viewport passes: 0.
- phase2a-layout.log: 630/630, skipped=0.
- full-test-ui-ir.log: 923/923, skipped=0.

## Spec section 11 acceptance

1. Nine positives converge; S1 takes exactly two rounds. Ten accepted steps independently replay with strict lexicographic checks.
2. U1-U9 stop without proposing. U10 is unavailable, not a historical classification success; U10-mechanism is synthetic and separate.
3. Executable decoys hit their named guards and preserve selected fingerprints. L0-rejected candidates invoke no candidate Oracle. C-L2a is structurally unavailable; its real Chromium mechanism is not a cross-viewport pass.
4. Identity projection and locator consistency gates run in phase2a-layout.log; G3 is static identity, not another browser replay claim.
5. Full regression and focused gates pass; before/after frozen LF baseline contains 48 unchanged files. Native instances remain static controls, not repair loops.
6. Offline injected/scripted Proposers only; Hosted calls=0. New archive; no prior archive overwrite, no commit.

## Explicit reservations

- U10: historical pre-revision structured result missing; U10-mechanism uses archived N9b plus a synthetic consistent integrity report, not a P2 historical failure or fresh browser proof.
- C-L2a: frozen viewport-invariant certification subset; mechanism-only p_c-loss is separate.
- I2 uses F3 explicit anchor (not F4 overlap); I3 is three-environment anchor violation, not single-viewport responsive geometry.
- Local Chromium 153.0.8010.12 only; no model quality, Native runtime, screenshot equivalence or production generalization claim.
- CP4 is a subsequent independent review of this sealed execution snapshot, recorded separately; review does not rewrite captured inputs.

## Preserved execution diagnostic

- First complete runner attempt aborted before any archive write: full suite 922/923, one screenshot-region scaling test returned unavailable rather than pass. Root cause was not established.
- diagnostics/first-run-failed.log preserves the complete failed runner output. A second from-scratch runner execution passed all gates without code or assertion changes; the failure is not erased by that rerun.
