// Selection is deterministic and never calls a model to classify another request.
const ROUTES = Object.freeze({ chat: 'auto/chat:free', coding: 'auto/coding:free', reasoning: 'auto/reasoning:free' });
const freeAiModes = ['coding', 'smart', 'chat', 'reasoning'];
const programming = [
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
    if (!voice && /^\/reason\s+\S/i.test(text)) {
        return { model: ROUTES.reasoning, prompt: text.replace(/^\/reason\s+/i, '') };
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
    const models = new Map();
    for (const model of body.data) {
        const id = model?.id;
        if (!validModelId(id)) continue;
        // Reject duplicate IDs, even when only one row claims vision support.
        if (models.has(id) || model.free !== true || model.capabilities?.vision !== true
            || model.capabilities?.streaming === false || model.capabilities?.tool_selection_only === true) {
            models.set(id, null);
            continue;
        }
        const entry = { id };
        if (Number.isSafeInteger(model.max_output_tokens) && model.max_output_tokens > 0) entry.maxOutputTokens = model.max_output_tokens;
        if (Number.isSafeInteger(model.context_length) && model.context_length > 0) entry.contextLength = model.context_length;
        models.set(id, entry);
    }
    const vision = [...models.values()].filter(Boolean);
    return { provider: 'freeai', vision: vision.sort((a, b) => a.id.localeCompare(b.id)) };
}

function validFreeAiSetting(key, value) {
    switch (key) {
        case 'freeaiRoute': return freeAiModes.includes(value);
        case 'freeaiVisionModel': return value === '' || validModelId(value);
        case 'freeaiSpeech': return ['local', 'groq'].includes(value);
        case 'freeaiReviewSpeech':
        case 'freeaiShareContext': return typeof value === 'boolean';
        default: return false;
    }
}

module.exports = { ROUTES, textRoute, validModelId, freeAiVisionCatalog, validFreeAiSetting };
