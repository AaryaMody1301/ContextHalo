# Screen question pilot

- [x] 1. Verify Windows protection before showing or restoring the assistant and region selector. A failed check prevents display. Run window and selector tests including forced failures. Files in window.js, windowModeController.js and contextCaptureMain.js.
- [x] 2. Bind a reviewed question to the current provider and session. Suppress implicit context on all four routes. Test model payloads, expiry and stale requests in screen-question-context.test.js. Depends on the session lifecycle from #129.
- [x] 3. Freeze one bounded region locally. Cancellation, expiry and a changed stream invalidate the image. Verify no image IPC before approval with capture-lifecycle.test.js. Depends on 2.
- [x] 4. Add an accessible preview dialog, local masks, destination and explicit submit to AssistantView. Keep drafts on failure and reopen selection on retry. Test controls and rendered pixels in the Electron smoke suite. Depends on 1–3.
- [ ] Checkpoint. Run npm run check, npm test and the Windows build with the controlled capture test. Independently check real receiver configurations before making sharing claims.

## Answer quality and meeting tools

- [x] Verify source versions, bind references to one response, improve weak follow-up retrieval and compare performance against 791deaf. Check ranking and disabled or altered copies.
- [x] Show local sources with original lines in the assistant and Review. Allow one explicitly selected excerpt in Attach area. Check privacy and consent on each route.
- [x] Add separate input diagnostics, stalled channel recovery and usage limits. Test silent input, stale work, exhaustion, retries and provider isolation.
- [x] Add an editable, redacted Markdown export of selected Review information. Check it excludes raw frames and private fields.
- [ ] Run the regression suite, Windows workflow and readiness audit. Keep physical receiver and live account checks separate.
