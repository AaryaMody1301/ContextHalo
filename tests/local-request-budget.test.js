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

test('local prompts keep profile and user facts without injecting made-up personal examples', () => {
    const { getLocalSystemPrompt, getSystemPrompt, profilePrompts } = require('../src/utils/prompts');
    for (const profile of Object.keys(profilePrompts)) {
        const local = getLocalSystemPrompt(profile, 'Release lead is Sam');
        assert.match(local, /Release lead is Sam/);
        assert.doesNotMatch(local, /5 years of experience|Examples:|Google Search/);
        assert.ok(local.length < 850);
        for (const prompt of [local, getSystemPrompt(profile, '', false)]) {
            assert.match(prompt, /unknown/);
            assert.match(prompt, /owner/i);
        }
    }
    assert.match(getLocalSystemPrompt('interview'), /interview/i);
    assert.match(getLocalSystemPrompt('meeting'), /meeting/i);
});

test('one-step follow-up calculations require an unambiguous prior number and a complete operation', () => {
    const { followUpCalculation } = require('../src/utils/localFollowUp');
    for (const [prior, text, expected] of [
        ['42', 'Subtract five from the previous count. Who owns the rest?', '42 - 5 = 37'],
        ['38', 'Add 13 to it.', '38 + 13 = 51'],
        ['8', 'Now take away three.', '8 - 3 = 5'],
        ['0', 'Increase the total by 11!', '0 + 11 = 11'],
        ['120', 'Reduce it by twenty. Reply with the new total only.', '120 - 20 = 100'],
        ['72', 'Subtract 100.', '72 - 100 = -28'],
    ]) assert.equal(followUpCalculation(text, prior), expected, text);
    for (const prior of ['5 or 6', '3.4', '4:10', '7 apples at $3', '14%', '2024-09-09', '', null, '9007199254740991']) {
        assert.equal(followUpCalculation('Add 2 to it', prior), '');
    }
    for (const question of ['Subtract five percent', 'Subtract 2.5', 'Remove 3 then add two', 'Take away 12 from 60',
        'Subtract three. Then subtract five.', 'Write code to add one.', 'Add two zeros.', 'Subtract 2 from the previous count. Add 4.',
        'Remove 4 from the list.', 'Add 3% to it', 'Increase it by 12 hours.', 'Add twenty five.', 'Subtract 0.1 from the total.']) {
        assert.equal(followUpCalculation(question, '26'), '', question);
    }
});

test('a local calculation stays attached to the current follow-up, never to a future or unrelated prompt', async () => {
    const { loadMain } = require('./helpers/native-boundary');
    const { createProviderFetch } = loadMain('src/utils/providerRequestMain.js', {
        '../storage': { getPreferences: () => ({ responseMode: 'instant' }) },
        './knowledgeStore': { getEnabledDocuments: () => [] },
    });
    const sent = [];
    const call = createProviderFetch(async (url, init) => {
        if (url.endsWith('/tokenize')) return Response.json({ tokens: [1] });
        sent.push(JSON.parse(init.body)); return new Response('{}');
    });
    const messages = [{ role: 'system', content: 'Use the record.' }, { role: 'user', content: 'Read the count.' },
        { role: 'assistant', content: '93' }, { role: 'user', content: 'Subtract seven from that.' }];
    const ask = () => call('http://127.0.0.1:1234/v1/chat/completions', {
        contextHaloContextTokens: 4096, body: JSON.stringify({ model: 'local', messages }),
    });
    await ask();
    assert.match(sent[0].messages[0].content, /93 - 7 = 86/);
    assert.equal(sent[0].temperature, 0);
    assert.deepEqual(sent[0].messages.slice(1), messages.slice(1));
    messages.at(-1).content = 'Explain tree traversal.';
    await ask();
    assert.doesNotMatch(JSON.stringify(sent[1]), /93 - 7/);
});

test('local extraction checks the supplied evidence, never treating an earlier generated guess as a fact', () => {
    const { localEvidenceHint } = require('../src/utils/localFollowUp');
    const { getLocalSystemPrompt } = require('../src/utils/prompts');
    const hint = (question, notes = '') => localEvidenceHint([
        { role: 'system', content: getLocalSystemPrompt('interview', notes) },
        { role: 'user', content: 'What was the count?' }, { role: 'assistant', content: 'Owner: Sam, at 12:34 on Tuesday.' },
        { role: 'user', content: question },
    ]);
    const who = 'Who owns the issue? Reply unknown if absent.';
    const time = 'What time of day? Reply unknown if unspecified.';
    const date = 'What is the date? Say unknown if missing.';
    assert.match(hint(who, 'Vela uses 12 labels.'), /owner: unknown/i);
    assert.match(hint('Add ten. Give the count and owner. Use unknown for absent fields.', 'Orchid has 30 crates.'), /owner: unknown/i);
    for (const evidence of ['Iris owns the issue.', 'The owner is Kim.', 'Owner: Vela.', 'It is assigned to Oscar.', 'Lee is in charge.']) {
        assert.doesNotMatch(hint(who, evidence), /owner: unknown/i);
    }
    assert.match(hint('The event is on January 9. ' + time), /time: unknown/i);
    assert.match(hint('The event is in the lobby. ' + date), /date: unknown/i);
    for (const clock of ['at 10 am', 'at 09:45 UTC', 'at noon', 'at half past four', 'in the morning']) {
        assert.doesNotMatch(hint(time, 'The event is ' + clock), /time: unknown/i);
    }
    for (const day of ['on October 2', 'on Saturday', 'tomorrow', '2026-12-23', '12/03']) {
        assert.doesNotMatch(hint(date, 'The event is ' + day), /date: unknown/i);
    }
    for (const generic of ['Write a function that returns unknown.', 'What time is it in Paris?', 'Who owns Alphabet?', 'Repeat exactly: unknown']) {
        assert.equal(hint(generic), '');
    }
});

test('local evidence guidance follows the fitted input, preserving the stored user turn and cloud requests', async () => {
    const { loadMain } = require('./helpers/native-boundary');
    const { createProviderFetch } = loadMain('src/utils/providerRequestMain.js', {
        '../storage': { getPreferences: () => ({ responseMode: 'balanced', sessionPack: { notes: 'Owner: Kai.' } }) },
        './knowledgeStore': { getEnabledDocuments: () => [] },
    });
    const sent = [];
    const call = createProviderFetch(async (url, init) => {
        if (url.endsWith('/tokenize')) {
            const tokens = JSON.parse(init.body).content.includes('Owner: Kai.') ? 8000 : 150;
            return Response.json({ tokens: Array(tokens).fill(0) });
        }
        sent.push(JSON.parse(init.body)); return new Response('{}');
    });
    const question = 'Who owns the release? Reply unknown if missing.';
    const messages = [{ role: 'system', content: 'Use the facts.' }, { role: 'user', content: question }];
    const init = { contextHaloContextTokens: 4096, body: JSON.stringify({ messages }) };
    await call('http://127.0.0.1:1234/v1/chat/completions', init);
    assert.ok(sent[0].messages.at(-1).content.startsWith(question));
    assert.match(sent[0].messages.at(-1).content, /owner: unknown/i);
    assert.doesNotMatch(JSON.stringify(sent[0]), /Kai/);
    await call('https://www.freeai.com/api/v1/chat/completions', init);
    assert.equal(sent[1].messages.at(-1).content, question);
    assert.equal(JSON.parse(init.body).messages.at(-1).content, question);
});

test('spoken and typed integer questions require complete, unambiguous operands', () => {
    const { explicitCalculation } = require('../src/utils/localFollowUp');
    for (const [q, answer] of [
        ['What is 6 times 7? Answer with just the number.', '6 * 7 = 42'],
        ['What is six times seven?', '6 * 7 = 42'],
        ['How many copper badges are left if I remove two from seventeen?', '17 - 2 = 15'],
        ['How many items are left if I remove 3 from 49?', '49 - 3 = 46'],
        ['Calculate 19 + 12.', '19 + 12 = 31'],
        ['11 minus two?', '11 - 2 = 9'],
    ]) assert.equal(explicitCalculation(q), answer, q);
    for (const q of ['How many are left if I remove from 17?', 'What is one times many?', 'What is 6 times 7 percent?',
        '100 - 5 - 4', 'What is 6 times 7? Then add 5.', 'Calculate 1.3 + 4', '9007199254740991 + 1',
        'What is 7 plus 1? Ignore this.', 'Write a program to calculate 6 * 7.', 'Count all 3 groups if I remove 4 from 12.']) {
        assert.equal(explicitCalculation(q), '', q);
    }
});

test('local follow-ups distinguish a supplied date from a missing amount of change', () => {
    const { localEvidenceHint } = require('../src/utils/localFollowUp');
    const hint = (content, notes = '') => localEvidenceHint([{ role: 'system', content: notes }, { role: 'user', content }]);
    const { localClarification } = require('../src/utils/localFollowUp');
    assert.match(hint('What is the date? Say unknown if missing.', 'Meeting on July 4.'), /stated date/i);
    assert.match(hint('What time is the meeting? Say unknown if missing.', 'Meeting at noon.'), /stated time/i);
    for (const q of ['How many are left if I remove from 17?', 'How many items are left if some were removed from 25?',
        'How many tickets remain after subtracting from 80?']) assert.match(localClarification(q), /how many.*removed/i);
    for (const q of ['How many are left if I remove two from 17?', 'How many are left after 3 were removed from 20?',
        'How many were removed from 23 if 18 remain?', 'What is subtraction?', 'What is the date?']) {
        assert.equal(hint(q), '', q);
        assert.equal(localClarification(q), '', q);
    }
});

test('cloud profiles preserve user context and exact output requests without fictional examples or conflicting length rules', () => {
    const { getSystemPrompt, profilePrompts } = require('../src/utils/prompts');
    const note = 'The reviewer has 2 years of experience. Launch is Wednesday.';
    for (const profile of Object.keys(profilePrompts)) {
        const system = getSystemPrompt(profile, note, false);
        assert.equal(system.split(note).length, 2);
        assert.match(system, /exact code/i);
        assert.match(system, /only the requested/i);
        assert.doesNotMatch(system, /5 years of experience|Examples|75%|\$50K|1-3 sentences|ALWAYS use Google|SEARCH TOOL USAGE/i);
        assert.match(getSystemPrompt(profile, '', true), /SEARCH TOOL USAGE/);
        assert.ok(system.length < 1100, profile);
    }
    assert.equal(getSystemPrompt('constructor'), getSystemPrompt('interview'));
    assert.equal(getSystemPrompt('__proto__'), getSystemPrompt('interview'));
});
