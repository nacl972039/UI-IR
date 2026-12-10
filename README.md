# UI-IR: Certified Guarded Repair for UI Layouts

Official code and reproducible research artifact for **"Certified Guarded Repair for UI Layouts: Attribution-Driven Loops, Multi-Viewport Non-Regression, and Independent Replay"**.

This repository implements a formally guarded UI layout repair pipeline built atop a certified UI Intermediate Representation (`packages/ui-ir`) and real Chromium DOM geometry oracles. It separates *untrusted proposal generation* (e.g., LLMs or scripted proposers) from *deterministic semantic acceptance* via epistemic field separation, failure attribution, two-tier formal guards (L0/L2), multi-viewport strict non-regression ($NR_v$), and detached independent replay.

---

## Key Verified Results

- **Dual-Family Controlled Ablation (Phase 2A, 27 evaluation units each):**
  - Evaluated across two distinct LLM families (`gpt-6.1-terra` and `deepseek-v4.1-flash-1017`).
  - **Attribution Gain (`S1`):** Both models reach **9/9** positive convergence under `full` attribution versus **8/9** under `no-attribution`, failing identically on the coupled multi-round case (`S1`).
  - **Guard Resilience:** Formal L0/L2 guards safely absorbed **13** schema/fingerprint/non-decreasing rejections from the noisier DeepSeek proposer with zero state contamination, maintaining **100%** replay-verified convergence in the `full` arm.
  - **Unpatchable Protection (`U1–U9`):** All **9/9** conflicting or under-evidenced negative cases are blocked pre-loop with **0 LLM invocations**.
- **Multi-Viewport Strict Non-Regression (Phase 2B-1, Real Chromium):**
  - On the cross-viewport swap counterexample (`2B/C-L2a-swap`), our per-viewport $NR_v$ guard deterministically rejects a patch that improves the aggregate residual by over an order of magnitude (`340,955,000` → `25,595,624` lu6 quanta) while breaking the narrow viewport (`narrow`), invariant to viewport evaluation order.
  - On the dual-viewport positive case (`2B/P-dual-fit`), the loop converges and passes detached multi-viewport independent replay (`1` accepted transaction, `2` viewport checks).

---

## Repository Structure

```text
packages/ui-ir/
├── src/
│   ├── layout-internal/          # Phase 1 frozen certification core (lowering, audit, Chromium geometry oracle)
│   ├── layout-phase2a/           # Phase 2A single-viewport attributed guarded repair loop (11 core modules)
│   └── layout-phase2b/           # Phase 2B-1 multi-viewport coordination, joint Phi, NR_v guard, and replay
└── tests/
    ├── fixtures/                 # Deterministic fixtures and sealed single-/multi-viewport controls
    ├── phase2a-*.test.mjs        # Phase 2A core, boundary, and model-proposer regression tests
    └── phase2b-cp[1-4].test.mjs  # Phase 2B-1 multi-viewport contract, guard, loop, and archive tests

scripts/research/
├── phase2a-model/                # External OpenAI-compatible proposer adapter, runner, and redaction pipeline
└── phase2b/                      # Offline scripted multi-viewport runner and SHA-256 archive writer

outputs/
├── research-ui-ir-phase2a-model/ # Sealed dual-family ablation archives (SHA-256 manifested, redacted)
└── research-ui-ir-layout-phase2b/# Sealed Phase 2B-1 deterministic multi-viewport archive
```

---

## Reproducing Offline Verification (Zero API Keys Required)

All core certification, guard, replay, and multi-viewport tests run fully offline using local Chromium via Playwright—no LLM API keys or hosted configuration files are required.

```bash
# 1. Install dependencies
npm install

# 2. Run the full UI-IR automated test suite (Phase 1, Phase 2A, and Phase 2B-1)
npm run test:ui-ir

# 3. Run focused Phase 2B-1 multi-viewport tests (real Chromium)
node --test packages/ui-ir/tests/phase2b-cp1.test.mjs \
            packages/ui-ir/tests/phase2b-cp2.test.mjs \
            packages/ui-ir/tests/phase2b-cp3.test.mjs \
            packages/ui-ir/tests/phase2b-cp4.test.mjs

# 4. Typecheck and build
npm run typecheck
npm run build
```

---

## Sealed Experiment Archives

Each formal run is stored as an immutable directory containing `experiment.json` and `evidence-manifest.json` with raw-byte SHA-256 digests and zero-credential redaction checks:

| Artifact | Scope | Path |
| :--- | :--- | :--- |
| **Stage 2 Baseline (`gpt-6.1-terra`)** | 27-unit Phase 2A dual-arm ablation | `outputs/research-ui-ir-phase2a-model/attempt-20261206-stage2-formal-01/` |
| **Route 2 Formal (`deepseek-v4.1-flash-1017`)** | 27-unit Phase 2A dual-arm ablation | `outputs/research-ui-ir-phase2a-model/attempt-20261207-route2-formal-deepseek-v41-flash-03/` |
| **Phase 2B-1 CP4 Control** | Multi-viewport `C-L2a-swap`, `P-dual-fit`, negatives, replay | `outputs/research-ui-ir-layout-phase2b/attempt-20261209-phase2b-cp4-01/` |

*Explicit Scope Notes:* Dual-family ablations are controlled single-run evaluations rather than large-sample statistical benchmarks; historical negative `U10` remains explicitly marked `unavailable` (`pre-revision-structured-result-missing`); Phase 2B-1 covers shared parameterized IR patches with visual observation slots reserved (`visual: null`, `attachments: {}`) for future work.

---

## Companion Visual Workbench (UI Paradigm Editor)

This repository also includes the original browser-based **UI Paradigm** visual workbench (`src/`, `server/`, `public/tokens/`) for interactive JSON + W3C Design Tokens editing and live Web/CSS preview:

```bash
npm install && cd server && npm install && cd ..
npm run dev   # Frontend at http://localhost:5173, API proxy at http://localhost:8787
```
