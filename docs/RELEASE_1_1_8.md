# ContextHalo 1.1.8 for Windows x64

## Voice and answers

- A brief sound during a pending Groq or FreeAI answer with Groq speech no longer cancels the reply. If you continue a Groq question after transcription, the app reuses the transcript and sends only new audio. When transcription is still unfinished, Groq can still combine the audio for a genuine continuation.
- Gemini Live, Groq and Local AI keep partial voice answers marked incomplete until the provider finishes successfully. Copy and answer-specific follow-ups stay disabled on unfinished cards, even after another answer arrives.
- FreeAI rejects conflicting completion signals and still accepts usage information after a valid finish. The app no longer discards a valid FreeAI answer for exceeding 65,536 characters. With Usage Guard off, the provider chooses the output token budget. Provider limits, transport safeguards and opt-in usage controls still apply.

## History and packaging

- Overlapping History saves now group adjacent entries for the same session and retry failed entries in order. A synthetic burst of 100 turns transferred 100 entries in one write. The previous build transferred 5,050 entries across 100 writes.
- Updated the Windows packaging dependency used to select files for the application archive.

The regression tests use synthetic input and simulated provider responses. Check audio devices, screen sharing with an independent receiver and sustained sessions on the Windows hardware you use. The portable EXE is unsigned. GitHub provides artifact provenance and SHA-256 checksums.
