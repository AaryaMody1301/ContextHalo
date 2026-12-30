# ContextHalo 1.1.5 for Windows x64

## FreeAI answers

A complex screenshot could use all 2,048 Balanced output tokens on reasoning before showing a single word.

- **Limit cloud usage off** lets FreeAI set the output limit for screenshots, masked crops, typed questions, speech transcripts and reviewed OCR text. Instant, Balanced and Detailed still guide the style of the answer.
- **Limit cloud usage on** keeps the 1,024-token cap, including reasoning. A lower verified Coding limit still applies to screenshots.
- **Session details** shows how many output tokens went to reasoning when FreeAI reports that count. If a request stops before any text appears, the app explains the cutoff.

The optional FreeAI benchmark follows the same setting. Long answers can still reach provider limits or time out. The app sends a screenshot once per action and keeps incomplete answers out of History.
