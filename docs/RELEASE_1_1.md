# ContextHalo 1.1.0 for Windows x64

## FreeAI answer routing

Coding stays selected after an upgrade. Choose **Smart** on Home to route everyday questions to Chat and programming questions and their short follow-ups to Coding. Type `/reason` before a question for Reasoning. You can also select Chat or Reasoning for the whole session.

Smart makes its choice on your PC. It sends one request for each answer. The HUD shows the requested route and the model identifier returned by FreeAI. An Auto route may leave the underlying model undisclosed.

## Control what leaves your PC

- **Review speech** lets you edit, send or discard a transcript. Further speech is skipped while you review it. Local Whisper remains the default. Selecting Groq sends audio to Groq for transcription before review.
- **Check vision models** lists free models that explicitly advertise vision. Smart, Chat and Reasoning require a checked model for image uploads. Coding retains the previous screen behavior unless you pick a different model. Recheck after six hours, an app restart or a key change.
- **Preview area → Read text on this PC** uses Windows OCR after masking. Edit the result and send only the text and your question to FreeAI. PowerShell and an installed recognition language are required. A failed read leaves you in control of the preview.

FreeAI and its upstream providers may retain or train on submitted content. Check sensitive material before sharing it. Results and availability vary by model. Check screen exclusion with a separate receiver before relying on it in a meeting.

## Diagnostics

The optional FreeAI benchmark checks three text routes and a selected vision model using synthetic inputs. It records fixture results, timing, model IDs and available token counts. It stops on quota failures and does not run during normal use.
