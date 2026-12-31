const { createHash } = require('node:crypto');
const { parseRetryAfterMs } = require('./requestDeadline');

const HEADERS = { requestsPerMinute: 'x-ratelimit-limit-req-minute', remainingRequestsPerMinute: 'x-ratelimit-remaining-req-minute',
    tokensPerMinute: 'x-ratelimit-limit-tokens-minute', remainingTokensPerMinute: 'x-ratelimit-remaining-tokens-minute' };

function readLimits(headers) {
    const limits = {};
    for (const [name, header] of Object.entries(HEADERS)) {
        const raw = headers.get(header);
        if (raw !== null && /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw))) limits[name] = Number(raw);
    }
    return limits;
}

// A reservation belongs to the request, including timeouts. Text, screen and
// retries share the same window. No key or provider body survives the request.
function createMistralBudget() {
    const buckets = new Map();
    function bucket(key, model) {
        const id = createHash('sha256').update(key).digest('hex') + ':' + model;
        if (!buckets.has(id)) {
            if (buckets.size >= 32) buckets.delete(buckets.keys().next().value);
            buckets.set(id, { starts: [], next: 0, until: 0, limits: {} });
        }
        return buckets.get(id);
    }
    function reserve(key, policy, now) {
        const b = bucket(key, policy.id);
        const rpm = b.limits.requestsPerMinute;
        if (rpm === 0 && now < b.until) return { blocked: true, rateLimits: b.limits };
        b.starts = b.starts.filter(start => start > now - 60000);
        const windowEnd = rpm > 0 && b.starts.length >= rpm ? b.starts[b.starts.length - rpm] + 60000 : 0;
        const retryAt = Math.max(b.next, b.until, windowEnd);
        if (retryAt > now) return { wait: retryAt - now, rateLimits: b.limits, failure: now < b.until ? b.failure : undefined };
        b.failure = undefined;
        b.starts.push(now);
        b.next = now + policy.intervalMs;
        return { allowed: true };
    }
    function observe(key, model, response, now) {
        const b = bucket(key, model);
        const limits = readLimits(response.headers);
        if (limits.requestsPerMinute !== undefined) b.limits = limits;
        const delay = parseRetryAfterMs(response.headers);
        if (response.status === 429 && limits.requestsPerMinute === 0) {
            // Allow a deliberate access recheck after a short negative cache.
            b.until = Math.max(b.until, now + Math.max(60000, delay || 0));
        } else if ([429, 503].includes(response.status) && delay > 0) {
            b.until = Math.max(b.until, now + delay);
        } else if (limits.remainingRequestsPerMinute === 0 && limits.requestsPerMinute > 0 && b.starts.length < limits.requestsPerMinute) {
            // Other clients can use the same account. The header gives no reset time.
            b.until = Math.max(b.until, now + 60000);
        }
        return b;
    }
    return { reserve, observe };
}

module.exports = { createMistralBudget, readLimits, HEADERS };
