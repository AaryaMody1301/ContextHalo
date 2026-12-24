# ContextHalo 1.0.2 for Windows x64

## Interrupted answers

- Typed and screen requests keep each answer tied to its own request. An interrupted answer stays marked **Incomplete** even after you retry or move between answers.
- FreeAI also checks spoken answers for completion. Partial replies stay out of History and follow-up context. **Copy response** becomes available on completed answers.
- Your typed draft survives an interruption. You can retry from **Session details**. If you sent a reviewed crop, select and review a new one before sending again.

## FreeAI recovery and usage

- An unsupported image, a long conversation and an excessive output limit each have different recovery steps. ContextHalo never silently removes an image or switches providers.
- FreeAI can limit an account to two active tasks. Cancelling a waiting question no longer lets a third request skip the queue. A limit reported inside a stream also pauses new requests.
- Check the retry time in **Session details**. If the service gives no delay, ContextHalo waits 30 seconds. Speak again after the pause. ContextHalo discards speech during the pause and avoids reuploading a submitted Groq clip if you interrupt a pending reply.

The route remains `auto/coding:free`. Local Whisper is the default for speech. Groq transcription requires explicit selection. FreeAI receives the resulting text and any image you choose to send. Review [FreeAI privacy terms](https://www.freeai.com/privacy) before sending sensitive content.

Verify the Windows executable against the published checksum. Confirm screen protection on a second device with your sharing app and selected source before relying on it.
