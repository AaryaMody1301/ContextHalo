# ContextHalo 1.1.6 for Windows x64

## Faster short answers

- For short typed questions and speech transcripts, **Instant** and **Balanced** ask FreeAI Chat and Coding for a direct reply. Smart keeps its usual route selection. Detailed, the Reasoning route, screenshots and recognized multi-step tasks keep the provider's normal reasoning behavior.
- **Limit cloud usage** still controls the output cap. With the guard off, ContextHalo sets no FreeAI output-token limit. Complex screenshots can still take longer or time out. A smaller crop can help.
- Streams can now display answers from providers that use carriage returns to separate events. A stalled error response no longer holds up a retry or a local health check.

## Speech on this PC

- To try **Parakeet v3**, select FreeAI with **On this PC**, or Local AI, and choose it under **On-device speech model**. The first voice session downloads about 672 MB. Allow about 1 GB of RAM for speech in addition to the rest of the app. The CPU model supports 25 languages. Whisper stays the default.
- **Instant** waits for one second of silence with local speech. Short English questions also use a faster Whisper Base setting. Choose Balanced if natural pauses split a question.
- Pausing capture discards unfinished local transcriptions. Answers already requested can finish. FreeAI receives text only for speech. Enable transcript review to approve or edit it before sending.

The portable Windows build includes a checksum file on GitHub. Automated packaging and capture checks do not establish physical microphone performance or invisibility to every screen-sharing client. Verify your setup before relying on it.
