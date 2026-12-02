# Review fixes — December 2, 2026

This follow-up implements confirmed defects reviewed at `ab84cab2ec708397469e81c1cc32c89add1028aa`.

| Area | Result |
| --- | --- |
| Settings and credentials | Failed reads no longer cause migrations or edits to replace existing files with defaults. Context editing waits for hydration. Unavailable or failing Windows credential encryption leaves startup recoverable and preserves existing keys. |
| Windows Local AI | The Xet fallback uses the existing checksum-verified installer for the model and projector. Corrupt downloads are rejected. |
| Mixed audio | Pairing waits are bounded by time, so a missing input cannot age out every available input frame. Stale source and session frames remain rejected. |
| Markers | Markers attach to the newest completed or interim speech by timestamp. |
| History saves | Failed answer/screen snapshots remain in memory for retry during session flush. Continued failures block a clean end/new-session path. Confirmed deletion cancels pending retry snapshots; cancelled deletion retains them. Native close/quit requests use the renderer save/confirmation path before allowing the window to close. |
| Local screenshots | Successful analyses are saved in screen history with the selected model. |
| Typed Gemini | Recent in-memory speech is used before the saved transcript fallback. |
| Groq transcription | Structured errors and Retry-After survive utterance boundaries. Independent cooldowns apply to each actual credential/model across restarts. Session-scoped voice status displays the resume time without blocking typed or screen requests. Mandarin uses `zh`. Audio received during a transcription cooldown is ignored; repeat the question after the cooldown. |
| Gemini language | Speech Language supplies canonical BCP-47 transcription hints. It does not enforce the output language. |
| Mistral errors | Billing/spending limits, activation/hold states, invalid model and backend-capacity codes receive distinct sanitized recovery advice. Permanent denials do not retry. Models remain explicitly selected. |
| Validation | Undefined-variable linting runs alongside syntax checks. CI installs the locked lint dependencies before source validation. |

## Current API references

Official documents were checked on December 2, 2026:

- [Google AudioTranscriptionConfig](https://googleapis.github.io/js-genai/release_docs/interfaces/types.AudioTranscriptionConfig.html): `languageCodes` are optional language hints; omitted hints use automatic detection.
- [Groq rate limits](https://console.groq.com/docs/rate-limits): `Retry-After` is in seconds.
- [Groq speech to text](https://console.groq.com/docs/speech-to-text): language hints use ISO-639-1; short requests have a 10-second minimum billed duration. Buffering remains a latency/cost choice.
- [Mistral error glossary](https://docs.mistral.ai/resources/error-glossary): codes 2309–2314 cover spending/no-API-budget cases; 2305–2307 cover account access; 1500 identifies invalid models; 3505/3801 can identify backend capacity.
- [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage): async availability/encryption APIs remain in use; packaged Windows does not write new plaintext keys.

## Dependency remediation

The lockfile refresh retains Electron 45.5.0, GenAI 3.6.1 and Marked 18.3.0. Compatible updates include electron-builder 26.18.1, cross-spawn 7.1.2 and ws 8.23.1. Scoped overrides select minimatch 11.0.10 for affected modern callers and tar 8.0.2; legacy callable minimatch versions are unaffected. Both patched packages support the repository's Node 22+ floor. Overrides should be removed when upstream build dependencies adopt fixed versions.

## Validation boundaries

Run `npm run check`, `npm test` and `npm audit`. SDK wire tests use the installed SDK against loopback; provider failures and storage/device boundaries use controlled fixtures. These tests do not certify live account quotas or physical Windows capture, GPU compatibility, or 1h/4h/8h acceptance. Existing physical acceptance records remain unchanged.

Token budgets, speech buffering, custom vocabulary and screenshot-based Practice/Review expansion are outside this defect-focused update.
