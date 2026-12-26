# ContextHalo 1.1.2 for Windows x64

This maintenance patch focuses on follow-ups, screen context, speech and long sessions. It keeps existing provider and speech choices.

## Answers and screen context

- Short local prompts leave more room for your notes. Local AI checks simple additions and subtractions against the last numeric answer. Requests that explicitly ask for unknown facts get extra guidance for owners, dates and times. Small models can still get names, numbers and missing details wrong.
- A related follow-up can use the latest screen answer for up to two minutes. Choose **Clear** to stop using it immediately for future questions. Changing topics or ending the session also clears it. Related exchanges stay in History. The original pixels are never attached to a follow-up.
- The first text appears immediately. Each request flushes buffered text on a timer, including during pauses. Overlapping screen and text responses keep separate model labels.

## FreeAI

- **Analyze Screen** works from Smart, Chat, Coding and Reasoning. Each screenshot uses `auto/coding:free`. This replaces the separate image selector. Your choice for typed questions, speech and reviewed OCR text stays in effect.
- **Check Coding limits** is optional. It sends no screenshot and can lower the output budget when FreeAI lists a smaller limit. Actual service availability and upstream image support can vary.
- Smart recognizes more programming questions and follow-ups. Type `/chat`, `/code` or `/reason` before a question to choose a route once. Neither spoken text nor a failed answer triggers a second route.

## Speech, Home and History

- Home shows the selected models, response style, speech path and review setting before you start. Pick the response style between sessions so typed and spoken answers use the same setting.
- Local Whisper preserves audio across uneven packets. Both Whisper paths drop recognized non-speech labels and low-confidence silence before review or answer generation. Check transcripts when names or numbers matter.
- History saves recent transcript and marker changes alongside answer updates. The app recovers pending entries after an interruption and consolidates the session on clean shutdown. Keep any `.pending` files alongside the matching JSON when backing up an interrupted session.

## Windows verification

Use the checksum for the exact portable EXE. Managed Windows checks cover the packaged renderer and a controlled capture test. Verify sharing on a second device with the intended client, display and scale before relying on it. Physical device changes, endurance, provider access and third-party sharing require separate qualification. See the [acceptance procedure](PHASE_9_REAL_WORLD_ACCEPTANCE_2026-09-22.md).
