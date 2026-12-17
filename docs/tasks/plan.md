# ContextHalo 1.0 pilot

The December 15 release study proposed 22 work packages. Main at 8494314 includes the temporary screen-help profile, audio recovery and screen answers in Review from #129. Preserve those defaults. Build 1.0.0 as a candidate and qualify the exact main build before publication.

## First working path

Use **Attach area** for a question about one specific region. Freeze a local preview inside the existing protected window. Cover sensitive pixels before JPEG encoding. Show the destination and keep the draft editable. A single explicit send uses the approved frame and question with a fixed instruction. The user can attach one checked local passage. No automatic transcript, session pack, custom profile, library, clipboard, previous turns or Search tools in this path. Existing Analyze Screen and keyboard shortcuts keep their fast behavior outside the preview. Binding to the active session, provider and capture lifetime prevents stale requests. A failed turn requires a new preview.

## Release sequence

1. Protect the selector and check window protection before display. Add scoped questions, preview, masks and recovery. Verify with the [task list](todo.md).
2. Add optional source selection with versioned local line references. Freeze the evaluation set separately from tuning fixtures. Require correct sources in the top three for 81 of 90 questions and abstention on 27 of 30 insufficient cases. Keep missing references unavailable.
3. Add audio preflight and pause, optional usage controls and reviewable Markdown export. Leave offline practice and personalized coaching unchanged. Keep new providers opt-in and defer experiments until the core works. Profile capture and retrieval before adopting caches.
4. Qualify one exact binary on Windows 10 and 11 with receiver evidence, provider tests, endurance runs and accessibility checks. Close repository and release audit blockers before publishing. A local protection status cannot establish what a remote participant sees.

Each step is additive. Revert the pilot commits together to remove the new path without migrating settings or rewriting history. The legacy instant screen action can send a full screen and configured context. Keep it clearly distinct from the preview.

## Evidence after #130

The two 12-case probes from the release study each matched all expected sources. The synthetic development set in `tests/helpers/retrieval-cases-v1.json` covers 90 questions with known passages and 30 with insufficient context. Use `node --test tests/answer-quality.test.js` to rerun it. The initial search found 90/90 in the top three but withheld evidence on only 25/30 unsupported questions. Filtering isolated weak matches yielded 87/90 and 30/30. Three short paraphrases lost their matches. This is tuning data. Keep the independent two-reviewer evaluation and live answer scoring open.

The 500-document, 3,500-chunk local benchmark against 791deaf used `node --expose-gc scripts/phase4-performance.js` with 5 warmups and 30 iterations on Linux x64. The median cached file-backed query went from 14.93 to 5.37 ms, p95 from 15.87 to 9.26 ms. Core search rankings matched. Idle heap rose from 24.16 to 25.37 MiB. These numbers describe local lookup only. The optional evidence filter runs after core search.

The usage setting is a model allowlist and an in-memory Groq request guard. No account balance is inferred. Persistent metering, optional local transcription with approval before cloud handoff, physical device testing and Windows qualification remain open. Keep candidate versioning and publishing separate. Version 1.0.0 uses manual promotion after a successful main build and qualification.
