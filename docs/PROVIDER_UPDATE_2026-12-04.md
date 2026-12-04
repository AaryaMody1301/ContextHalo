# Provider update — 4 December 2026

## Behavior

- Fresh voice reconnects restore bounded local history inside the setup instruction as background context, without sending a synthetic user turn. The published SDK 3.7 CommonJS converter silently drops `historyConfig`; a loopback WebSocket regression checks the actual setup payload and ensures restoration does not trigger an answer. Safe server resumption still avoids duplicate replay.
- Optional account-listed previews include Gemini 3.1 Flash Live for voice/text/screens and Gemini 2.5 Native Audio December 2025 for voice/text. The latter needs a separate screen model, caps output at 8192 tokens and has an announced 31 March 2027 shutdown. No older model is inferred solely from its quota display name.

- General Live choices for voice, typed questions and screens are Gemini 4 Live, Gemini 3.8 Live and Gemini 3.8 Live Extended Thinking. Extended Thinking uses low reasoning and completes at `IDLE`, retaining intermediate utterances. Translate accepts audio for translation; Transcribe produces incoming-speech transcripts, so neither is offered for general answers/screens. Older quota rows are not treated as proof of current access.

- Gemini 4 Live is the default for new voice/text configurations, using fast/default thinking mode. Screens follow text by default. Saved explicit selections remain unchanged; a one-click preset atomically selects Live for all three. These defaults follow the requested preference for Live request allowances, not a synthetic model-quality ranking.
- The Gemini screen model is independent of the text model (HTTP or Live). Existing installs inherit the text model (`same-as-text`), preserving the current default.
- Selecting a compatible Live model for typed questions or screens creates a fresh connection per analysis. Screens use one ordered `sendClientContent` turn containing the exact JPEG and bounded question context. Typed requests prefill bounded user/model history with `turnComplete: false`, then submit the current question with `turnComplete: true`; This client-content-only path does not enable `initialHistoryInClientContent`, which suppresses the initial generation when seeding history before realtime streaming. HTTP thought signatures are never replayed over Live. Voice, typed requests and screen requests keep separate ownership. There is no automatic provider/model fallback.
- Live typed/screen responses use `AUDIO` plus output transcription. Audio is not played, but paid audio generation is still billable. Transcripts are not a guarantee of exact code, equations or Markdown. Keep HTTP models available for those tasks.
- Each typed/screen connection closes on success, error, cancellation or its bounded deadline. Closing the app/session invalidates callbacks. A pre-answer transient error can retry within the existing budget; partial answers are not automatically replayed or saved as complete.
- Live screen requests preserve response mode, session instructions, recent question context, consent-gated clipboard/knowledge, Search selection and ephemeral grounding. Successful screen history records the actual model and effective question; images and audio are not written to history.
- Audio Off starts Gemini text/screens without a voice connection and captures video without requesting microphone or system audio. Missing audio no longer discards a working screen stream; the app reports the degradation explicitly.
- Every provider's screen IPC path requires canonical base64 JPEG, bounded header dimensions before native allocation, successful Electron image decoding and bounded decoded dimensions. Capture still limits full-screen width to 2048, regions to 2560, height to 4096 and area to eight million pixels.
- Argon is marked deprecated with its 15 December 2026 Carbon redirect. Saved choices are not rewritten.
- `@google/genai` is pinned to 3.7.0 with updated lockfile and third-party provenance.
- Mistral Large 4 (`mistral-large-4-0`) is an optional, higher-cost model. It uses supported `low` reasoning and an 8192-token budget shared by reasoning and visible output; Small 4 remains `none`. Ministral defaults are unchanged.
- Groq defaults remain supported. The verified local CPU/Vulkan llama.cpp b12774 and Whisper b5907 artifacts remain pinned; stable releases still link those builds. New llama.cpp nightlies require separate hardware evaluation.

## Quotas and limitations

“Unlimited” Live RPM/RPD does not mean unlimited tokens, free paid-tier usage or unlimited capacity. The current free Gemini 4 Live allowance is 65,000 input tokens/minute; account limits can change. Voice, typed and screen connections using the same model share project/model quotas. Search has its own allowance. Keeping connections separate does not multiply quota.

This update adds manual screenshot analysis, not continuous screen sharing or proactive video. Fresh screen connections deliberately avoid retaining previous images or resuming cancelled answers. Consequently, they have setup overhead and do not inherit the voice server's hidden context; relevant bounded transcript/session context is sent explicitly instead.

## Verification boundaries

Automated coverage includes the installed Google SDK against a loopback WebSocket, ordered image/question serialization, independent text/voice/screen choices, output transcription, thought/audio exclusion, request IDs and token metrics, cancellation during setup and generation, late responses, session close, deadlines, transient retry, partial failure, empty output, JPEG boundaries and Mistral reasoning budgets. Existing regression suites remain required.

The Windows workflow also runs the real sandboxed Electron renderer and portable EXE at its configured scale matrix. Its smoke checks exercise the screen model picker, persisted independent settings and actual Electron JPEG decoding. These checks do not substitute for live-account small-text/code accuracy, latency, billing, physical microphone/loopback, multi-monitor or long-duration hardware acceptance. No account-quality benchmark is claimed.

## Official references

- [Gemini 4 Live model and migration](https://aistudio.google.com/docs/models/gemini-4-live)
- [Live modalities, transcription and media resolution](https://aistudio.google.com/docs/live-api/capabilities)
- [Ordered client content and realtime ordering](https://aistudio.google.com/api-reference/live)
- [Live session management](https://aistudio.google.com/docs/live-api/session-management)
- [Gemini rate limits](https://aistudio.google.com/docs/rate-limits#gemini-4-live)
- [Google model deprecations](https://aistudio.google.com/docs/deprecations)
- [Google JavaScript SDK 3.7.0](https://github.com/googleapis/js-genai/releases/tag/v3.7.0)
- [Groq current models](https://console.groq.com/docs/models)
- [Mistral Large 4](https://docs.mistral.ai/models/mistral-large-4-0)
- [Mistral Large 4 reasoning levels](https://docs.mistral.ai/inference/conversations/reasoning#mistral-large-4-reasoning-effort)
- [llama.cpp stable release](https://github.com/ggml-org/llama.cpp/releases/tag/v1.1.0)
- [Whisper stable release](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6)

Current follow-up references: [Live translation](https://aistudio.google.com/docs/live-api/live-translate), [Live transcription](https://aistudio.google.com/docs/live-api/live-transcribe), [Extended Thinking model](https://aistudio.google.com/docs/models/gemini-3.8-live-extended-thinking).

Preview references: [3.1 Flash Live](https://aistudio.google.com/docs/models/gemini-3.1-flash-live-preview), [2.5 Native Audio](https://aistudio.google.com/docs/models/gemini-2.5-flash-native-audio-preview-12-2025), and [deprecation schedule](https://aistudio.google.com/docs/deprecations).

## Follow-up audit fixes

- Preserve currently supported 3.1 Live and December 2025 Native Audio selections during migration. Reject Native Audio with `same-as-text` screens, and allow a valid field change while another unchanged saved field needs repair. Model controls stay disabled during initialization and active sessions, and save errors retain the actionable reason.
- Local requests run the active model's tokenizer after knowledge/session context composition. Trim older history and optional appended context, preserve the exact current question and required system instruction, reserve framing/image space and cap interactive output at 768 tokens. Oversized required input is rejected with a clear message. Vision embedding size is model-dependent; the runner remains authoritative.
- Pin CPU/Vulkan llama.cpp to official b12977, the Windows build linked by stable v1.1.1, with upstream SHA-256 values and full commit provenance. Windows physical CPU/Vulkan acceptance remains pending.
- Upgrade the active ASAR packager to 4.3.4 and its glob dependency to patched 14.0.6. A local CommonJS package/extract roundtrip passed. Eight moderate audit entries remain in the legacy optional installer dependency chain; production dependencies have no reported vulnerabilities. Do not force a modern glob API into old callback consumers. Packaging lifecycle scripts reject brace-containing build paths to avoid the reported advisory trigger while awaiting a compatible upstream fix.
- Publish complete draft releases before finalizing them so immutable release policy can be enabled. Apply the existing repository protection policy after this explicitly authorized merge without waiting for CI. Physical QA evidence is not inferred from unit or build success.
