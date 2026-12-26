// Give small local models a checked arithmetic fact for a single explicit
// change. Never guess the unit, operand or sequence of a compound request.
const smallNumbers = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const change = /^(?:please )?(?:now )?(add|subtract|take away|remove) (\w+)(?: (to|from) (?:it|that|this|(?:the )?(?:(?:last|previous|prior|current) )?(?:count|number|result|total|value)))?$/;
const byAmount = /^(?:please )?(?:now )?(increase|decrease|reduce) (?:it|that|this|(?:the )?(?:(?:last|previous|prior|current) )?(?:count|number|result|total|value)) by (\w+)$/;

function numberValue(token) {
    return /^(?:0|[1-9]\d{0,15})$/.test(token) ? Number(token) : smallNumbers.indexOf(token);
}

function equation(left, operation, right) {
    const result = operation === '+' ? left + right : operation === '-' ? left - right : left * right;
    if (right < 0 || ![left, right, result].every(Number.isSafeInteger)) return '';
    return `${left} ${operation} ${right} = ${result}`;
}

function explicitCalculation(question) {
    if (typeof question !== 'string' || question.length > 300) return '';
    const text = question.toLowerCase().trim().replace(/[?!.](?:\s+answer with just the number\.?)?$/, '');
    const removal = /^how many (?:[a-z]+ ){0,4}are left if i remove (\w+) from (\w+)$/.exec(text);
    const pair = /^(?:what is |calculate )?(\w+)\s*(\+|-|\*|×| times | plus | minus )\s*(\w+)$/.exec(text);
    if (!removal && !pair) return '';
    const left = numberValue(removal ? removal[2] : pair[1]);
    const right = numberValue(removal ? removal[1] : pair[3]);
    const symbol = removal ? '-' : pair[2].trim();
    return left < 0 ? '' : equation(left, { plus: '+', minus: '-', times: '*', '×': '*' }[symbol] || symbol, right);
}

function followUpCalculation(question, previous) {
    if (typeof previous !== 'string' || !/^-?(?:0|[1-9]\d{0,15})$/.test(previous.trim())) return '';
    if (typeof question !== 'string' || question.length > 500) return '';
    const [command, ...rest] = question.toLowerCase().trim().split(/[.!?](?:\s+|$)/);
    if (rest.some(line => /\d|\b(?:then|add|subtract|remove|take away|increase|decrease|reduce|multiply|divide|plus|minus|percent|double|half|instead|except)\b/.test(line))) return '';
    const match = change.exec(command) || byAmount.exec(command);
    if (!match) return '';
    const [, operation, operand, direction] = match;
    const add = operation === 'add' || operation === 'increase';
    if (direction && direction !== (add ? 'to' : 'from')) return '';
    return equation(Number(previous), add ? '+' : '-', numberValue(operand));
}

// Small local models can treat a project name as an owner, or fill in a
// missing clock time from a date. Give a narrow extraction cue only when the
// user explicitly asks for unknowns. Never insert names, dates or times here.
const ownerEvidence = /\b(?:owns|owned by|owner\s+is|assigned to|in charge|responsible for|belongs? to|led by|managed by|leads|takes ownership)\b|\bowner\s*[:=\-]/i;
const timeEvidence = /\b(?:noon|midnight|morning|afternoon|evening|tonight|o['’]clock|half past|quarter (?:to|past)|(?:at|by) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))\b|\d(?:[:.]\d\d|\s*[ap]\.?m\b)/i;
const dateEvidence = /\b(?:today|tomorrow|yesterday|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\d[.\/-]\d/i;

// An incomplete count question is safer to clarify than to let a small
// model guess a dropped operand. Only match a missing change, never a value.
function localClarification(question) {
    const missing = /^how many (?:[a-z]+ ){0,4}(?:are left|remain) (?:if|after) (?:(?:i|we|you|some) )?(?:(?:were|was) )?(?:remov(?:e|ed|ing)|subtract(?:ed|ing)?|deduct(?:ed|ing)?) from (\d+)[?.! ]*$/i;
    const match = typeof question === 'string' && question.length <= 200 && missing.exec(question.trim());
    return match ? 'How many were removed from ' + match[1] + '?' : '';
}

function localEvidenceHint(messages) {
    const user = messages.at(-1);
    const q = user?.content;
    if (user?.role !== 'user' || typeof q !== 'string') return '';
    if (!/\bunknown\b/i.test(q)) return '';
    const owner = /\b(?:who owns|owned by whom|owner)\b/i.test(q);
    const time = /\b(?:what time|time of day|start time|clock time)\b/i.test(q);
    const date = /\b(?:what (?:is |was )?(?:the )?date|due date|which day)\b/i.test(q);
    if (!owner && !time && !date) return '';
    const evidence = messages.filter(item => item.role !== 'assistant' && typeof item.content === 'string')
        .map(item => item.content.replace(/\bwho owns\b/gi, '')).join('\n');
    const hints = [];
    if (owner) {
        if (ownerEvidence.test(evidence)) hints.push('Use the stated owner if explicitly assigned.');
        else hints.push('Owner: unknown. No explicit assignment was supplied.');
    }
    if (time) hints.push(timeEvidence.test(evidence) ? 'Use the stated time if given.' : 'Time: unknown. No clock time was supplied.');
    if (date) hints.push(dateEvidence.test(evidence) ? 'Use the stated date if given.' : 'Date: unknown. No date was supplied.');
    return hints.length ? '\nEvidence check: ' + hints.join(' ') : '';
}

module.exports = { explicitCalculation, followUpCalculation, localEvidenceHint, localClarification };
