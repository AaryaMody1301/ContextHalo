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

test('local token fitting evicts a complete old turn and keeps the newest question and answer together', async () => {
    const messages = [
        { role: 'system', content: 'Use the notes.' },
        { role: 'user', content: 'old '.repeat(2000) }, { role: 'assistant', content: 'obsolete' },
        { role: 'user', content: 'What is the total?' }, { role: 'assistant', content: '37' },
        { role: 'user', content: 'Subtract five.' },
    ];
    const result = await fitLocalRequest({ messages }, messages, 4096, async text => text.length);
    assert.deepEqual(result.messages, [messages[0], ...messages.slice(-3)]);
});

test('a small local vision model can shorten output to retain the full question and required instructions', async () => {
    const messages = [{ role: 'system', content: 'Required policy.' },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,test' } },
            { type: 'text', text: 'Read the exact code.' }] }];
    const result = await fitLocalRequest({ messages, max_tokens: 768 }, messages, 4096, async () => 930);
    assert.deepEqual(result.messages, messages);
    assert.ok(result.max_tokens >= 256 && result.max_tokens + 930 + 512 + 2048 <= 4096);
    await assert.rejects(fitLocalRequest({ messages }, messages, 4096, async () => 1550), /exceed.*context/);
});

test('an oversized optional context must not erase a usable local follow-up or leave a partial fact', async () => {
    const original = [{ role: 'system', content: 'Required' }, { role: 'user', content: 'Count the badges' },
        { role: 'assistant', content: '37' }, { role: 'user', content: 'Now subtract five.' }];
    const system = { role: 'system', content: 'Required\n\nOptional text. '.repeat(500) };
    const request = { messages: [system, ...original.slice(1)] };
    const fitted = await fitLocalRequest(request, original, 4096, async text => text.length);
    assert.deepEqual(fitted.messages, original);
});

test('local requests keep facts and follow-up roles, with explicit formatting ahead of style defaults', async () => {
    const { loadMain } = require('./helpers/native-boundary');
    const { createProviderFetch } = loadMain('src/utils/providerRequestMain.js', {
        '../storage': { getPreferences: () => ({ responseMode: 'detailed', sessionPack: { notes: 'The sample contains 37 labels.' } }) },
        './knowledgeStore': { getEnabledDocuments: () => [] },
    });
    const sent = [];
    const call = createProviderFetch(async (url, init) => {
        if (url.endsWith('/tokenize')) return Response.json({ tokens: [1, 2] });
        sent.push(JSON.parse(init.body)); return new Response('{}');
    });
    const messages = [{ role: 'system', content: 'Answer from the notes.' }, { role: 'user', content: 'How many labels? Number only.' }];
    const ask = () => call('http://127.0.0.1:1234/v1/chat/completions', {
        contextHaloContextTokens: 4096, body: JSON.stringify({ model: 'local', messages }),
    });
    await ask();
    messages.push({ role: 'assistant', content: '37' }, { role: 'user', content: 'Take away five. Who is the owner?' });
    await ask();
    for (const body of sent) {
        const system = body.messages[0].content;
        assert.ok(system.includes('37 labels.'));
        assert.ok(system.lastIndexOf('explicit output format') > system.lastIndexOf('response mode:'));
        assert.match(system, /missing facts/i);
    }
    assert.deepEqual(sent[1].messages.slice(1), messages.slice(1));
    assert.equal(sent[1].messages[0].content.split('37 labels.').length, 2);
});
