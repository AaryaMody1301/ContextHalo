# ContextHalo

Runtime status and source map: [September 23 final repair](docs/FINAL_RUNTIME_REPAIR_2026-09-23.md). This is not a claim that physical Windows/provider acceptance or repository Administration gates have passed.

ContextHalo is an open-source, context-aware AI desktop assistant for Windows. It combines screen context, Windows system audio, microphone input, typed prompts, and local or cloud AI models to provide real-time assistance for meetings, presentations, development workflows, research, and general productivity.

> **Supported platform:** Windows 10/11 x64.

**Project links:** [Latest release](https://github.com/AaryaMody1301/ContextHalo/releases/latest) · [Report a bug](https://github.com/AaryaMody1301/ContextHalo/issues/new/choose) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Features

- Gemini Live, Groq, FreeAI with local or Groq speech, Mistral text/screenshots, and optional fully local AI
- Low-latency Windows system-audio loopback and microphone capture
- Protected Windows Live HUD with always-on-top, click-through, taskbar hiding, and capture protection
- Adjustable HUD background opacity with opaque text and controls
- Live transcript context across Gemini, Groq Whisper, local Whisper and Parakeet
- Instant, Balanced, and Detailed response modes plus Important/Decision/Action/Question markers
- Multi-monitor/window capture selection, protected region analysis, and explicit copied-text context
- Session Packs for goals, notes, and reusable session context
- Local Knowledge Library with dependency-free search across text, code, logs, and structured files. Search results can open the matching excerpt and line range in the imported copy.
- Offline Practice Lab with scored SQL, Python, and data engineering questions, plus fill-in-the-blank exercises and free-text self-review from local sources or saved sessions
- Session Review for topics, decisions, actions, questions, markers, and follow-up practice
- Conversation and screen-analysis history stored locally
- Windows DPAPI-backed API-key protection through Electron safeStorage
- Production portable builds use electron-builder with hardened Electron fuses, ASAR integrity validation, embedded release provenance, and a notification-only official-release update check

The app window stays out of the taskbar from launch, including Home, Settings, History, and after a live session ends. Use the notification-area icon or the configured hide/show shortcut (default: Ctrl + backslash) to restore it. If the tray cannot initialize, the existing taskbar recovery remains available. Hiding the window does not stop an active session.

## Check an answer against the library

For ordinary typed questions and screen requests, the app can provide matching excerpts from enabled documents. Local AI searches locally. Hosted providers receive excerpts only with cloud knowledge sharing enabled. FreeAI also requires its own sharing switch. A short follow-up may use the prior question or session goal. Search is lexical and can miss paraphrases.

Open **Cited [S1]** beneath the answer to check the passage and original line numbers. **Provided** means the model received that passage without citing its number. The numbers restart on every answer. An unfamiliar number triggers a warning. Check that the passage supports the claim. Only enabled, unchanged imported copies can reopen. Updating the original file outside the app does not update its imported copy.

**Session Review** can reopen recent answers with local references. Google Search grounding metadata stays transient. Open **Preview Markdown export** to edit marked decisions, actions, questions and important moments. You can include recent saved screen answers. The preview masks common credentials and emails, but can miss personal details. Check it before saving. Deleting a session leaves any downloaded Markdown files in place.

## Limit API usage

Enable **Limit cloud usage** under **API usage** on Home before starting a session. This optional setting blocks Mistral, Google Search and Gemini selections outside Gemini 4 Live, 3.8 Flash and 4 Hydrogen. It leaves selected models unchanged. Gemini usage is still metered by Google.

With **Limit cloud usage** off, FreeAI chooses the output limit for screenshots, typed questions, speech transcripts and approved OCR text. Instant, Balanced and Detailed change the instructions for the answer. With the guard on, ContextHalo asks for at most 1,024 output tokens, including reasoning. The app imposes no Groq request counter on FreeAI. Even an account showing unlimited daily usage can encounter temporary throttling.

For Groq, guarded requests allow the supported GPT-OSS models for text, Qwen 3.8 27B for text and images, and Whisper Large V3 or Turbo for transcription. Per model, the app allows up to 10 requests per minute, 100 per day, 3 images per minute and 30 minutes of audio per hour or 2 hours per day. Audio rounds up to whole seconds with a 10-second minimum. Attempts count even on failure. Automatic Groq transport retries are disabled. Rolling counts apply across sessions while enabled and reset when the app exits. Open **Session details** to see the remaining local allowance and next credit for each used limit. Groq’s own last reported limits appear separately.

These controls cannot guarantee a free account or prevent all charges. For zero cloud requests during use, install local models and use Local AI with Offline enabled.

## Ask about a specific area

In an active session with a display source, choose **Preview area**, draw a region and check the frozen preview. Type or edit your question. Drag over private details to cover them in black. For keyboard masking, focus the image, use the arrow keys and press Space at each corner. Hold Shift to move faster. **Reset masks** restores the crop. Escape discards it and keeps the draft.

**Send to** the displayed provider sends one masked crop and the question. Optionally use **Find source** to search enabled library documents locally, inspect the exact passage and attach one excerpt. Hosted requests require cloud knowledge sharing to be on. Editing the question clears the attachment. No other library excerpts, transcript, earlier turns, custom profile, session pack, clipboard or Google Search are included. History stores text and any local source reference without the image. Previewing does not pause an existing audio session. Use **Ask about my screen** from Home for audio off.

Previews expire after two minutes and are cleared when capture changes. After a failed send, Retry requires a fresh selection. **Send screen now**, its shortcut and the Tools action **Send region now** still send immediately with the usual session context. Verify the receiver's view separately before sharing sensitive content.

## Before a meeting

Choose **Business Meeting** on Home. Under **Settings → Audio Input → Audio Mode**, select **Speaker Only (Interviewer)** for the remote participants or **Both Speaker and Microphone** for both sides. Use headphones for mixed audio. Return to Home and choose **Start Session**. On Home, **Test audio locally** checks the selected inputs for four seconds without starting a provider session. Windows briefly opens display capture for speaker audio and drops the video track immediately. Speak or play a sound to verify the signal. **Quiet** means frames are arriving. **No frames** means the input has stopped delivering audio.

**Session details** shows each channel. If all enabled audio inputs stall, the app attempts automatic recovery once. A single stalled channel in a mixed session leaves the other running. **Pause capture** stops new audio and screen capture and discards the preview. Typed messages still work. Requests already sent can finish. **Resume capture** reconnects the inputs. Mistral supports text and screen requests only.

**Ask about my screen** starts a separate General assistant session with audio off. It leaves the saved audio mode and profile unchanged, including after capture recovery. If an earlier build saved Audio Off, choose the preferred input manually. Hiding the window leaves capture running. Use End to stop capture. Verify what a second device sees before sharing any sensitive material.

## Requirements

- Windows 10 or Windows 11 x64
- Node.js 22.16+ (Node.js 24 LTS recommended) and npm 10+ for development
- A Gemini, Groq, FreeAI or Mistral API key, or Local AI models depending on the selected provider
- Screen/audio permissions required by Windows

## Quick start

```bash
npm ci
npm start
```

Build the portable Windows executable:

```bash
npm run build:portable
```

## Updates

ContextHalo currently ships as a portable Windows executable. Packaged releases check the fixed official GitHub Releases feed and show **Update available** only after the release tag, immutable commit, expected executable/checksum assets, sizes, and SHA-256 metadata pass validation. Selecting the notice opens the official release page in the system browser.

The portable app does not silently download, replace, or execute an update. Replace the executable manually after verifying the release/checksum. Release builds embed the exact portable SemVer (for example, `0.8.0-portable.372` for tag `v0.8.0-portable.372`) and the source commit used to build them. A future installer-based auto-update channel requires a signed Windows distribution identity and separate validation before it can replace this portable/manual path.

The Windows workflow records the tested portable EXE and checksum file in `release-candidate.json` after all four packaged smoke runs pass. **1.1.7 requires explicit promotion** after the main build passes source, packaging and protected capture checks. The automatic promotion exception applied to the 1.1.5 to 1.1.6 transition. The workflow attests the tested artifact, publishes it and verifies the downloaded files. PR builds only test. Later pushes at the same version skip publication.

For manual promotion of a qualified build, run the [Windows workflow](https://github.com/AaryaMody1301/ContextHalo/actions/workflows/build-windows.yml) on the same `main` commit, enable **publish** and supply its successful **candidate_run_id**. Other 1.x transitions remain manual. The [physical acceptance protocol](docs/PHASE_9_REAL_WORLD_ACCEPTANCE_2026-09-22.md) and repository governance checks remain separate from automated validation.

Release artifacts receive GitHub artifact provenance attestations. With the GitHub CLI installed, a downloaded executable can be checked against this repository with:

```bash
gh attestation verify ContextHalo-Windows-x64.exe --repo AaryaMody1301/ContextHalo
```

The repository's Phase 8 governance policy additionally requires pull requests, the source, Windows build and protected capture checks, resolved review threads, no force-pushes/deletions on `main`, and immutable releases. Signed-commit enforcement is intentionally deferred until the PR head-commit path itself produces verified signatures, so the rule cannot deadlock normal merges. The machine-readable target policy is in [`docs/PHASE_8_REPOSITORY_GOVERNANCE.json`](docs/PHASE_8_REPOSITORY_GOVERNANCE.json).

## Validation

```bash
npm run check
npm test
```

`npm run check` validates JavaScript syntax and undefined variables. The [December 2 review follow-up](docs/REVIEW_FIXES_2026-12-02.md) records the latest reliability and API contract fixes.

CI also launches the real Electron renderer in sandboxed mode before packaging and verifying the portable Windows executable. It exercises sending, draft recovery, mixed response routing, HTML sanitization, navigation, persistence, knowledge retrieval, practice, and review. Provider responses in these UI checks are mocked; live API calls, Windows capture devices and downloaded native-model inference still require the acceptance checks in [the reliability audit](docs/RELIABILITY_AUDIT.md).

For physical long-session validation, start the packaged EXE with `--reliability-acceptance` and set `CONTEXTHALO_ACCEPTANCE_DIR`. This opt-in mode records resource/lifecycle metadata only and creates 1h/4h/8h checkpoints; it does not record prompts, transcripts, audio, screenshots, keys, file paths, or model responses. Summarize a completed run with `node scripts/reliability-acceptance-report.js <evidence-dir> --minimum-hours=1|4|8`. See [the Phase 9 acceptance protocol](docs/PHASE_9_REAL_WORLD_ACCEPTANCE_2026-09-22.md).

## Provider modes

Fresh installations select Groq. Existing saved provider selections are preserved; a failed request never switches providers automatically.

### Gemini API

Uses Gemini Live for real-time audio, typed questions and screen analysis. New installs select `gemini-4-live` for voice and text, with screens following the text selection. Existing saved choices are preserved. Choose **Use Live for voice, text and screens** in Gemini setup to switch all three together; individual model pickers remain available.

The current compatible general Live models are `gemini-4-live` (fast/default mode), `gemini-3.8-live` (fixed interleaved thinking), and `gemini-3.8-live-extended-thinking` (low background reasoning). All three support voice, typed questions and screenshots when listed for your key. Extended Thinking updates remain one answer until the interaction is idle. Translate and Transcribe models are specialized audio services and cannot replace general question answering or screenshot analysis. Account-listed older previews remain optional: Gemini 3.1 Flash Live supports voice/text/screens; Gemini 2.5 Native Audio December 2025 supports voice/text with a separate screen model and shuts down on 31 March 2027. A quota row alone does not establish current model availability. [Live capabilities](https://aistudio.google.com/docs/live-api/capabilities) · [Live thinking](https://aistudio.google.com/docs/live-api/thinking)

Each typed or screen request uses a fresh connection independently of voice, with ordered user/model history or a single image/question turn. Typed questions retain recent transcript, conversation, session-pack, knowledge and screen-analysis context. The visible answer is an output-audio transcript; optional HTTP text models remain available for exact code, equations or formatting. Live request counts may be unlimited, but token limits still apply. Voice, text and screens using the same model share project/model quotas; separate connections do not multiply allowance. Paid output audio is billable even when silent. Select **Audio Off (Text and Screenshots)** in Settings to avoid microphone/system audio and the voice connection. [Rate limits](https://aistudio.google.com/docs/rate-limits#gemini-4-live)

Gemini Live waits for 1.6 seconds of silence in Balanced or Detailed mode. Start in Instant mode for a 1-second pause. Interrupted partial replies are excluded from completed conversation History. [Google’s speech detection guidance](https://aistudio.google.com/docs/live-api/capabilities#vad-quality-best-practices)

Optional HTTP models include Gemini 3.8 Flash and Gemini 4 Hydrogen for typed questions and screenshots. Carbon and Neon require paid access. Saved Argon selections are retained with a warning: Google redirects Argon to Carbon from 15 December 2026. Eligible projects can also select the legacy `gemini-2.5-flash-lite`. The model picker uses the catalog returned for your key. [Gemini models](https://aistudio.google.com/docs/models) · [Gemini pricing](https://aistudio.google.com/docs/pricing)

### Groq API

Uses Whisper for transcription, GPT-OSS for text reasoning, and Qwen vision for screenshots.

The default text, vision, and transcription models are `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, and `whisper-large-v3-turbo`. Muse Spark Open also accepts screenshots for accounts with preview access. Rate limits depend on the account and model. [Groq models](https://console.groq.com/docs/models) · [Muse Spark Open](https://console.groq.com/docs/model/meta-models/muse-spark-open) · [Groq rate limits](https://console.groq.com/docs/rate-limits)

Groq waits for 1.6 seconds of silence before transcribing, or 1 second when started in Instant mode. Speech that resumes during a pending reply cancels that work and retains the full question for the next attempt. Audio is bounded to two minutes per question. Longer input asks for a shorter question. Transcription uses Whisper’s segment metadata to suppress low-confidence non-speech. [Groq transcription metadata](https://console.groq.com/docs/speech-to-text)

### Local AI

Uses llama.cpp with downloadable GGUF models and either Whisper or Parakeet for speech. No cloud API key is required.

For Local AI or FreeAI with **On this PC**, choose **On-device speech model** on Home. Whisper Tiny is the default. **Parakeet v3** recognizes 25 languages on CPU and detects the spoken language automatically. Its first online voice session downloads 672 MB of checksum-verified files. Allow roughly 1 GB of extra RAM while it runs. Starting without audio skips speech setup. See [local model comparisons](docs/PERFORMANCE_1_1_6.md).

Setup verifies both the language model and its matching vision projector before starting. Interrupted setup retains its immutable model revision and verified cached files for retry. A stalled download fails after 30 seconds without data; startup errors identify the failing stage. Vulkan startup can fall back to the verified CPU runner with the same model.

Enable **Offline** in Home after selecting Local AI to use cached runners and models. While Offline is active, ContextHalo pauses hosted connections, model discovery, and release checks. If files are missing or fail verification, turn Offline off and select **Start Session** to prepare the downloads. Choose **CPU only** to use the CPU runner, or **Automatic** to prefer Vulkan and allow CPU fallback. Session details reports the selected runner and any GPU layers reported at startup.

Native servers bind to loopback. The language-model server requires a fresh session key held by the main process, and Whisper routes use a fresh unguessable session prefix. Neither is returned to the renderer or saved as a provider credential.

### FreeAI

[1.1.7 reliability changes](docs/RELEASE_1_1_7.md) · [1.1.6 speed and speech changes](docs/RELEASE_1_1_6.md) · [1.1.5 FreeAI screen fix](docs/RELEASE_1_1_5.md) · [1.1.4 workspace changes](docs/RELEASE_1_1_4.md) · [1.1.3 maintenance notes](docs/RELEASE_1_1_3.md) · [1.1.2 notes](docs/RELEASE_1_1_2.md) · [Model compatibility, latency and limits](docs/MODEL_LIMITS.md)

Choose **FreeAI** on Home, add a key from [FreeAI Settings](https://www.freeai.com/settings/api) and choose a transcription option. Existing keys for other providers remain separate. The Windows portable app stores keys using Electron safe storage.

- **On this PC** keeps audio local with Whisper or Parakeet. Only the selected speech model and its runtime are needed. FreeAI receives the transcript for answers unless you hold it for review.
- **Groq Whisper** sends speech clips to Groq with the saved Groq key and transcription model. Select Groq API to configure these, then return to FreeAI. Groq only transcribes. Both cloud steps make one attempt each.
- **Ask about my screen** starts without speech, a Groq key or native downloads. **Preview area** lets you review and mask the selected image before sending it.

Use **Instant** for shorter pauses. In Instant and Balanced, short questions to Chat or Coding ask for a direct reply. For complex questions use **Reasoning** or **Detailed**. Screenshots always keep the provider’s default reasoning behavior.

**Answer routing** defaults to Coding (`auto/coding:free`). Pick a fixed Chat or Reasoning route, or opt into **Smart**. Smart uses local programming cues and the latest successful topic for short follow-ups to choose Coding or Chat. In Smart, start one typed question with `/code`, `/chat` or `/reason` to choose that route. Spoken commands stay text. Classification uses no extra requests. The HUD shows the route requested and the model identifier FreeAI reports, which may be missing or repeat the route. Upstream models and response times can vary.

**Analyze Screen** is available in every FreeAI answer mode. Screenshots and masked image crops use `auto/coding:free` without changing the text or speech selection. The old separate vision selection is ignored. **Check Coding limits** optionally requests the [catalog](https://www.freeai.com/openapi.json) using your saved key. A fresh compatible listing can lower the guarded screenshot cap for up to six hours. With the guard off, the listing is informational. The check sends no image. Actual image support depends on the upstream route. A failed request never silently changes provider or resends the image.

If FreeAI reaches its output limit before showing text, open **Session details**. When FreeAI reports a reasoning count, the output figure includes those tokens. Complex questions can use most of the budget before the first word appears. For a smaller answer, ask for the result alone. If **Limit cloud usage** is on, turning it off before the next session removes the app’s token cap. FreeAI and its upstream models can still stop a request.

**Preview area → Read text on this PC** runs Windows OCR on the masked crop. Review and edit the text, then send only the text and question to FreeAI. No image, source attachment, previous turns or session notes accompany that request. Requires Windows PowerShell and an installed Windows OCR language. Extraction errors keep the image local.

Enable **Review speech** to edit or discard each transcript before sending. The first pending phrase stays in the HUD. New transcription submissions pause until you send or discard it. If sending fails, **Review speech** brings you back to the editable text. Only **Send to FreeAI** submits it again. Groq still receives audio first if selected. Submitted speech follows the text routing and context settings.

For a separate opt-in compatibility check, launch the EXE with `--provider-benchmark --freeai-only`. This uses the saved FreeAI key and up to four synthetic inferences, three typed cases for Chat, Coding and Reasoning plus one synthetic invoice image on Coding. It uses the same **Limit cloud usage** setting and skips catalog discovery. Access or quota failures stop the run. Reports in the app’s benchmarks directory include timing, fixture correctness, available token counts and model IDs. They omit FreeAI answer bodies. Never run a live benchmark without account approval.

FreeAI [documents a limit of two active tasks](https://www.freeai.com/docs/errors) across the account. ContextHalo serializes voice and text, with one separate screen request. A task limit or HTTP 429 pauses FreeAI requests until the indicated time, or for 30 seconds if there is no delay. Speech captured during the pause is discarded. Repeat your question when the pause ends. A Groq transcription limit alone leaves text and screenshots available.

For FreeAI screenshot failures, open **Resolve issue → Request diagnostics**. Check how many screen answers completed in the session, whether the stream opened and any provider code or reason. FreeAI can send an error after an HTTP 200 response. A temporary server error with a retry delay pauses requests across voice, text and screen. When the wait ends, check the capture source before making a new request. No screenshot is retried automatically. For a capability mismatch, use **Preview area** to review local OCR text or choose a vision provider. Include only the diagnostic category, status and code in bug reports.

Interrupted replies stay marked **Incomplete**. The **Copy response** button is disabled for these fragments. Only completed answers enter History and follow-up context. Retry a typed question from **Session details** or review a fresh crop before sending again.

Text and speech prompts may include the last three exchanges and a recent screen answer. Follow-ups do not send the previous image again. The **Share custom instructions and session notes with FreeAI** switch is off by default. Turning it on permits the session title, goal, notes and custom instructions, plus library and clipboard context only when their separate switches are enabled. Reviewed crops still use only the question, masked image and any expressly attached source.

FreeAI routes requests to upstream providers whose data policies vary. Avoid sensitive inputs and check the [API documentation](https://www.freeai.com/docs) and [privacy policy](https://www.freeai.com/privacy) before use.

### Mistral API

Uses your explicitly selected pinned model for streamed text and JPEG screenshot answers: Ministral 3 8B (`ministral-8b-2512`, recommended for new installs), Ministral 3 14B (`ministral-14b-2512`), Ministral 3 3B (`ministral-3b-2512`), Mistral Small 4 (`mistral-small-2603`, reasoning off), or Mistral Large 4 (`mistral-large-4-0`, low reasoning, higher cost and an 8,192-token output budget). Existing installs retain Small 4 until you explicitly change it in Home. End the session before changing models; access failures never switch models automatically. Add a Studio API key and explicitly select Mistral. This mode captures the selected screen without microphone or system audio; saved audio preferences remain available for the other providers. Google Search is unavailable in this mode.

Mistral API access depends on your organization’s plan and included usage. Check the current eligibility guidance before configuring a key. A billing rejection (HTTP 402) and a confirmed zero request limit stop automatic retries. Requests are paced across text and screenshots at 2.2 seconds or more for Ministral 14B and one second or more for the other choices. See [Mistral usage and limits](https://docs.mistral.ai/admin/billing-usage/usage-limits/) and [October live validation](docs/MISTRAL_FREE_MODEL_VALIDATION_2026-10-13.md).

Use a Studio API key from a workspace with API access. On HTTP 402, Session details identifies the spending limit, exhausted API budget, payment failure or depleted wallet when Mistral supplies a recognized code. Check the corresponding allowance in Mistral Admin. [Mistral API key setup](https://docs.mistral.ai/getting-started/quickstarts/studio/activate-and-generate-api-key) · [Mistral error codes](https://docs.mistral.ai/resources/error-glossary) · [429 troubleshooting](docs/MISTRAL_429_DIAGNOSIS_2026-10-13.md)

Text and screen failures show their sanitized explanation directly in Session details, including the model, known HTTP status and retry availability.

Gemini, Groq, FreeAI and Mistral screen requests include bounded recent question context from the current session when available. Speech context expires after two minutes. The selected image remains the primary evidence, and missing questions or unreadable details prompt clarification.

For Gemini typed requests, Groq, FreeAI, Mistral and Local AI, a related follow-up can use the latest screen answer for up to two minutes. ContextHalo sends bounded answer text without the original pixels. Choose **Clear** in the session, change topics or end the session to stop reusing that answer and its related turns. A new screen result replaces the old one. Google Search answers are excluded. This rule governs future requests made by the app. It leaves saved History and requests already sent unchanged.

Choose the response style on Home before starting. The session uses that style for voice and typed requests. End the session to change it. Text appears as soon as available. Each request updates independently while the answer streams.

### Using the answer workspace

The profile sets one shortcut button for the session. Interview and Presentation use **Shorter**, Business Meeting uses **Recap**, Sales Call uses **Questions**, Negotiation uses **Decisions**, and General assistant and Exam Assistant use **Explain**. The screen-only start uses General assistant. **Tools → Actions** has the full list.

**Shorter** and **Explain** use the selected eligible answer. Additional instructions work, for example `/shorter keep both dates`. Recent completed answers with a request ID are eligible within the same session. Screen evidence and its follow-ups still expire together. An unavailable answer requires another selection. Search-grounded answers are excluded.

**Pause capture** stops new screen and audio input. You can still type or copy a completed answer. Resuming does not submit a request. After changing displays, scale or capture sessions, select and review a fresh area before retrying. **Message details** and **Screen details** identify independent failures. Editing a failed question changes what **Send** submits.

### Request composition

Groq, Mistral, and Local AI chat requests pass through [one request composer](src/utils/providerRequestMain.js). It matches the known endpoint, reads the original message structure to detect image attachments, and adds knowledge, the session pack, and response style in that order. It then applies the selected provider's message format and token settings. Hosted knowledge and clipboard each require opt-in. Knowledge uses terms from the current request or the Session Pack to select excerpts. Requests with added context reject redirects.

Gemini builds Live and HTTP requests through its SDK. The Windows transport applies request deadlines, cancellation, and retries after composition. Audio transcription keeps its provider-specific multipart format, and transcript events are bound to their original session.

## Security and privacy

- API credentials are never committed to the repository.
- On Windows, ContextHalo encrypts stored API credentials with Electron safeStorage / Windows DPAPI when available.
- Renderer sandboxing, context isolation, a restrictive CSP, and IPC channel allowlists are enabled.
- Network/provider operations use bounded timeouts and cancellation where applicable.
- Keep API keys, private recordings, sensitive screenshots, personal data, and access tokens out of issues, logs, and source files.
- See [SECURITY.md](SECURITY.md) for security reporting guidance.

Saved API keys are not returned to renderer code. Home shows credential-presence flags and accepts explicit key replacement/removal; provider initialization reads credentials in the main process.

See the [provider implementation recheck](docs/PROVIDER_DEEP_RECHECK_2026-10-12.md) for the plan comparison, current official API references, concurrency repairs, Windows verification and remaining live-account/device acceptance limits.

Transport logs are off by default. `CONTEXTHALO_DIAGNOSTICS=1` enables size-limited, metadata-only diagnostic logs; prompts, API keys, audio and full responses are not recorded by this logger. Local history remains user data and can be deleted through Settings.

ContextHalo has no application subscription requirement. Cloud providers may impose quotas, change access, or charge for usage; a model appearing in discovery does not guarantee free or unlimited requests. Screen requests are on demand only.

## API and reliability verification

See the [28 September screen recovery and API mapping audit](docs/API_SCREEN_RECOVERY_AUDIT_2026-09-28.md) for the Flash 3.8 investigation, streaming error repairs, thinking-token ceilings, and current Gemini/Groq/Local request mappings.

See [the dated API compatibility audit](docs/API_COMPATIBILITY_AUDIT.md) for verified endpoints, model contracts, source references, and the boundary between automated verification and live-account/device acceptance. A virtual 60-minute test exercises 36,000 audio chunks and six reconnect rotations; it is not a real one-hour provider or hardware test.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Keep changes focused and ensure the Windows validation workflow passes before merging.

## Credits and license

ContextHalo is a substantially modified and rebranded derivative of earlier GPL-3.0 work. See [CREDITS.md](CREDITS.md) for attribution and provenance.

Licensed under the [GNU General Public License v3.0](LICENSE).

### Transparency and Google Search recovery

HUD opacity changes the background only; text and controls remain solid. Drag the window edges/corners to resize, or focus the bottom-right resize handle and use Arrow keys (Shift for larger steps). Workspace fit/restore is application-owned; the transparent native window never enables native resize/maximize. Keep DevTools closed when evaluating desktop transparency.

Live and text/screen Search may have different effective states after recovery. Session details show both routes and the reason. A Search-enabled Live setup quota/1011 failure may receive one bounded same-model Search-off control; success keeps Live available without changing the saved preference or HTTP Search. An HTTP failure is never silently resent without Search: use **Retry request without Search** to opt out for the text/screen route. A generic quota error does not by itself identify a project/model quota.
