# ContextHalo 1.1.3 for Windows x64

## Screen capture and FreeAI

- The app releases temporary screenshot buffers after encoding, on blank frames and when capture fails. A crop stays available while you review it.
- **Resolve issue → Request diagnostics** distinguishes an error during a stream from a failed initial request. For FreeAI screen requests, it shows the number of completed screen answers and recognized provider codes when available. Raw provider error bodies stay out of diagnostics.
- FreeAI honors server retry delays across speech, typed questions and screenshots. When a wait ends, send a fresh request. The app never automatically resends screenshots or switches models.
- Screen and speech context now expire at the same two-minute boundary. The original capture stays out of follow-up requests.

## Answer quality

Cloud prompts no longer include fictional work histories, project costs or sales metrics. A request for an exact value, JSON or code takes priority over general style guidance. Check important facts and figures against the original source.

## Verification

Compare the Windows download with its SHA-256 checksum. Check your specific meeting client, source and display scale on an independent receiver before relying on capture exclusion. Automated Windows tests cover the controlled compositor only.
