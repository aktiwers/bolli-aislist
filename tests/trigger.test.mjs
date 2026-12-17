// trigger/worker.js: the job started only where AiSList's two lists' version (their files' hashes in GitHub's listing)
// differs from the published list's, or where none is published, and its run named by it; not while one for that
// version runs, nor after three for it failed; nothing started where a request failed; a folder or a list gone started
// as "missing" (its run fails and is mailed, three times); the listing and the start asked as GitHub's API wants, with
// the token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { look } from '../trigger/worker.js';

/** A fetch answering from replies by the address's last part (without its query); each request noted */
function fake(replies) {
    const asked = [];
    const get = async (url, init = {}) => {
        asked.push({ url, init });
        const r = replies[url.replace(/\?.*$/, '').replace(/^.*\//, '')] || { status: 404 };
        if (r instanceof Error) {
            throw r;
        }
        return { ok: r.status < 300, status: r.status, json: async () => r.body, text: async () => JSON.stringify(r.body || '') };
    };
    return { get, asked };
}
const env = { GITHUB_TOKEN: 'token' };
// (a version in the trigger's form: each of the two files' hash, its first 12 characters)
const SHA = { abc: ['a'.repeat(40), 'b'.repeat(40)], def: ['d'.repeat(40), 'e'.repeat(40)] };
const VERSION = { abc: 'a'.repeat(12) + '.' + 'b'.repeat(12), def: 'd'.repeat(12) + '.' + 'e'.repeat(12) };
const listing = (v) => ({ status: 200, body: [{ name: 'aislist_blocklist.txt', sha: 'f'.repeat(40) },
    { name: 'aislist_blocklist_channelids.txt', sha: SHA[v][0] }, { name: 'aislist_warnlist_channelids.txt', sha: SHA[v][1] }] });
const published = (v) => ({ status: 200, body: { source: VERSION[v] } });
const runs = (...list) => ({ status: 200, body: { workflow_runs: list.map(([v, status, conclusion]) => ({ display_title: 'aislist ' + VERSION[v], status, conclusion })) } });
const started = (f) => f.asked.filter((a) => /dispatches$/.test(a.url));

test('the same source: nothing more asked, nothing started', async () => {
    const f = fake({ AiSList: listing('abc'), 'aislist.json': published('abc') });
    assert.equal(await look(env, f.get), 'unchanged');
    assert.equal(f.asked.length, 2);
});

test('a newer source: the job started for it, as GitHub\'s API wants', async () => {
    const f = fake({ AiSList: listing('def'), 'aislist.json': published('abc'), runs: runs(['abc', 'completed', 'success']), dispatches: { status: 204 } });
    assert.equal(await look(env, f.get), 'started');
    const [start] = started(f);
    assert.equal(start.url, 'https://api.github.com/repos/aktiwers/bolli-aislist/actions/workflows/aislist.yml/dispatches');
    assert.equal(start.init.method, 'POST');
    assert.equal(start.init.headers.Authorization, 'Bearer token');
    assert.ok(start.init.headers['User-Agent']);
    assert.deepEqual(JSON.parse(start.init.body), { ref: 'main', inputs: { source: VERSION.def } });
    assert.equal(f.asked.find((a) => /AiSList\/contents\/AiSList/.test(a.url)).init.headers.Authorization, 'Bearer token', 'the listing asked with the token');
    assert.equal(f.asked.find((a) => /\/runs\?/.test(a.url)).init.headers.Authorization, 'Bearer token', 'the runs asked with the token');
});

test('nothing published yet: the job started', async () => {
    const f = fake({ AiSList: listing('def'), 'aislist.json': { status: 404 }, runs: runs(), dispatches: { status: 204 } });
    assert.equal(await look(env, f.get), 'started');
});

test('a run for that commit under way: none more; three failed for it: left alone until another commit; two failed: once more', async () => {
    const base = { AiSList: listing('def'), 'aislist.json': published('abc'), dispatches: { status: 204 } };
    const running = fake({ ...base, runs: runs(['def', 'in_progress', null]) });
    assert.equal(await look(env, running.get), 'under way');
    assert.equal(started(running).length, 0);
    const failed = fake({ ...base, runs: runs(['def', 'completed', 'failure'], ['def', 'completed', 'failure'], ['def', 'completed', 'failure']) });
    assert.equal(await look(env, failed.get), 'given up');
    assert.equal(started(failed).length, 0);
    const twice = fake({ ...base, runs: runs(['def', 'completed', 'failure'], ['def', 'completed', 'failure'], ['abc', 'completed', 'failure']) });
    assert.equal(await look(env, twice.get), 'started');
});

test('FORCE (trying the token): the job started though the source is the same', async () => {
    const f = fake({ AiSList: listing('abc'), 'aislist.json': published('abc'), runs: runs(), dispatches: { status: 204 } });
    assert.equal(await look({ ...env, FORCE: '1' }, f.get), 'started');
});

test('the listing not readable or without a list, the runs not readable, or the start refused: an error, nothing started', async () => {
    const down = fake({ AiSList: new Error('network'), 'aislist.json': published('abc') });
    await assert.rejects(look(env, down.get), /network/);
    assert.equal(started(down).length, 0);
    const limited = fake({ AiSList: { status: 403, body: { message: 'rate limit' } }, 'aislist.json': published('abc') });
    await assert.rejects(look(env, limited.get), /HTTP 403/);
    const noRuns = fake({ AiSList: listing('def'), 'aislist.json': published('abc'), runs: { status: 401 } });
    await assert.rejects(look(env, noRuns.get), /HTTP 401/);
    assert.equal(started(noRuns).length, 0);
    const refused = fake({ AiSList: listing('def'), 'aislist.json': published('abc'), runs: runs(), dispatches: { status: 401, body: { message: 'Bad credentials' } } });
    await assert.rejects(look(env, refused.get), /HTTP 401/);
});

test('a list or the folder gone: the job started as "missing" (it fails and is mailed), three times, then left alone', async () => {
    const one = [{ name: 'aislist_blocklist_channelids.txt', sha: 'a'.repeat(40) }];
    for (const listed of [{ status: 200, body: one }, { status: 404, body: { message: 'Not Found' } }, { status: 200, body: { name: 'AiSList', type: 'file' } }]) {
        const f = fake({ AiSList: listed, 'aislist.json': published('abc'), runs: runs(), dispatches: { status: 204 } });
        assert.equal(await look(env, f.get), 'started');
        assert.deepEqual(JSON.parse(started(f)[0].init.body).inputs, { source: 'missing' });
    }
    const failed = { status: 200, body: { workflow_runs: [1, 2, 3].map(() => ({ display_title: 'aislist missing', status: 'completed', conclusion: 'failure' })) } };
    const gone = fake({ AiSList: { status: 200, body: one }, 'aislist.json': published('abc'), runs: failed, dispatches: { status: 204 } });
    assert.equal(await look(env, gone.get), 'given up');
    assert.equal(started(gone).length, 0);
    // (the listing wrong and the files there: its runs succeed, and still three are all)
    const done = { status: 200, body: { workflow_runs: [1, 2, 3].map(() => ({ display_title: 'aislist missing', status: 'completed', conclusion: 'success' })) } };
    const wrong = fake({ AiSList: { status: 404, body: {} }, 'aislist.json': published('abc'), runs: done, dispatches: { status: 204 } });
    assert.equal(await look(env, wrong.get), 'given up');
    // (and a version that is there is not given up for runs of it that succeeded)
    const fine = fake({ AiSList: listing('def'), 'aislist.json': published('abc'), runs: runs(...[1, 2, 3].map(() => ['def', 'completed', 'success'])), dispatches: { status: 204 } });
    assert.equal(await look(env, fine.get), 'started');
});
