const test = require('node:test');
const assert = require('node:assert/strict');
const { fitLocalRequest } = require('../src/utils/localRequestBudget');
const tokenize = async text => Math.ceil(text.length / 3);
test('composed local context drops optional material and history while keeping the exact newest question', async () => {
    const original = [{ role: 'system', content: 'Required instructions' }, { role: 'user', content: 'Keep this exact question' }];
    const request = { max_tokens: 4096, messages: [{ role: 'system', content: original[0].content + 'optional '.repeat(3000) },
        { role: 'user', content: 'old '.repeat(3000) }, original[1]] };
    const fitted = await fitLocalRequest(request, original, 4096, tokenize);
    assert.equal(fitted.max_tokens, 768);
    assert.equal(fitted.messages.at(-1).content, original[1].content);
    assert.ok(fitted.messages[0].content.startsWith(original[0].content));
    assert.ok(await tokenize(fitted.messages.map(message => message.role + ': ' + message.content).join('\n')) + 768 + 512 <= 4096);
    assert.equal(request.messages.length, 3);
});
test('local context cannot silently truncate an oversized current question or required instructions', async () => {
    const messages = [{ role: 'user', content: 'question '.repeat(4000) }];
    await assert.rejects(fitLocalRequest({ messages, max_tokens: 4096 }, messages, 4096, tokenize), /exceed.*context/);
    assert.equal(messages[0].content.length, 36000);
});

test('local fetch budgets the composed request using the server tokenizer and running context size', async () => {
    const { loadMain } = require('./helpers/native-boundary');
    const { createProviderFetch } = loadMain('src/utils/providerRequestMain.js', {
        '../storage': { getPreferences: () => ({ responseMode: 'detailed', sessionPack: { notes: 'extra '.repeat(1000) } }) },
    });
    let calls = 0, sent;
    const fetch = createProviderFetch(async (url, init) => {
        if (url.endsWith('/tokenize')) {
            calls++;
            assert.equal(init.headers.Authorization, 'Bearer fixture');
            return new Response(JSON.stringify({ tokens: Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) }));
        }
        sent = JSON.parse(init.body); return new Response('{}');
    });
    const question = 'question '.repeat(1000);
    await fetch('http://127.0.0.1:1234/v1/chat/completions', { contextHaloContextTokens: 4096,
        headers: { Authorization: 'Bearer fixture' }, body: JSON.stringify({ max_tokens: 768, messages: [{ role: 'user', content: question }] }) });
    assert.ok(calls > 1, 'optional context is re-budgeted after composition');
    assert.equal(sent.max_tokens, 768);
    assert.equal(sent.messages.at(-1).content, question);
});
