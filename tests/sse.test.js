const test = require('node:test');
const assert = require('node:assert/strict');
const { readSseJson } = require('../src/utils/sse');
async function collect(chunks) {
    const body = new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } });
    const result = [];
    for await (const event of readSseJson(body)) result.push(event);
    return result;
}
test('SSE preserves split Unicode, CRLF, no-space data and an unterminated final event', async () => {
    const input = Buffer.from('data:{"value":"\u20ac"}\r\n\r\ndata: {"value":2}');
    const result = await collect([...input].map(byte => Uint8Array.of(byte)));
    assert.deepEqual(result, [{value:'\u20ac'}, {value:2}]);
});
test('SSE handles comments, DONE, and reports provider stream errors', async () => {
    assert.deepEqual(await collect([Buffer.from(':keepalive\n\ndata: [DONE]\n\n')]), []);
    await assert.rejects(collect([Buffer.from('data: {"error":{"message":"private-fixture"}}\n\n')]),
        { message: 'The provider reported an error while streaming the answer.' });
    await assert.rejects(collect([Buffer.from('data: private-fixture\n\n')]),
        { name: 'SyntaxError', message: 'The provider sent an invalid JSON stream event.' });
});

test('a stalled upstream cancel cannot hold a completed answer in the conversation queue', async () => {
    let release;
    let cancelled = false;
    const body = new ReadableStream({
        start(controller) { controller.enqueue(Buffer.from('data: {"answer":1}\n\ndata: [DONE]\n\n')); },
        cancel() {
            cancelled = true;
            return new Promise(resolve => { release = resolve; });
        },
    });
    const stream = readSseJson(body);
    assert.deepEqual((await stream.next()).value, { answer: 1 });
    try {
        const end = stream.next();
        await new Promise(resolve => setImmediate(resolve));
        assert.ok(cancelled);
        assert.equal(body.locked, false);
        assert.equal((await end).done, true);
    } finally { release?.(); }
});

test('SSE handles CR-only events immediately and keeps CRLF split across reads as one newline', async () => {
    const bytes = Buffer.from('data: {"one":1}\r\rdata: {\r\ndata: "two":2}\r\n\r\n');
    assert.deepEqual(await collect([...bytes].map(n => Uint8Array.of(n))), [{ one: 1 }, { two: 2 }]);
});

test('cancelling a request also discards unconsumed events from the current packet', async () => {
    const controller = new AbortController();
    const stream = readSseJson(new Response('data: {"ok":1}\n\ndata: {"late":2}\n\n').body, controller.signal);
    assert.deepEqual((await stream.next()).value, { ok: 1 });
    controller.abort();
    await assert.rejects(stream.next(), { name: 'AbortError' });
});
