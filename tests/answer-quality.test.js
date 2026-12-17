const test = require('node:test');
const assert = require('node:assert/strict');
const { loadMain } = require('./helpers/native-boundary');
const { geminiFixture } = require('./helpers/gemini-fixture');
const { documents, missing } = require('./helpers/retrieval-cases-v1.json');
const { chunkText } = require('../src/utils/knowledgeCore');

const library = documents.map(([title, ...passages], index) => ({
    id: String(index), title,
    chunks: passages.map(([text], i) => ({ id: 'chunk-' + (i + 1), index: i, text })),
}));

// Synthetic development cases. These measure evidence selection, not generated answer correctness.
test('local and opted-in hosted queries meet the excerpt and no-evidence thresholds on retrieval v1', t => {
    const rag = loadMain('src/utils/knowledgeRagMain.js', { './knowledgeStore': { getEnabledDocuments: () => library } });
    for (const scope of ['local', 'cloud']) {
        const query = text => rag.retrieveContext(text, { scope, limit: 3 }, { cloudKnowledgeEnabled: scope === 'cloud' });
        let hits = 0;
        let count = 0;
        for (const [, ...passages] of documents) {
            for (const [text, ...questions] of passages) {
                for (const question of questions) {
                    count++;
                    if (query(question).includes(text)) hits++;
                    assert.equal(rag.retrieveContext(question, { scope: 'cloud' }, {}), '');
                }
            }
        }
        const abstained = missing.filter(question => !query(question)).length;
        t.diagnostic(scope + ' top three ' + hits + '/' + count + ', no evidence ' + abstained + '/' + missing.length);
        assert.equal(count, 90);
        assert.equal(missing.length, 30);
        assert.ok(hits >= 81 && abstained >= 27);
    }
});

test('an ambiguous follow-up prefers the last user question over model text and unrelated session notes', () => {
    const prefs = { sessionPack: { goal: 'payment operations' }, cloudKnowledgeEnabled: true };
    const rag = loadMain('src/utils/knowledgeRagMain.js', {
        './knowledgeStore': { getEnabledDocuments: () => library }, '../storage': { getPreferences: () => prefs },
    });
    const history = [
        { role: 'user', content: 'When are rail tickets subject to approval?' },
        { role: 'assistant', content: 'Reading rooms offer reservations.' },
        { role: 'user', content: 'Does that still apply?' },
    ];
    const prompt = rag.augmentMessages(history, 'local', prefs)[0].content;
    assert.match(prompt, /Rail tickets/);
    assert.doesNotMatch(prompt, /Reading rooms|payment operations/);
    const contents = history.map(({ role, content }) => ({ role, parts: [{ text: content }] }));
    assert.equal(rag.augmentGenerateParams({ contents }).config.systemInstruction.parts[0].text, prompt);
    assert.equal(rag.retrieveContext('How much is a flight to Berlin?', { scope: 'cloud' }, prefs), '');
});

for (const provider of ['byok', 'groq', 'mistral']) {
    test(provider + ' typed answer and history reference the same excerpt and never inherit it on an unrelated turn', async t => {
        const sent = [];
        const quote = 'Kestrel invoices require a second reviewer.';
        const f = geminiFixture({
            model: 'gemini-4-hydrogen', preferences: { cloudKnowledgeEnabled: true },
            knowledgeDocuments: [{ id: 'a'.repeat(24), title: 'Billing', chunks: chunkText(quote) }],
            generate: params => { sent.push(params); return { text: 'Two reviewers [S1]', candidates: [{ finishReason: 'STOP' }] }; },
            fetch: async (_url, init) => {
                sent.push(JSON.parse(init.body));
                return new Response('data:{"choices":[{"delta":{"content":"Two reviewers [S1]"},"finish_reason":"stop"}]}\n\ndata:[DONE]\n\n');
            },
        });
        t.after(() => f.close());
        assert.equal((await f.start(provider, { screenOnly: true })).success, true);
        const first = await f.call('send-text-message', 'Who reviews Kestrel invoices?');
        assert.ok(first.success, first.error);
        assert.ok(JSON.stringify(sent[0]).includes(quote));
        const [, , metadata] = f.events.find(([name]) => name === 'new-response');
        const saved = f.events.find(([name]) => name === 'save-conversation-turn')[1].turn;
        assert.equal(metadata.sources[0].title, 'Billing');
        assert.deepEqual(saved.sources, metadata.sources);
        assert.equal(JSON.stringify(saved).includes(quote), false);
        const second = await f.call('send-text-message', 'Where is Paris?');
        assert.ok(second.success, second.error);
        assert.equal(f.events.findLast(([name]) => name === 'new-response')[2].sources, undefined);
        assert.equal(JSON.stringify(sent[1]).includes(quote), false);
    });
}
