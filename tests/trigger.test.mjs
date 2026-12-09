// trigger/worker.js: the job started only where theSiegs' source commit differs from the published list's, or where
// none is published; nothing started where a request failed; the start's request as GitHub's API wants it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { look } from '../trigger/worker.js';

/** A fetch answering from replies by address; each request noted */
function fake(replies) {
    const asked = [];
    const get = async (url, init = {}) => {
        asked.push({ url, init });
        const r = replies[url.replace(/^.*\//, '')];
        if (r instanceof Error) {
            throw r;
        }
        return { ok: r.status < 300, status: r.status, json: async () => r.body, text: async () => JSON.stringify(r.body || '') };
    };
    return { get, asked };
}
const env = { GITHUB_TOKEN: 'token' };
const stats = (commit) => ({ status: 200, body: { source_commit: commit } });
const published = (commit) => ({ status: 200, body: { source: commit } });

test('the same source: nothing started', async () => {
    const f = fake({ 'stats.json': stats('abc'), 'aislist.json': published('abc') });
    assert.equal(await look(env, f.get), 'unchanged');
    assert.equal(f.asked.length, 2);
});

test('a newer source: the job started, as GitHub\'s API wants', async () => {
    const f = fake({ 'stats.json': stats('def'), 'aislist.json': published('abc'), dispatches: { status: 204 } });
    assert.equal(await look(env, f.get), 'started');
    const start = f.asked[2];
    assert.equal(start.url, 'https://api.github.com/repos/aktiwers/bolli-aislist/actions/workflows/aislist.yml/dispatches');
    assert.equal(start.init.method, 'POST');
    assert.equal(start.init.headers.Authorization, 'Bearer token');
    assert.ok(start.init.headers['User-Agent']);
    assert.deepEqual(JSON.parse(start.init.body), { ref: 'main' });
});

test('FORCE (trying the token): the job started though the source is the same', async () => {
    const f = fake({ 'stats.json': stats('abc'), 'aislist.json': published('abc'), dispatches: { status: 204 } });
    assert.equal(await look({ ...env, FORCE: '1' }, f.get), 'started');
});

test('nothing published yet: the job started', async () => {
    const f = fake({ 'stats.json': stats('def'), 'aislist.json': { status: 404 }, dispatches: { status: 204 } });
    assert.equal(await look(env, f.get), 'started');
});

test('the source not readable, or the start refused: an error, nothing more asked', async () => {
    const down = fake({ 'stats.json': new Error('network'), 'aislist.json': published('abc') });
    await assert.rejects(look(env, down.get), /network/);
    assert.equal(down.asked.filter((a) => /dispatches/.test(a.url)).length, 0);
    const refused = fake({ 'stats.json': stats('def'), 'aislist.json': published('abc'), dispatches: { status: 401, body: { message: 'Bad credentials' } } });
    await assert.rejects(look(env, refused.get), /HTTP 401/);
});
