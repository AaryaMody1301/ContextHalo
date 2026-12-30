const storage = require('../storage');
const { isReviewedScreen, recordKnowledgeSources, markContextTrimmed } = require('./sessionRequests');
const { createGroqBudget } = require('./usageGuard');
const { explicitCalculation, followUpCalculation } = require('./localFollowUp');
const { fitLocalRequest } = require('./localRequestBudget');
const MISTRAL_MODELS = require('./mistralModels.json');
const { FREEAI_CHAT_URL } = require('./freeaiRouting');
const { formatGroqMessages } = require('./groqRequestPolicy');
const { augmentMessages } = require('./knowledgeRagMain');
const { appendPackToMessages } = require('./sessionPackMain');
const { tuneChatRequestBody, normalizeResponseMode } = require('./realtimeContextCore');
const { observeTranscriptResponse } = require('./realtimeContextMain');

function matchProviderEndpoint(input) {
    let url;
    try {
        url = new URL(input?.url || String(input));
    } catch {
        return null;
    }

    const { origin, protocol, hostname, pathname } = url;
    if (origin === 'https://api.groq.com') {
        if (pathname === '/openai/v1/chat/completions') return 'groq-chat';
        if (pathname === '/openai/v1/audio/transcriptions') return 'groq-transcription';
    }
    if (origin + pathname === FREEAI_CHAT_URL) return 'freeai-chat';
    if (origin === 'https://api.mistral.ai' && pathname === '/v1/chat/completions') return 'mistral-chat';
    if (origin === 'https://generativelanguage.googleapis.com'
        && /^\/v1(?:beta|alpha)?\/models\/[^/]+:(?:generateContent|streamGenerateContent)$/.test(pathname)) return 'gemini-http';
    if (protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) {
        if (pathname === '/v1/chat/completions') return 'local-chat';
        if (/^(?:\/[a-f0-9]{48})?\/inference$/.test(pathname)) return 'local-whisper';
        if (/^(?:\/[a-f0-9]{48})?\/health$/.test(pathname)) return 'local-health';
    }
    return null;
}

function inspectProviderRequest(input, init) {
    const endpoint = matchProviderEndpoint(input);
    if (!endpoint?.endsWith('-chat')) return { kind: endpoint };

    let body;
    if (typeof init?.body === 'string') {
        try {
            body = JSON.parse(init.body);
        } catch {
            // Let the provider report malformed request JSON.
        }
    }
    const image = Array.isArray(body?.messages) && body.messages.some(message =>
        Array.isArray(message?.content) && message.content.some(part => part?.type === 'image_url'));
    return { kind: endpoint.replace('-chat', image ? '-image' : '-text'), body };
}

function classifyProviderRequest(input, init) {
    return inspectProviderRequest(input, init).kind;
}

function addLocalRules(messages) {
    const system = messages.find(message => message?.role === 'system');
    if (typeof system?.content !== 'string') return;
    system.content += '\n\nFollow the explicit output format in the latest question even if the default style differs. For a number-only answer, give only the number. '
        + 'Use supplied facts and the prior exchange for follow-ups. Apply the latest change once. Identify missing facts as unknown.';
    const previous = messages.at(-2);
    const question = messages.at(-1);
    if (question?.role !== 'user') return;
    const explicit = explicitCalculation(question.content);
    if (explicit) {
        system.content += '\nChecked arithmetic: ' + explicit + '. Use this result.';
        return;
    }
    if (previous?.role !== 'assistant' || system.content.includes('Most recent screen analysis')) return;
    const calculation = followUpCalculation(question.content, previous.content);
    if (calculation) system.content += '\nCalculated update from the last answer: ' + calculation + '. Use this result without repeating the operation.';
}

// Recompose whole optional sections. Never parse prompt text for delimiters or
// send partial source excerpts whose saved version would no longer match.
function localFallbacks(kind, messages, preferences) {
    if (isReviewedScreen()) return [];
    const pack = { ...preferences.sessionPack, clipboardText: '' };
    const notes = appendPackToMessages(messages, 'local', { sessionPack: pack });
    return [notes, messages].map(input => {
        const { messages: compact } = tuneChatRequestBody({ messages: input }, preferences.responseMode);
        if (kind === 'local-text') addLocalRules(compact);
        return compact.find(message => message.role === 'system')?.content || '';
    });
}

// FreeAI counts internal reasoning against max_tokens. A coding screenshot can
// consume 2,048 tokens before any visible text. These are ceilings, not targets.
const FREEAI_IMAGE_BUDGETS = { instant: 4096, balanced: 8192, detailed: 16000 };
const FREEAI_TEXT_BUDGETS = { instant: 1024, balanced: 2048, detailed: 4096 };

function composeChatRequest(kind, init, body, preferences) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return init;

    const scope = kind.startsWith('local-') ? 'local' : 'cloud';
    let messages = body.messages;
    const reviewed = isReviewedScreen();
    const freeai = kind.startsWith('freeai-');
    if (!reviewed && (!freeai || preferences.freeaiShareContext === true)) {
        try {
            messages = augmentMessages(messages, scope, preferences);
        } catch {
            // Knowledge lookup is optional. Continue with the session pack and response style.
        }
        messages = appendPackToMessages(messages, scope, preferences);
    }
    const request = tuneChatRequestBody({ ...body, messages }, preferences.responseMode);
    if (kind === 'local-text' || kind === 'local-image') request.temperature = 0;
    if (kind === 'local-text') addLocalRules(request.messages);

    if (freeai) {
        const mode = normalizeResponseMode(preferences.responseMode);
        const budgets = kind === 'freeai-image' ? FREEAI_IMAGE_BUDGETS : FREEAI_TEXT_BUDGETS;
        const guarded = preferences.usageGuard === true;
        const budget = guarded ? 1024 : budgets[mode];
        const limit = init.contextHaloOutputLimit;
        request.max_tokens = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, budget) : budget;
        if ((guarded || mode === 'instant') && request.model === 'auto/reasoning:free') request.reasoning_effort = 'low';
    }
    if (kind.startsWith('mistral-')) {
        const budget = MISTRAL_MODELS.find(model => model.id === request.model)?.maxOutputTokens || 2048;
        request.max_tokens = budget > 2048 ? budget : Math.min(Number(request.max_tokens) || budget, budget);
    }
    if (kind.startsWith('groq-') && Array.isArray(request.messages)) request.messages = formatGroqMessages(request.model, request.messages);
    if (kind === 'groq-text' && String(request.model || '').startsWith('openai/gpt-oss-')) {
        request.reasoning_effort ??= 'low';
        request.include_reasoning = false;
        request.max_completion_tokens = Math.max(Number(request.max_completion_tokens) || 0, 4096);
    }

    return {
        ...init,
        ...(!reviewed && messages === body.messages ? {} : { redirect: 'error' }),
        body: JSON.stringify(request),
    };
}

function createProviderFetch(send, getActiveSessionId = () => null, reserve = createGroqBudget()) {
    return async (input, init = {}) => {
        const { kind, body } = inspectProviderRequest(input, init);
        const groq = kind?.startsWith('groq-') === true;
        const strict = groq || kind?.startsWith('freeai-') === true;
        const preferences = strict || body ? storage.getPreferences(strict) || {} : {};
        let requestInit = composeChatRequest(kind, init, body, preferences);
        if (kind?.startsWith('local-') && init.contextHaloContextTokens && body?.messages) {
            const contextTokens = init.contextHaloContextTokens || 8192;
            const fitted = await fitLocalRequest(JSON.parse(requestInit.body), body.messages, contextTokens, async content => {
                const response = await send(new URL('/tokenize', input).href, {
                    method: 'POST', signal: init.signal, redirect: 'error', headers: init.headers,
                    body: JSON.stringify({ content, add_special: true }),
                }, 'local-tokenize');
                if (!response.ok) {
                    await response.body?.cancel().catch(() => {});
                    throw Object.assign(new Error('The local tokenizer is unavailable. Restart Local AI and retry.'),
                        { code: 'LOCAL_TOKENIZER', httpStatus: response.status });
                }
                let result;
                try { result = await response.json(); }
                catch (error) {
                    if (error.name !== 'SyntaxError') throw error;
                }
                if (!Array.isArray(result?.tokens)) throw Object.assign(new Error('The local tokenizer returned an invalid response.'), { code: 'LOCAL_TOKENIZER' });
                return result.tokens.length;
            }, localFallbacks(kind, body.messages, preferences));
            const instruction = JSON.parse(requestInit.body).messages.find(message => message.role === 'system')?.content;
            if (!isReviewedScreen() && fitted.messages.find(message => message.role === 'system')?.content !== instruction) {
                recordKnowledgeSources([]);
                markContextTrimmed?.();
            }
            requestInit = { ...requestInit, body: JSON.stringify(fitted) };
        }
        const transcription = kind === 'groq-transcription' ? 'groq' : kind === 'local-whisper' ? 'local' : null;
        const guarded = groq && preferences.usageGuard === true;
        if (guarded) {
            const model = transcription ? init.body?.get?.('model') : body?.model;
            const decision = reserve(kind, model, init.contextHaloAudioSeconds);
            if (!decision.allowed) {
                const denied = new Response(null, { status: 429 });
                denied.localBudget = decision;
                return denied;
            }
            requestInit = { ...requestInit, redirect: 'error' };
        }
        if (!transcription) return send(input, requestInit, kind, guarded);

        const sessionId = getActiveSessionId();
        const response = await send(input, requestInit, kind, guarded || init.contextHaloSingleAttempt === true);
        const settings = kind === 'local-whisper' ? storage.getPreferences() : preferences;
        if (!(settings?.providerMode === 'freeai' && settings.freeaiReviewSpeech === true)) {
            observeTranscriptResponse(response, transcription, sessionId, getActiveSessionId);
        }
        return response;
    };
}

module.exports = { classifyProviderRequest, createProviderFetch };
