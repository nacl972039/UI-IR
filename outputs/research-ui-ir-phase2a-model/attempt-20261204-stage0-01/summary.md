# Phase 2A model Proposer: Stage 0

Mock transport and real Chromium only; zero real LLM requests. No real local configuration was read.

- Final focused gate: 31/31.
- Final full gate: 954/954 (923 existing + 31 new); 0 failed, skipped or cancelled.
- Typecheck, build, git diff --check: exit 0.
- Formal mock controls: 27 runs, two positive arms, full-only U1-U9; 20 independent accepted-step replays.
- S1 converges in exactly two rounds; negative controls issue zero model requests.
- 48 frozen LF digests, 37 Phase 1 originals, 11 Phase 2A core files and 499 historical archive files verified against recorded baselines.
- Nine new source/test files are LF-only, without trailing whitespace or extra EOF blank lines.

## Evidence limits

The first 23-test RED run is in the conversation tool transcript; its memory copy was lost before disk persistence. initial-red-retention.json records its captured counts/hash without fabricating a raw log. Supplemental real RED logs are retained.

The first 954-test full run failed at visual-web.test.mjs:146 (expected pass, actual unavailable). full-first-unavailable.log retains it. A retry and the final-code full run passed. The intermittent root cause is not claimed fixed.

Mock successes establish adapter and experiment contracts, not model quality or an attribution efficacy result. U10 and C-L2a remain unavailable specification reservations; cross-viewport pass count remains zero. No Stage 1 run, Git staging, commit or push was performed.
