# ContextHalo 1.1.1 for Windows x64

This maintenance update keeps your provider, routing and speech choices.

## Reviewed speech

- A failed submission returns you to the current transcript for review. Only **Send to FreeAI** submits the text again. Edits stay in place, discard clears the retry, and spoken text such as `/screen` stays text.
- New transcription submissions pause while the review is open. Typing remains available. Speech resumes with fresh audio after send or discard. When you choose Groq, it still receives the original audio for transcription before review.

## FreeAI answers and screens

- Smart follows the latest successful answer, including reviewed OCR, and handles coding follow-ups and topic changes more consistently. Coding remains the default.
- Home shows when a vision check expires. During a session, **Recheck selected vision model** refreshes the current choice without uploading an image or switching models. Start a new screen request when ready.
- Smaller advertised model output limits take precedence over response length settings. FreeAI gives more specific guidance for capacity errors and timeouts.

## Model selection and speed

- Home filters account catalogs by task and usage settings. Unsupported saved choices remain visible for correction. Groq blocks known incompatible models before sending text, images or speech.
- Start in **Instant** for a one-second end-of-speech pause with Gemini Live or Groq transcription. Balanced and Detailed keep 1.6 seconds to accommodate longer pauses. These are speech detection settings. Model and network latency come afterward.

## Performance and history

- Gemini, Groq, Mistral, FreeAI and Local AI show the first text immediately and batch subsequent updates for each request. Concurrent screen and text answers stay separate. Audio and screenshot encoding use the browser's native encoder where available.
- Audio capture reuses the current audio mode between frames and refreshes it when settings or capture change.
- History saves new turns in small atomic batches between full checkpoints. The app recovers unfinished batches on restart. Keep the entire History folder together when backing up a profile, including any `.pending` files.

Check screen exclusion from a separate receiver before relying on it in a meeting. Results vary by sharing client and display configuration.
