# RTX 4070 Host: LLM-UIIR Harness v0.2

This is the portable one-click package for the separate machine with:

```text
CPU: AMD Ryzen 5 5600XT
RAM: 32 GB
GPU: RTX 4070
VRAM: approximately 12 GB
```

The launcher runs the first A/C/D comparison on that machine. It does not
depend on the current RTX 3050 device and does not use the CPU fallback path.

## Hardware profile recorded by default

```text
CPU: AMD Ryzen 5 5600XT
RAM: 32 GB
GPU: RTX 4070
VRAM: approximately 12 GB
```

The default local provider is Ollama through its OpenAI-compatible endpoint:

```text
http://127.0.0.1:11434/v1
```

The default model entry is `qwen2.5-coder:7b`.

## One-click run

1. Install Ollama and Node.js 20 or newer on the RTX 4070 device.
2. Copy the complete project directory to that device.
3. Double-click:

   ```text
   Run-LLM-UIIR-Harness-RTX4070.cmd
   ```

The program automatically:

1. checks `node`, `npm`, `ollama`, and `nvidia-smi`;
2. installs project dependencies if `node_modules` is missing;
3. starts Ollama if its local API is not already available;
4. pulls `qwen2.5-coder:7b` if the configured model is not installed;
5. installs the Playwright Chromium runtime;
6. runs the configured Harness preflight and A/C/D experiment.

For a one-case validation before the complete 12-case run, double-click:

```text
Run-LLM-UIIR-Harness-RTX4070-Smoke.cmd
```

The RTX 4070 smoke output is written to:

```text
outputs/research-llm-harness-v0.2/rtx4070-slots-content-a11y-smoke/
```

The smoke launcher uses the same model, projector, validator and runtime
workflow as the formal run; it only restricts the benchmark to
`interactive-form.web.baseline`.

The launcher never converts an unavailable provider or browser into a pass.

## Output to return

After the run, return the complete project root and the complete result
directory:

```text
D:\workspece\ui-paradigm\
```

```text
outputs/research-llm-harness-v0.2/rtx4070-slots-content-a11y/
```

If the smoke test was also executed, include:

```text
outputs/research-llm-harness-v0.2/rtx4070-slots-content-a11y-smoke/
```

Do not overwrite `outputs/research-llm-harness-v0.2/rtx4070/`,
`outputs/research-llm-harness-v0.2/rtx4070-macro-repair*`, or
`outputs/research-llm-harness-v0.2/rtx4070-root-id-promote*`. Those directories
are read-only checkpoints from earlier runs.

At minimum it contains:

```text
experiment-manifest.json
experiment-a.json
experiment-c.json
experiment-d.json
logs/preflight.json
run-summary.json
```

Each experiment keeps generation, IR completeness, projection, runtime, and
verifier losses separate. The experiment manifest contains digests and hardware
metadata, but not API keys or raw prompts.

## LAN inference host mode

If the RTX 4070 machine serves inference to another controller machine, change
only the endpoint in `config/llm-uiir-rtx4070.json`, for example:

```json
{
  "baseURL": "http://192.168.1.20:11434/v1"
}
```

Do not place an API key in the JSON file. If the provider requires one, set the
environment variable named by `apiKeyEnv` before launching.

## Interpretation boundary

This is a research runner, not a claim of industrial generalization. A
`completed` run can still contain accepted, rejected, needs-clarification, and
inconclusive cases. `run-summary.json` and each group file are the source of
truth for what was actually observed.
