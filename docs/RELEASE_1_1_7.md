# ContextHalo 1.1.7 for Windows x64

## What changed

- Waiting for a screen or message answer shows an elapsed clock. Press Escape to cancel while the assistant is focused. A dialog gets Escape first. If both requests are active, the screen cancels first. The draft stays available.
- Session details separate the main process queue, dispatch and first text from the renderer’s first answer update and successful History write. The display measurement ends when answer content enters the UI. It cannot measure the monitor’s physical refresh. Local and Groq voice turns can show an estimated speech-end delay. Live microphone timing and reviewed speech that requires manual approval are separate.
- Gemini HTTP detects a stalled response start after 25 seconds and a gap in answer progress after 20 seconds. A stalled request is never replayed automatically. A missing model pauses that route for a minute. A transient 503 keeps the existing bounded recovery behavior.
- Mistral respects model and account request limits from response headers. Text and screenshots share capacity. Long waits return control to the user with a retry time. A 429 stops automatic retries.
- FreeAI keeps reasoning available for short arithmetic and code tracing. Instant and Balanced still prefer direct answers for routine questions. Screens use Coding in every mode. Guard-off output fields stay uncapped by the app.
- Short English Whisper Base and Small turns in Instant use tuned encoder contexts. Longer turns reset to full context. Parakeet converts aligned audio directly inside its worker. Home retains the selected model.
- Follow-ups scan recent eligible turns from newest to oldest. Prompts clarify missing facts, technical explanations and explicit JSON formats.
- The general Windows benchmark respects Usage Guard before credential handoff and checks individual tasks at dispatch. The standalone Node script still uses only its supplied environment and has no Windows preferences. Scoring distinguishes valid JSON, matching expected values, exact schema and literal format. Empty or malformed streams cannot pass as completed answers.

## Validation scope

Offline tests use simulated provider responses. A Linux speech replay used five synthetic English voices asking the same short technical question. Instant Base, Small and Parakeet each recognized the key phrase in four of five cases. A difficult voice remained unreliable. Results do not predict real interview accuracy. The previous Windows provider audit used 1.1.6. No new cloud benchmark was run for this patch.

Before promotion, verify the packaged Windows candidate, capture exclusion with an independent receiver, actual audio devices, mixed-DPI displays and end-to-end latency on the target hardware. Test a synthetic image and follow-up during active voice, cancel an answer, reopen History and check that a late response cannot replace a newer turn. Keep real account testing separate from ordinary CI.

See [model access and limits](MODEL_LIMITS.md). Existing saved settings and model choices are retained.
