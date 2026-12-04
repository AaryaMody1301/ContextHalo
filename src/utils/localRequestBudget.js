// Fit composed text using the running model's tokenizer. Reserve space for chat
// framing and image embeddings; the runner remains authoritative for vision size.
async function fitLocalRequest(request, originalMessages, contextTokens, tokenize) {
    const messages = request.messages.map(message => ({ ...message }));
    const user = messages.findLast(message => message.role === 'user');
    const baseInstruction = originalMessages.find(message => message.role === 'system')?.content || '';
    const system = messages.find(message => message.role === 'system');
    const imageCount = messages.reduce((count, message) => count + (Array.isArray(message.content)
        ? message.content.filter(part => part.type === 'image_url').length : 0), 0);
    const maxOutput = Math.min(Number(request.max_tokens) || 768, 768);
    const available = contextTokens - maxOutput - 512 - imageCount * 2048;
    const text = () => messages.map(message => message.role + ': ' + (typeof message.content === 'string' ? message.content
        : message.content.filter(part => part.type === 'text').map(part => part.text).join('\n'))).join('\n');
    while (true) {
        if (available > 0 && await tokenize(text()) <= available) return { ...request, messages, max_tokens: maxOutput };
        const old = messages.findIndex(message => message !== user && message.role !== 'system');
        if (old >= 0) { messages.splice(old, 1); continue; }
        if (system && typeof system.content === 'string' && system.content.length > baseInstruction.length) {
            const extra = system.content.slice(baseInstruction.length);
            system.content = baseInstruction + (extra.length > 256 ? extra.slice(0, Math.floor(extra.length / 2)) : '');
            continue;
        }
        throw new Error('The question and required instructions exceed this local model context. Shorten the question or session instructions, or choose a model with a larger context.');
    }
}
module.exports = { fitLocalRequest };
