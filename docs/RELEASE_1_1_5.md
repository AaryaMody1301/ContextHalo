# ContextHalo 1.1.5 for Windows x64

## FreeAI screen answers

Complex screenshots could use all 2,048 Balanced output tokens on reasoning before showing a single word. ContextHalo now allows more room for screenshots and masked image crops in every FreeAI answer mode.

| Response style | Screenshots and masked images | Typed questions, speech and reviewed OCR text |
| --- | ---: | ---: |
| Instant | 4,096 | 1,024 |
| Balanced | 8,192 | 2,048 |
| Detailed | 16,000 | 4,096 |

These are maximum output tokens per request with Usage Guard off. Usage Guard (**Limit cloud usage** on Home) still caps every FreeAI request at 1,024 tokens. Lower verified Coding limits still apply. Longer answers can take more time and use more tokens.

**Session details** shows how many output tokens went to reasoning when FreeAI supplies that count. If the limit is reached before any text appears, ask for just the result or choose a higher response style with Usage Guard off. The app still sends each screenshot once and keeps incomplete answers out of History.
