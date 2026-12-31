// Selection is deterministic and never calls a model to classify another request.
// These destinations are pinned in main. User preferences and model names
// must never supply a credential destination.
const FREEAI_API = 'https://www.freeai.com/api/v1';
const FREEAI_CHAT_URL = FREEAI_API + '/chat/completions';
const FREEAI_MODELS_URL = FREEAI_API + '/models';
const ROUTES = Object.freeze({ chat: 'auto/chat:free', coding: 'auto/coding:free', reasoning: 'auto/reasoning:free' });
const freeAiModes = ['coding', 'smart', 'chat', 'reasoning'];
const programming = [
    // Match specific terms, not isolated words like "code", "graph", "index" or "design".
    /\b(?:binary search|merge sort|heap sort|quick sort|dynamic programming|depth[- ]first search|breadth[- ]first search|sliding window algorithm|dijkstra|(?:lru|lfu) cache|hash tables?|priority queues?|thread[- ]safe|trie|(?:rate limiter|rate limiting)|database index(?:es)?|database indices)\b/i,
    /\b(?:graph|tree)\b.{0,55}\b(?:traversal|cycles?|shortest paths?)\b|\b(?:cycles?|shortest paths?)\b.{0,55}\b(?:graph|tree)\b/i,
    /\b(?:design|implement|build|debug|create|test|integrate|optimi[sz]e)\b.{0,48}\b(?:api|endpoint|webhook|microservice|database schema|cache|mutex|parser|compiler|middleware)\b/i,
    /\bO\((?:1|n|log|[nmk]\s*[\^*+])[^)]{0,36}\)/,
    /\b(?:debug(?:ging)?|refactor|unit tests?|stack trace|syntax error|compiler|typeerror|referenceerror|traceback|regex|pseudocode|algorithm|big[- ]o|time complexity)\b/i,
    /\b(?:typescript|javascript|python|golang|sql|npm|git (?:commit|merge|rebase)|pull request|code snippet|source code)\b|\bC(?:\+\+|#)(?!\w)/i,
    /\b(?:write|fix|review|explain|optimi[sz]e|test|implement|add) (?:the |a |this |my )?(?:function|method|code|query|bug|script|tests?)\b/i,
    /\b(?:linked lists?|binary trees?|quicksort|hash maps?|async\/await|(?:code|function|method) (?:is )?(?:throwing|throws|fails|crashes))\b/i,
    /\b(?:java|rust|kotlin|swift|ruby)\b.*\b(?:class|code|method|implementation|compiler|program|function|error)\b|\b(?:in|using|with) (?:java|rust|kotlin|swift|ruby)\b/i,
    /(?:código fuente|corrige (?:este |el )?código|déboguer|erreur de syntaxe|编程|调试代码|代码报错|कोड लिख)/iu,
    /```|=>|\b(?:const|let|var)\s+\w+\s*=|\b(?:def|function)\s+\w+\s*\(|\bselect\b.{1,200}\bfrom\s+\w/i,
];
// A leading question word alone is not enough to inherit a programming topic.
const continuation = /^(?:why|how so|continue|simplify|optimi[sz]e)[?!. ]*$|\b(?:explain|simplify|fix|optimi[sz]e|rewrite|change|run|test|show|improve) (?:it|this|that|them)\b|\binstead[?!.]*$|\b(?:previous|same) (?:one|approach|example)\b/i;
const technicalFollowUp = /\b(?:empty inputs?|null|undefined|edge cases?|the tests?|complexity|runtime|space usage|stack overflow|memory leak)\b|\b(?:does|can|will|why (?:does|did)) (?:it|this|that) (?:work|fail|handle|return|throw|compile|crash|run)\b/i;

function textRoute(mode, text, previous, voice = false) {
    if (mode !== 'smart') return { model: ROUTES[mode] || ROUTES.coding, prompt: text };
    const command = !voice && /^\/(chat|code|reason)\s+(?=\S)/i.exec(text);
    if (command) {
        const override = { chat: ROUTES.chat, code: ROUTES.coding, reason: ROUTES.reasoning };
        return { model: override[command[1].toLowerCase()], prompt: text.slice(command[0].length) };
    }
    const followUp = previous === ROUTES.coding && text.length <= 180 && (continuation.test(text) || technicalFollowUp.test(text));
    return { model: programming.some(pattern => pattern.test(text)) || followUp ? ROUTES.coding : ROUTES.chat, prompt: text };
}

function validModelId(id) {
    return typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}$/.test(id)
        && !id.includes('..') && !id.includes('//') && !/fai_/i.test(id);
}

function freeAiVisionCatalog(body) {
    if (!Array.isArray(body?.data) || body.data.length > 4096) throw new Error('Invalid FreeAI model list');
    const matches = body.data.filter(model => model?.id === ROUTES.coding);
    const model = matches[0];
    const vision = [];
    // Duplicate and conflicting rows are never authoritative.
    if (matches.length === 1 && model.free === true && model.capabilities?.vision === true
        && model.capabilities?.streaming !== false && model.capabilities?.tool_selection_only !== true) {
        const entry = { id: ROUTES.coding };
        if (Number.isSafeInteger(model.max_output_tokens) && model.max_output_tokens > 0) entry.maxOutputTokens = model.max_output_tokens;
        if (Number.isSafeInteger(model.context_length) && model.context_length > 0) entry.contextLength = model.context_length;
        vision.push(entry);
    }
    return { provider: 'freeai', vision };
}

// An extra reasoning pass dominated time to first text on short FreeAI
// questions. It helped with word problems and implementation tasks. Keep
// those, visual inputs and explicit reasoning requests on provider defaults.
// Spoken arithmetic and code tracing can look like short factual prompts.
const technicalReasoning = /\d\s*(?:[-+*/×÷]|plus|minus|times|divided by)\s*\d|\b(?:minus|multiplied by|divided by|how long|difference in|what (?:will|does) .{0,60}(?:print|return|output)|time complexity|trace|find the bug|deduplicate|preserv(?:e|ing) order)\b/i;
const needsReasoning = /\b(?:calculate|compute|how many|how much|percent(?:age)?|subtract|remaining|implement|debug|optimi[sz]e|solve|prove|derive|step.by.step|reason through|write (?:the |a )?(?:function|code|query|program))\b|```|%/i;

function preferDirectReply(request, responseMode) {
    if (responseMode !== 'instant' && responseMode !== 'balanced') return false;
    if (request.model !== ROUTES.chat && request.model !== ROUTES.coding) return false;
    const prompt = request.messages?.at(-1)?.content;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 480 || needsReasoning.test(prompt) || technicalReasoning.test(prompt)) return false;
    return true;
}

// FreeAI shares one output budget between internal reasoning and visible text.
// Omit both fields unless the user opted into a cap. The benchmark runs outside
// the app's fetch middleware and uses the same policy.
function applyFreeAiOutputPolicy(request, usageGuard, catalogLimit, responseMode) {
    delete request.max_tokens;
    delete request.max_completion_tokens;
    if (preferDirectReply(request, responseMode)) request.reasoning = { enabled: false };
    if (usageGuard === true) {
        const cap = 1024;
        request.max_tokens = Number.isSafeInteger(catalogLimit) && catalogLimit > 0 ? Math.min(cap, catalogLimit) : cap;
        if (request.model === ROUTES.reasoning) request.reasoning_effort = 'low';
    }
    return request;
}

function validFreeAiSetting(key, value) {
    switch (key) {
        case 'freeaiRoute': return freeAiModes.includes(value);
        case 'freeaiVisionModel': return value === ''; // Clear legacy screenshot overrides.
        case 'freeaiSpeech': return ['local', 'groq'].includes(value);
        case 'freeaiReviewSpeech':
        case 'freeaiShareContext': return typeof value === 'boolean';
        default: return false;
    }
}

module.exports = { FREEAI_CHAT_URL, FREEAI_MODELS_URL, ROUTES, textRoute, validModelId, freeAiVisionCatalog, applyFreeAiOutputPolicy, validFreeAiSetting };
