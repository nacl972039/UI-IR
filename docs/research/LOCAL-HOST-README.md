# Local RTX 3050 Host: LLM-UIIR Harness v0.2

The first-stage experiment can run on the current local machine without an
RTX 4070 inference host.

The local entry points use the generic host launcher
`scripts/research/run-llm-uiir-harness-host.ps1`. The older
`run-llm-uiir-harness-rtx4070.ps1` name remains as a compatibility entry point
for the earlier RTX 4070 setup.

## Recorded hardware profile

```text
GPU: RTX 3050 Laptop GPU
VRAM: approximately 4 GB
RAM: approximately 16 GB
```

## Default model and provider

```text
Provider: Ollama
Endpoint: http://127.0.0.1:11434/v1
Model: qwen2.5-coder:3b-instruct
Fallback model: qwen2.5-coder:1.5b-instruct
Quantization: Q4_K_M
Context length: 4096
Temperature: 0
Seed: 7
```

The fallback model is not selected automatically. Changing models during an
experiment would break the fixed-model comparison. Use it only for a separate
smoke test or explicitly separate experiment.

## Installation

Install Node.js 20 or newer, Ollama, and the local model. Do not place an API
key in the repository configuration.

```powershell
ollama pull qwen2.5-coder:3b-instruct
npm install
npx playwright install chromium
```

If the 3B model cannot fit or is unavailable, install the fallback model and
change `config/llm-uiir-local.json` for a separate run:

```powershell
ollama pull qwen2.5-coder:1.5b-instruct
```

## Recommended run order

### 1. Smoke test: one interactive case

Double-click:

```text
Run-LLM-UIIR-Harness-Local-Smoke.cmd
```

This runs A, C, and D on:

```text
interactive-form.web.baseline
```

### 2. Formal 12-case experiment

After the smoke test completes, double-click:

```text
Run-LLM-UIIR-Harness-Local.cmd
```

## Returned result directory

Return the complete directory from the corresponding run:

```text
outputs/research-llm-harness-v0.2/local-smoke/
outputs/research-llm-harness-v0.2/local/
```

Each directory contains:

```text
experiment-manifest.json
experiment-a.json
experiment-c.json
experiment-d.json
logs/preflight.json
run-summary.json
```

The runner records model, seed, temperature, context length, hardware
metadata, and fixed-variable declarations. It does not write API keys to
experiment artifacts. Provider or Chromium failures remain `unavailable`.

## Research boundaries

The local model is a proposal generator, not the verifier. Structural and
semantic validation, repair/clarification, projection evidence, RoundTrip_v1,
and Chromium workflow evidence remain separate stages. A smaller model does
not justify relaxing any validator or converting `unknown`, `unavailable`, or
`inconclusive` into pass.
