# Protected screen-help pilot — 8 December 2026

Experimental candidate only. Main and the public release are not promoted by this pilot. The user requires screen-sharing exclusion and hidden HUD/taskbar behavior to remain fundamental. Broader UI changes and provider replacement require the benchmark review and user confirmation.

## Candidate scope

- Home offers **Ask about my screen · audio off**. It saves audio off and the General assistant profile before going through the existing credential/readiness/start gates. Existing selected provider/models remain explicit.
- General assistant instructions ground answers in supplied evidence and preserve code/numbers; speaking-script profiles remain available as separate choices.
- Eight public synthetic text/context/screen fixtures exercise arithmetic, strict JSON, exact code, supplied context, missing evidence, invoice reading and code reading. They are diagnostic checks, not a general model leaderboard.
- A dedicated utility process runs live benchmarks outside the normal RAG/session-pack fetch middleware. It reads selected models and locally encrypted app keys only after the user explicitly starts the benchmark. No private clipboard, library, history, audio or captured desktop is sent. A protected hidden window creates a public invoice/code screenshot.
- Startup has a 60-second guard, synthetic image generation has a 15-second deadline, and the worker confirms readiness before receiving credentials. Startup diagnostics contain only fixed stage names and timestamps. API requests are time-bounded and paced, do not automatically retry or rotate models, and stop a provider after authentication/billing/quota failure. Keys and raw errors are excluded from reports. Voice/ASR quality is still a separate untested gate.
- Production capture protection is never disabled for benchmark image generation. The existing transparency smoke remains isolated; the separate `--capture-exclusion-test` explicitly restores production protection from startup.

## What was measured here

Baseline: main commit `16e9f590dacbb000aa13f5fee1e67223f879cbb6`. Both runs used the same Linux EPYC host and Node 24.22.3, with five warmups and 30 measurements per pass. These are local retrieval/composition measurements, not Windows UI latency or provider quality.

The knowledge ranking hashes match at 10, 100 and 500 documents. At 500 documents, second-pass file-backed p50/p95 were 18.33/20.50 ms on baseline and 20.09/27.27 ms on candidate. This pilot does not change the retrieval algorithm; timing variation is recorded rather than presented as an improvement. Neither run exceeded 50 ms p95 in this corpus. Raw reports are under `docs/benchmarks/protected-pilot-2026-12-08/`.

The first Windows pilot and stable release CI evidence also record short UI samples at four Chromium scales. Initial candidate event-loop p95 was 12.03–13.19 ms, history opening 24.6–25.8 ms and working set about 344–352 MiB. These came from separate CI runners and single short samples, so they do not establish an improvement. Raw values and run IDs are in `windows-ci-initial.json`.

The first Windows build and packaged benchmark worker passed. Its capture check stopped because local fixture visibility was unconfirmed; exclusion was therefore inconclusive. A subsequent build exposed an intermittent benchmark startup timeout. This candidate adds startup stage diagnostics, bounded screenshot creation, an explicit worker readiness handshake and an independent capture step. Review the current PR checks; these initial failures are not passed acceptance.

No provider credentials or Windows runtime are attached to this workspace. The live-provider report therefore records all four providers as **blocked**, with zero completed requests. No live quality, billing, speech or physical screen-sharing claim is made from mocked tests.

## Windows live-provider benchmark

Use the **test candidate**, not the public release. With provider keys already saved locally in ContextHalo, run from PowerShell:

```powershell
$env:CONTEXTHALO_BENCHMARK_DIR = "$PWD\pilot-provider-results"
Start-Process .\ContextHalo-Windows-x64.exe -ArgumentList '--provider-benchmark' -Wait
Get-Content .\pilot-provider-results\provider-benchmark.json
```

This explicitly authorizes small synthetic requests against every configured cloud provider and can consume account allowance. Do not put keys into chat, command-line arguments or checked-in files. Missing keys/capabilities are blocked; Mistral Free accounts may return HTTP 402. Do not infer unlimited tokens from unlimited request counters.

For an already-running local OpenAI-compatible server, set `LOCAL_OPENAI_BASE_URL` to an HTTP loopback endpoint ending in `/v1`, and optionally `LOCAL_API_KEY` and `LOCAL_MODEL`, before starting the benchmark. Local results describe that server, not an automatically started bundled runtime. Native CPU/Vulkan and Whisper acceptance remain pending separately.

A developer can use `node scripts/provider-benchmark.js <output-directory>` with environment keys. Without an Electron-generated screenshot, screen cases remain blocked. The benchmark intentionally does not initialize audio capture or change saved sessions/preferences.

## Capture exclusion is a hard gate

Normal double-click launch retains production capture protection and hidden HUD/taskbar behavior. Do not use the ordinary transparency-only `--ci-smoke-test` during a real sharing session.

The dedicated Windows CI job runs the exact portable candidate with both `--ci-smoke-test --capture-exclusion-test` in a temporary profile. It requires a magenta positive control to be capturable and the actual app fixture to be locally visible, then checks the protected app is replaced by the green backdrop in Home, HUD, Settings and History. Black replacement rectangles, ambiguous sources or missing controls fail. The capture step runs even if the benchmark step fails and records local PNG/pixel diagnostics. A passing result is an Electron desktop-capture test, **not proof of exclusion in every external sharing app**.

The evidence binds the source commit and executable SHA-256. Inspect the `ContextHalo-Protected-Capture-Evidence` artifact and its `capture-exclusion.json`; a failed or missing capture job blocks promotion even if the general build is green.

External target matrix: Zoom, Teams desktop, Meet in Chrome/Edge, Slack, Discord and OBS, covering display/window/tab capture where supported. Each path covers startup, HUD, Settings/History, dialogs/region selection, hide/show/resize, reconnect and monitor/DPI changes. Verify from a second machine/receiver or recorded output, not only the sender preview.

Generate a blocked matrix bound to the exact executable:

```powershell
node scripts/pilot-sharing-matrix.js .\ContextHalo-Windows-x64.exe .\pilot-sharing-results.json
```

Record app version, Windows build, source mode and receiver evidence for every applicable scenario. Unsupported/unavailable paths stay blocked with reasons, never pass automatically. Older Windows may substitute a black rectangle rather than true exclusion; that does not meet this pilot's strict criterion. Remote Desktop and capture paths that bypass Windows exclusion cannot be universally guaranteed by Electron.

## Decision before proceeding

Do not merge/promote based on build success alone. Review real fixture answers, exact JSON/code failures, latency, actual usage and failures for each configured route. Complete voice/ASR/native-runtime acceptance and the receiver-side sharing matrix. Do not change provider defaults until these results support the change and the user confirms.
