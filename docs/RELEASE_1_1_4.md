# ContextHalo 1.1.4 for Windows x64

## During a session

- The screen, copy and text controls keep their positions while you navigate, wait for an answer or review speech. The workspace uses your saved reading size on launch.
- One profile action is available directly beside answer navigation. Meeting Recap and the other quick actions preserve your draft. Find all commands under **Tools → Actions**.
- **Shorter** and **Explain** target the selected completed answer. You can add an instruction such as `/shorter keep both dates`. ContextHalo keeps a session-only index of up to 12 eligible conversation answers, with up to 4,000 characters per answer. The latest eligible screen result expires after two minutes. Its related answers expire with it. Unavailable, expired or Search-grounded answers require another selection.
- The status bar distinguishes microphone, speakers, transcription, review and paused capture. Mistral and screen-only sessions show guidance for typing and screenshots.

## Recovering from interruptions

- An open dialog blocks the primary start or screen shortcut. Pausing capture keeps text and copy available. Resuming capture never sends an image.
- A changed capture source, scale or stream requires a fresh selection on retry. Reviewed crops, masks and extracted text require a fresh review.
- Previous answers and incomplete streams are labeled. Message and screen failures have separate recovery actions. Edited drafts remain editable, and the original message is never silently resent.
- Copy confirmation follows the displayed answer. A delayed clipboard operation cannot mark another answer as copied.

## Setup and accessibility

Home shows the profile, model routing, audio path and setup guidance beside the start controls. Theme-colored surfaces keep text readable while the outer HUD follows your opacity setting. History preserves the filtered return position. Help displays the configured shortcuts and flags conflicts. Knowledge search supports Enter and clears stale results.

## Windows verification

Check the downloaded file against its SHA-256 checksum. Verify capture exclusion with a separate receiver for your display, sharing source and meeting client. Window opacity and capture exclusion are independent. Synthetic provider and renderer checks do not establish physical device recovery, account availability or sustained performance.
