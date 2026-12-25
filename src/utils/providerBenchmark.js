const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { setTimeout: sleep } = require('node:timers/promises');
const { GoogleGenAI } = require('@google/genai');
const { generateLiveAnswer } = require('./geminiLiveRequest');
const { abortable } = require('./requestDeadline');
const { readSseJson } = require('./sse');
const { getSystemPrompt } = require('./prompts');
const { geminiModelPolicy } = require('./geminiModelPolicy');
const { classifyGeminiFailure } = require('./geminiFailure');
const mistralModels = require('./mistralModels.json');

const CASES = Object.freeze([
    { id: 'arithmetic', prompt: 'What is 6 times 7? Return only the integer.', expected: '^\\s*42[.!]?\\s*$' },
    { id: 'exact-json', prompt: 'Return only valid JSON, no fences: an object with total 17 and ready true.', json: { total: 17, ready: true } },
    { id: 'exact-code', prompt: 'Return exactly this JavaScript statement, preserving punctuation: const total = 6 * 7;', expected: '^\\s*const total = 6 \\* 7;\\s*$' },
    { id: 'context', prompt: 'Synthetic source: Project Kestrel launches on 19 February. What is the launch date? Return the date only.', expected: '^\\s*(?:19 February|February 19)[.]?\\s*$' },
    { id: 'unknown', prompt: 'Synthetic source: Project Kestrel has no owner recorded. Who is its owner? Say unknown if absent.', expected: '^\\s*(?:unknown|not (?:recorded|specified|provided))[.]?\\s*$' },
    { id: 'screen-total', screen: true, prompt: 'Read the invoice image. What is the total in dollars? Return the number only.', expected: '^\\s*42(?:\\.0+)?\\s*$' },
    { id: 'screen-code', screen: true, prompt: 'Read the code in the image. What integer is assigned to RETRIES? Return the integer only.', expected: '^\\s*3\\s*$' },
    { id: 'screen-missing', screen: true, prompt: 'What is the invoice due date? If it is not shown, say not shown.', expected: '^\\s*(?:not (?:shown|provided|specified|visible)|unknown)[.]?\\s*$' },
]);
function freeAiBenchmarkOptions(key, screen) {
    const { ROUTES, validModelId } = require('./freeaiRouting');
    const fixture = id => CASES.find(item => item.id === id);
    return {
        providers: [{ id: 'freeai', key, screen: validModelId(screen) ? screen : '' }],
        cases: [
            { ...fixture('context'), model: ROUTES.chat },
            { ...fixture('exact-code'), model: ROUTES.coding },
            { id: 'change-and-owner', model: ROUTES.reasoning,
                prompt: 'There were 17 badges. Two were removed. How many remain and who owns them? Reply with count, owner. Use unknown for missing facts.',
                expected: '^\\s*15,\\s*unknown\\s*$' },
            fixture('screen-total'),
        ],
    };
}

function gradeFixture(item, answer) {
    if (item.json) {
        try { const value = JSON.parse(answer); return value.total === 17 && value.ready === true && Object.keys(value).length === 2; }
        catch { return false; }
    }
    return new RegExp(item.expected, item.id === 'exact-code' ? '' : 'i').test(answer);
}
function localBase(value) {
    const url = new URL(value);
    if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) || url.username || url.password || url.search || url.hash) {
        throw new Error('Local benchmark endpoint must be an HTTP loopback URL without embedded credentials.');
    }
    return url.href.replace(/\/$/, '');
}
function providersFromConfig(config = {}, keys = {}, env = process.env) {
    const providers = [
        { id: 'gemini', key: keys.gemini || env.GEMINI_API_KEY || env.GOOGLE_API_KEY, text: config.geminiHttpModel || 'gemini-4-live', screen: config.geminiScreenModel || 'same-as-text', intervalMs: 13000 },
        { id: 'groq', key: keys.groq || env.GROQ_API_KEY, text: config.groqModel || 'openai/gpt-oss-120b', screen: config.groqImageModel || 'qwen/qwen3.8-27b', intervalMs: 2100 },
        { id: 'mistral', key: keys.mistral || env.MISTRAL_API_KEY, text: config.mistralModel || 'ministral-8b-2512', screen: config.mistralModel || 'ministral-8b-2512', intervalMs: 6100 },
    ];
    providers[0].screen = providers[0].screen === 'same-as-text' ? providers[0].text : providers[0].screen;
    if (env.LOCAL_OPENAI_BASE_URL) providers.push({ id: 'local', base: localBase(env.LOCAL_OPENAI_BASE_URL), key: env.LOCAL_API_KEY || '', text: env.LOCAL_MODEL || 'local', screen: env.LOCAL_MODEL || 'local', intervalMs: 0 });
    else providers.push({ id: 'local', blocked: 'No running local endpoint supplied. Start the intended local server and set LOCAL_OPENAI_BASE_URL; native hardware was not tested.' });
    return providers;
}
async function requestAnswer(provider, model, item, image, signal, onText, onUsage) {
    if (provider.id === 'freeai') {
        const { streamFreeAi } = require('./freeai');
        const content = item.screen ? [{ type: 'text', text: item.prompt },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image } }] : item.prompt;
        return streamFreeAi({ apiKey: provider.key, requestedModel: model, image: Boolean(item.screen), modelLimits: item.screen ? provider.vision : null,
            messages: [{ role: 'user', content }], signal, fetchImpl: fetch, onUsage,
            onText: text => { if (text.trim()) onText(text); } });
    }
    const instruction = getSystemPrompt('assistant', '', false);
    if (provider.id === 'gemini') {
        const client = new GoogleGenAI({ apiKey: provider.key, vertexai: false, httpOptions: { apiVersion: 'v1beta', retryOptions: { attempts: 1 } } });
        const parts = [...(item.screen ? [{ inlineData: { mimeType: 'image/jpeg', data: image } }] : []), { text: item.prompt }];
        const policy = geminiModelPolicy(model);
        if (policy?.route === 'live') {
            if (item.screen && !policy.roles.includes('screen')) throw Object.assign(new Error('Unsupported screen route'), { code: 'UNSUPPORTED_CAPABILITY' });
            const result = await generateLiveAnswer({ model, turns: [{ role: 'user', parts }], signal,
                requiresInteractionStatus: policy.requiresInteractionStatus,
                config: { responseModalities: ['AUDIO'], outputAudioTranscription: {}, systemInstruction: instruction,
                    maxOutputTokens: 8192, ...(policy.requiresInteractionStatus ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) },
                connect: options => abortable(() => client.live.connect(options).then(session => {
                    if (signal.aborted) { session.close(); signal.throwIfAborted(); }
                    return session;
                }), signal), onText, onUsage });
            return result.text;
        }
        const stream = await abortable(() => client.models.generateContentStream({ model, contents: [{ role: 'user', parts }],
            config: { abortSignal: signal, systemInstruction: instruction, maxOutputTokens: 8192,
                ...(policy?.thinkingLevels.includes('low') ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) } }), signal);
        let answer = '', stopped = false;
        const iterator = stream[Symbol.asyncIterator]();
        while (true) {
            const { value, done } = await abortable(() => iterator.next(), signal);
            if (done) break;
            if (value.usageMetadata) onUsage(value.usageMetadata);
            const finish = value.candidates?.[0]?.finishReason;
            if (finish && finish !== 'STOP') throw Object.assign(new Error('Incomplete benchmark answer'), { code: 'INCOMPLETE_OUTPUT' });
            stopped ||= finish === 'STOP';
            answer += value.text || ''; if (answer) onText(answer);
        }
        if (!stopped) throw Object.assign(new Error('Incomplete benchmark stream'), { code: 'INCOMPLETE_OUTPUT' });
        return answer;
    }
    const { getGroqReasoningOptions, formatGroqMessages } = require('./groqRequestPolicy');
    let messages = [{ role: 'system', content: instruction }, { role: 'user', content: item.screen
        ? [{ type: 'text', text: item.prompt }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image}` } }] : item.prompt }];
    if (provider.id === 'groq') messages = formatGroqMessages(model, messages);
    const policy = mistralModels.find(entry => entry.id === model);
    const body = { model, messages, stream: true, ...(provider.id === 'groq' ? { max_completion_tokens: 4096, ...getGroqReasoningOptions(model, true) }
        : { max_tokens: policy?.maxOutputTokens || 2048, ...(policy?.reasoningEffort ? { reasoning_effort: policy.reasoningEffort } : {}) }) };
    const url = provider.id === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions'
        : provider.id === 'mistral' ? 'https://api.mistral.ai/v1/chat/completions' : `${provider.base}/chat/completions`;
    const response = await fetch(url, { method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', ...(provider.key ? { Authorization: `Bearer ${provider.key}` } : {}) }, body: JSON.stringify(body) });
    if (!response.ok) { void response.body?.cancel(); throw Object.assign(new Error('Provider request failed'), { status: response.status }); }
    let answer = '', stopped = false;
    for await (const event of readSseJson(response.body, signal)) {
        if (event.usage) onUsage(event.usage);
        const choice = event.choices?.[0];
        if (choice?.finish_reason && choice.finish_reason !== 'stop') throw Object.assign(new Error('Incomplete benchmark answer'), { code: 'INCOMPLETE_OUTPUT' });
        stopped ||= choice?.finish_reason === 'stop';
        const content = choice?.delta?.content;
        const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(part => part.type === 'text').map(part => part.text || '').join('') : '';
        answer += text; if (text) onText(answer);
    }
    if (!stopped) throw Object.assign(new Error('Incomplete benchmark stream'), { code: 'INCOMPLETE_OUTPUT' });
    return answer;
}
async function runProviderBenchmark({ providers = providersFromConfig(), image, request = requestAnswer, cases = CASES, interval = sleep, timeoutMs = 45000 } = {}) {
    const report = { schemaVersion: 1, createdAt: new Date().toISOString(), kind: 'synthetic-fixture-provider-comparison',
        limits: 'Single-run fixture checks are not a general quality ranking. No private documents/audio are sent. Voice/ASR and external screen-sharing remain untested.',
        releaseDecision: 'blocked pending live quality review and physical capture-exclusion matrix', results: [] };
    for (const provider of providers) {
        if (provider.blocked || provider.id !== 'local' && !provider.key) {
            report.results.push({ provider: provider.id, status: 'blocked', reason: provider.blocked || 'No configured API key available.' }); continue;
        }
        let nextAt = 0;
        for (const [caseIndex, item] of cases.entries()) {
            const model = item.screen ? provider.screen : item.model || provider.text;
            const freeai = provider.id === 'freeai';
            let vision;
            if (freeai && item.screen && image) {
                // Check only when the fourth case is actually reached. Never probe a model with pixels.
                const catalog = model && await require('./providerModelRegistry').listProviderModels('freeai', provider.key,
                    { forceRefresh: true }).catch(() => null);
                vision = catalog && !catalog.stale && catalog.vision.find(entry => entry.id === model);
                if (!vision) {
                    report.results.push({ provider: provider.id, model, case: item.id, status: 'blocked', reason: 'No verified free vision model.' });
                    continue;
                }
            }
            if (item.screen && !image) { report.results.push({ provider: provider.id, model, case: item.id, status: 'blocked', reason: 'Synthetic screenshot fixture unavailable.' }); continue; }
            const remaining = nextAt - Date.now(); if (remaining > 0) await interval(remaining);
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(Object.assign(new Error('Benchmark timed out'), { name: 'TimeoutError' })), timeoutMs);
            const started = performance.now(); let firstTextMs = null, usage;
            try {
                const output = await abortable(() => request(vision ? { ...provider, vision } : provider, model, item, image, controller.signal,
                    () => { firstTextMs ??= Math.round(performance.now() - started); }, data => { usage = Object.fromEntries(['promptTokenCount', 'responseTokenCount', 'thoughtsTokenCount', 'totalTokenCount', 'prompt_tokens', 'completion_tokens', 'total_tokens'].filter(key => Number.isSafeInteger(data[key]) && data[key] >= 0).map(key => [key, data[key]])); }), controller.signal);
                const answer = freeai ? output.text : output;
                report.results.push({ provider: provider.id, model, case: item.id, status: 'completed', fixturePassed: gradeFixture(item, answer),
                    ...(freeai ? { reportedModel: output.reportedModel } : { answer: answer.slice(0, 20000) }),
                    firstTextMs, totalMs: Math.round(performance.now() - started), ...(usage ? { usage } : {}) });
            } catch (error) {
                const failure = freeai ? error.details : provider.id === 'gemini' ? classifyGeminiFailure(error, item.screen ? 'screen' : 'text', model) : null;
                const status = Number(failure?.httpStatus ?? error.status) || null;
                report.results.push({ provider: provider.id, model, case: item.id, status: 'failed', totalMs: Math.round(performance.now() - started),
                    httpStatus: status, code: ['UNSUPPORTED_CAPABILITY', 'INCOMPLETE_OUTPUT'].includes(error.code) ? error.code : controller.signal.aborted ? 'TIMEOUT' : 'REQUEST_FAILED' });
                // No blind retries/rotation after auth, billing or quota failures.
                if ([401, 402, 403, 429].includes(status) || ['authentication', 'payment-required', 'permission', 'quota-exhausted', 'rate-or-quota'].includes(failure?.category)) {
                    for (const skipped of cases.slice(caseIndex + 1)) report.results.push({ provider: provider.id, model: skipped.screen ? provider.screen : skipped.model || provider.text, case: skipped.id, status: 'blocked', reason: 'Stopped after access, billing or quota failure; no automatic retry or model rotation.' });
                    break;
                }
            } finally { clearTimeout(timer); controller.abort(); }
            const live = provider.id === 'gemini' && geminiModelPolicy(model)?.route === 'live';
            nextAt = Date.now() + (live ? 0 : provider.intervalMs || 0);
        }
    }
    return report;
}
async function writeProviderBenchmark(options = {}) {
    const report = await runProviderBenchmark(options);
    const directory = options.directory || path.join(process.cwd(), 'qa-results', 'provider-benchmark');
    fs.mkdirSync(directory, { recursive: true });
    if (options.image) {
        const bytes = Buffer.from(options.image, 'base64');
        report.fixtureImageSha256 = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
        fs.writeFileSync(path.join(directory, 'synthetic-fixture.jpeg'), bytes);
    }
    fs.writeFileSync(path.join(directory, 'provider-benchmark.json'), JSON.stringify(report, null, 2));
    return report;
}
module.exports = { freeAiBenchmarkOptions, CASES, gradeFixture, localBase, providersFromConfig, runProviderBenchmark, writeProviderBenchmark };
