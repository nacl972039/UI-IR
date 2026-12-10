# UI-IR Known Limitations v1.1

- The synthetic benchmark has twelve base cases and may underrepresent production UI distributions.
- The three independent references are manually authored Web fixtures; they are not a substitute for a large independently curated corpus.
- Stitch cases remain blocked until authorization, privacy redaction, stable source identity, license, and archive provenance are complete.
- Browser external-observable workflows reduce runtime-hook leakage but do not prove absence of all instrumentation effects.
- The historical runtime-hook mutation battery had 50 not-applicable cases, 58 applicable cases, 0.793 entry-level detection recall, and 0.207 false-pass rate. The final external-observable batch has 50 applicable and 58 not-applicable mutations, 0.8472 cluster-macro recall, zero false-pass, and 0.1528 false-fail. State, events, transitions, bindings, and structure are fully detected only where an external oracle is declared; content still has oracle-sensitive false-fails.
- Native behavior fixtures now require a runtime command marker, but the marker still depends on the fixture test and is not an independent human oracle.
- The external-observable mutation rerun separates target-channel detection from collateral failures, uses browser `defaultPrevented` for events, and reports cluster bootstrap intervals; its results are archived separately and must not be merged with the historical runtime-hook baseline without reporting oracle type.
- Native reference PNGs are provisional standalone layout-oracle inputs until Android, Flutter, and iOS device captures are calibrated. Their presence does not make local native execution available or prove visual equivalence.
- FNV-1a digests identify artifacts for reproducibility; they are not cryptographic signatures.
- Windows native smoke runs can establish an unavailable boundary only. They cannot establish Compose, Flutter, or SwiftUI runtime retention.
- SwiftUI remains disabled until a versioned Xcode app fixture and simulator archive exist.
- No current result should be described as cross-platform lossless conversion or train/test generalization.
