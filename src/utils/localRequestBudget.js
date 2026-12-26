const { localEvidenceHint } = require('./localFollowUp');

// Fit composed text using the running model's tokenizer. Reserve space for chat
// framing and image embeddings; the runner remains authoritative for vision size.
async function fitLocalRequest(request, originalMessages, contextTokens, tokenize, alternatives = []) {
    const messages = request.messages.map(message => ({ ...message }));
    const user = messages.findLast(message => message.role === 'user');
    const baseInstruction = originalMessages.find(message => message.role === 'system')?.content || '';
    const system = messages.find(message => message.role === 'system');
    const imageCount = messages.reduce((count, message) => count + (Array.isArray(message.content)
        ? message.content.filter(part => part.type === 'image_url').length : 0), 0);
    const maxOutput = Math.min(Number(request.max_tokens) || 768, 768);
    const available = contextTokens - 512 - imageCount * 2048;
    const minOutput = imageCount ? Math.min(maxOutput, 256) : maxOutput;
    async function fit() {
        // Re-evaluate against exactly the facts still in this candidate. The
        // original user entry, saved transcript and future history stay intact.
        const hint = imageCount ? '' : localEvidenceHint(messages);
        const candidate = hint ? [...messages.slice(0, -1), { ...user, content: user.content + hint }] : messages;
        const text = candidate.map(message => message.role + ': ' + (typeof message.content === 'string' ? message.content
            : message.content.filter(part => part.type === 'text').map(part => part.text).join('\n'))).join('\n');
        const remaining = available - await tokenize(text);
        if (remaining >= minOutput) return { ...request, messages: candidate, max_tokens: Math.min(maxOutput, remaining) };
    }

    while (available >= minOutput) {
        const fitted = await fit();
        if (fitted) return fitted;
        const old = messages.findIndex(message => message !== user && message.role !== 'system');
        const end = old >= 0 && messages[old + 1]?.role === 'assistant' ? old + 2 : old + 1;
        // Try keeping the last exchange without optional additions before losing
        // the referent of a follow-up. Never cut a source or a number in half.
        if ((old < 0 || messages[end] === user) && system && system.content !== baseInstruction) {
            const composed = system.content;
            for (const instruction of new Set([...alternatives, baseInstruction])) {
                if (instruction === composed) continue;
                system.content = instruction;
                const compact = await fit();
                if (compact) return compact;
            }
            system.content = composed;
        }
        if (old < 0) break;
        messages.splice(old, end - old);
    }
    throw Object.assign(new Error('The question and required instructions exceed this local model context. Shorten the question or session instructions, or choose a model with a larger context.'), { code: 'LOCAL_CONTEXT_LIMIT' });
}
module.exports = { fitLocalRequest };
