# Model compatibility and limits

Provider documentation reviewed 25 December 2026. FreeAI and local speech tested on 30 December 2026 for ContextHalo 1.1.6. The table describes supported tasks, published limits and app policy. Account permissions, availability and model retirement can change independently. A listing or simulated test cannot establish live access or latency.

## Choose for the task

| Provider and model | Typed answers | Screenshots | Voice path | Published or observed token limits |
|---|---|---|---|---|
| Gemini 4 Live, 3.8 Live, 3.8 Live Extended Thinking and 3.1 Flash Live Preview | Yes | Yes | Native Live | 131,072 input and 65,536 output |
| Gemini 2.5 Flash Native Audio Preview (December 2025) | Yes | Choose a separate screen model | Native Live | 131,072 input and 8,192 output |
| Gemini 4 Hydrogen, Neon, 3.8 Flash, 3.6 Flash, 3.5 Flash Lite, 3.1 Flash Lite and legacy 2.5 Flash Lite | Yes | Yes | Separate Live model | 1,048,576 input and 65,536 output |
| Gemini 4 Carbon | Yes | Yes | Separate Live model | 1,048,576 input and 32,768 output observed on one project |
| Groq GPT-OSS 20B and 120B | Yes | No | Whisper transcript | 131,072 context and 65,536 completion |
| Groq Qwen 3.8 27B | Yes | Yes | Whisper transcript | 131,072 context and 16,384 completion |
| Groq Muse Spark Open | Yes | Yes | Whisper transcript | Enterprise preview, 131,072 context and completion ceiling |
| Groq MiniMax M2.7 | Yes | No | Whisper transcript | Enterprise preview, 196,608 context and 131,072 completion ceiling |
| Groq Whisper Large V3 and V3 Turbo | No | No | Transcription only | Audio limits apply |
| Mistral Ministral 3B | Yes | Yes | Disabled | 131,072 context observed |
| Mistral Ministral 8B, 14B and Mistral Small 4 | Yes | Yes | Disabled | 262,144 context observed |
| Mistral Large 4 | Yes | Yes | Disabled | Absent from the tested account catalog. Check workspace access |
| FreeAI Auto Chat, Coding and Reasoning | Yes | Coding route in every answer mode | Local Whisper, Parakeet v3 or Groq Whisper transcript | 128,000 listed context on the Auto routes |
| Local AI | Yes | Requires the matching vision projector | Local Whisper or Parakeet v3 | Model and runtime dependent |

The 31 December 2026 Windows audit observed these account limits. A listed model can still return 404 or have zero allowance. The selected model’s catalog time and limits are available on Home when reported.

Gemini Live produces spoken-answer transcripts. For exact formatting, try a supported HTTP model. Carbon and Neon require paid access. Deprecated Gemini 4 Argon, 3.7 Flash and 3.5 Flash are omitted from current recommendations. Native Audio has a scheduled shutdown on 31 March 2027. Consult the provider before relying on a legacy choice.

Groq account catalogs may retain older Qwen 3.6 or Llama entries for eligible accounts. These are unavailable on some plans. ContextHalo does not infer image, speech or text capability from a model name. Unknown models, safety classifiers, speech generators and retired systems are excluded from task recommendations. Existing IDs remain visible for correction. Refresh Home after a key or permission change.

FreeAI Smart classifies locally. Chat, Smart, Reasoning and Coding send screenshots through `auto/coding:free`. An optional catalog check can lower the guarded screenshot cap without selecting another route. A successful catalog check cannot establish live image access. Local OCR can send reviewed text only. FreeAI receives no raw audio. Groq receives the speech clip when selected.

## Latency and quotas

See the [1.1.6 measurements](PERFORMANCE_1_1_6.md) for short typed, speech and screenshot tests. For short requests in Instant or Balanced on FreeAI Chat and Coding, the app can request a direct reply with `reasoning.enabled=false`. This is a preference. The upstream provider may ignore it. Explicit Reasoning, Detailed, recognized multi-step tasks and images retain the upstream default. The isolated provider benchmark measures upstream defaults.

- Start in Instant mode for concise answers. Gemini Live and Groq transcription use a 1,000 ms speech-ending threshold in Instant and 1,600 ms otherwise. Shorter detection can split a long pause. Local Whisper and Parakeet v3 use 50 consecutive 20 ms silent frames in Instant and 60 otherwise. These intervals precede some or all of transcription, network processing and answer generation. They do not predict time to first text.
- While a Groq speech request is pending, the app applies the same local voice detection criteria to the next utterance as to the first. It requires 100 ms of consecutive voice for onset and 250 ms of voice before interrupting. These are noise filters, independent of account quotas.
- A streamed request displays its first useful text immediately. Pending text is due within 50 ms of the previous snapshot, even during an upstream pause. Event loop delays can affect display time. Concurrent requests keep separate buffers and completed answers flush before return.
- FreeAI documents no daily or per-minute request limit and a two-active-task limit. Availability and upstream constraints still apply. The [Auto route output budget](https://www.freeai.com/docs#auto-route-capabilities) includes reasoning. With Usage Guard off, ContextHalo omits both `max_tokens` and `max_completion_tokens` in all response styles, including the opt-in FreeAI benchmark. FreeAI documents a default of 16,000 output tokens, subject to the selected model. With Usage Guard on, ContextHalo requests at most 1,024 tokens. A lower verified Coding limit further reduces the guarded screenshot cap. A manual catalog check lasts up to six hours.
- Gemini limits apply by project and model. Check AI Studio for the active tier. Groq limits vary by account and model. Its published developer limits are not guaranteed free quotas. With Usage Guard on, ContextHalo allows up to 10 Groq requests per minute, 100 per day, 3 images per minute, 1,800 seconds of audio per hour and 7,200 per day, tracked per model in the running process. Clips are limited to two minutes. The provider can block earlier.
- The 31 December test account reported two Ministral requests per minute. Text and screenshots share a rolling window for that model and key. Small 4 reported zero requests per minute. ContextHalo pauses that route for at least a minute before a manual recheck.
- Mistral sets throughput and token limits by workspace. Its models are disabled by Usage Guard. ContextHalo caps smaller models at 2,048 output tokens or the smaller mode budget. Large 4 receives an 8,192-token reasoning and answer budget.
- Measure from submission to first displayed text and final answer separately. For voice, measure from the end of the utterance and include recognition time. Compare on the same network and model, with separate cold and warm runs. Stop on a quota error and respect the retry delay. A single synthetic response is a connectivity check, not a speed ranking.

## Provider references

[Gemini models](https://aistudio.google.com/docs/models) · [Gemini limits](https://aistudio.google.com/docs/rate-limits) · [Groq models and published limits](https://console.groq.com/docs/models) · [Groq usage](https://console.groq.com/settings/limits) · [Mistral model cards](https://docs.mistral.ai/models) · [Mistral limits](https://docs.mistral.ai/deployment/ai-studio/tier) · [FreeAI API](https://www.freeai.com/docs) · [FreeAI capacity and retry rules](https://www.freeai.com/docs/errors)
