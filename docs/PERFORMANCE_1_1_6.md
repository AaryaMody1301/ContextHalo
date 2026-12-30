# FreeAI and on-device speech measurements

30 December 2026 · Linux x64, four CPU cores available, Node 24.22.3. These are synthetic development tests. Windows microphone, device switching, receiver visibility and long-session endurance need separate checks.

## Where the time went

In one 1.1.5 Coding request for “What is six times seven?”, the request was ready in 2 ms. The first stream event arrived at 1.94 s, but visible text began at 21.31 s. FreeAI attributed 838 of 842 generated tokens to reasoning. Unlimited account usage does not eliminate that work. Speech also waits for the end of the utterance and local recognition.

For short Chat and Coding requests in Instant or Balanced, including Smart-selected routes, 1.1.6 asks for direct replies. The provider chooses the upstream model and may disregard the hint. Usage Guard and transcript review work independently. The same seven prompts were sent before and after this change, once per version. First text means the first nonblank content delta from submission, excluding renderer paint.

| Route and style | Task | 1.1.5 first text | 1.1.6 first text |
| --- | --- | ---: | ---: |
| Coding, Balanced | Subtract 2 from 73 | 4.51 s | 0.72 s |
| Coding, Instant | Multiply six by seven | 21.31 s | 2.96 s |
| Smart, Instant | Identify the new meeting day | 10.35 s | 0.77 s |
| Chat, Instant | Identify a missing report owner | 6.80 s | 0.85 s |
| Coding, Balanced | Identify the new meeting day | 6.30 s | 1.09 s |
| Smart, Balanced | Identify a missing report owner | 30.34 s | 0.71 s |
| Chat, Balanced | Predict a Python print result | 5.39 s | 2.73 s |
| **Median first text** | **7/7 matched in each run** | **6.80 s** | **0.85 s** |
| **Median completion** | | **7.02 s** | **1.28 s** |

The median time before dispatch was 4 ms in both groups. Runs were sequential, with different upstream load and no control over Auto routing. The sample cannot predict a general speedup.

## What stayed on normal reasoning

A direct-reply experiment returned 66 for 73 boxes minus two withheld. A fast screenshot variant returned the wrong schedule and value. Applying the speed hint to every question would trade away accuracy. The app leaves recognized word problems, implementation tasks, screenshots, Detailed and explicit Reasoning on the provider default. Detection uses local heuristics and can miss complex questions. Choose Reasoning for important calculations. On Smart, a typed `/reason` applies to one request.

The live harness ran 140 synthetic FreeAI inference requests across baseline, exploratory and revised configurations. It exercised 93 text, 22 voice transcripts, 22 image and 3 reviewed OCR requests. All opened HTTP 200 streams. Three complex image requests timed out before completion. The diagnostic harness allowed up to 68 s, longer than the app's normal screen deadline. Completions include deliberately rejected variants and wrong answers.

- The 44-case routing check covered all four FreeAI choices, three response styles and seven profiles across the set. Of 43 completions, 42 matched the expected output checks. One missing-owner response missed the expected wording and one complex scheduling screenshot timed out. The checks looked for expected text, numbers or code markers. Generated code was never executed.
- The final ten checks covered all seven profiles, including two missing-owner repeats, a word problem, guarded and unguarded invoice images and reviewed OCR. All ten matched. The word problem still needed 17.76 s to first text.
- The local Qwen 3.5 0.8B CPU path returned 17, then 15 and an unknown owner on a follow-up. It also read the invoice and answered a spoken arithmetic question. A degraded spoken count lost the number and prompted clarification. Gemini, Groq and Mistral used offline regression fixtures. No live access or latency claim is made for those accounts.

## Voice to answer

The harness replayed 24 kHz PCM at real-time speed through the app's speech detector. The two matched Whisper Base examples used synthetic speech asking for six times seven. Recognition includes silence detection. For reviewed speech the clock excludes the user's approval time. Model startup, microphone hardware and UI paint are excluded.

| FreeAI path | Recognition before / after | Answer first text before / after | Combined before / after |
| --- | ---: | ---: | ---: |
| Smart, Balanced | 4.09 / 4.78 s | 5.95 / 0.83 s | 10.03 / 5.61 s |
| Chat, Instant, reviewed | 3.40 / 1.44 s | 9.02 / 0.76 s | 12.42 / 2.20 s |

All eight final voice repeats matched the arithmetic answer. Two Instant Smart repeats per engine took 2.08–3.62 s for Parakeet, 2.47–2.70 s for Whisper Base and 3.41–3.67 s for Whisper Tiny from speech end to first text. Those ranges include provider variability. All seven review trials withheld requests until approval. FreeAI received transcripts only. Groq speech used test doubles separately.

## Local transcription comparison

Four Flite voices (slt, kal, rms and awb) each read the same 16 English sentences about meetings, programming, deadlines, amounts and follow-ups. Each engine processed the same 64 mono 16 kHz WAV files. Times are warm decode times including the runner interface, excluding model startup, end-of-speech waiting and cloud answers. Word error rate (WER) uses word-level edit distance after normalizing case, punctuation and common number words. Lower is better. This small clean synthetic set cannot represent accents, overlapping voices or office noise.

| CPU recognizer | Median | 95th percentile | WER | Exact sentences |
| --- | ---: | ---: | ---: | ---: |
| Parakeet TDT 0.6B v3 INT8, sherpa-onnx Node 2.0.4 | 430 ms | 663 ms | 6.6% | 46/64 |
| Whisper Tiny.en, whisper.cpp b5907 | 502 ms | 628 ms | 22.7% | 30/64 |
| Telegram TinyASR EN/RU/UK, relaxed SIMD, beam 1 | 513 ms | 741 ms | 20.5% | 33/64 |
| Telegram TinyASR EN/RU/UK, SIMD, beam 1 | 708 ms | 1,026 ms | 20.5% | 33/64 |
| Whisper Base.en, whisper.cpp b5907 | 1,240 ms | 2,473 ms | 16.3% | 34/64 |

Whisper and Parakeet used four CPU threads. Telegram used its single-threaded WebAssembly runtime. Native Rust could perform differently. Telegram's approximately 33 MB language pack is attractive for small devices. Parakeet produced fewer errors here, but requires a 672 MB download, roughly 1 GB of working memory and several seconds to start. It is opt-in. A separate Electron 45.5.0 utility-process check decoded four arithmetic clips and shut down.

Instant shortens Whisper Base's encoder window only on clips up to four seconds. On 48 additional clips, the shorter Base setting made 59 word edits versus 64 at full context. Shortening Tiny raised edits from 80 to 106. Tiny retains full context. Both modes reset utterance state on pause.

## Sources and candidates

- [FreeAI API](https://www.freeai.com/openapi.json) and [provider documentation](https://www.freeai.com/llms-full.txt)
- [Telegram TinyASR model packs](https://huggingface.co/TelegramMessenger/TinyASR) and [tested runtime source](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84)
- [NVIDIA Parakeet v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), [pinned INT8 conversion](https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/tree/1b9656b62082e659d631466eedad15e7fa75b2e0) and [whisper.cpp](https://github.com/ggml-org/whisper.cpp)
- Additional model cards reviewed without local timing measurements include [Cohere Transcribe 2.0 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), [Qwen3-ASR 0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) and [Nemotron 3.5 streaming ASR](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b). These would need separate runtime, license and Windows packaging checks before shipping.
