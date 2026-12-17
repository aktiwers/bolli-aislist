// AiSList's lists packed for the TV (build.mjs): the hash pinned to known values (UTF-16 code units, so an emoji's
// two halves); AiSList's id lists read from small fixtures (a BOM, comments, CRLF, a duplicate, an invalid id) and
// theSiegs' names (an empty name, names trimmed and otherwise kept); a name cleaned as theSiegs' lists cleaned it; the
// lists' version as the trigger makes it; the file's header, counts, sorted unique arrays and size, a channel on both
// lists kept on the blocklist only; names.tsv kept from one build to the next; YouTube's Data API asked for the
// channels without a name and for the day's seventh, 50 a request, its key in a header, its quota and its refusal;
// pack and unpack round-tripping; a published aislist.json of the same lists leaving everything as it is; and the
// checks that abort without writing. No request leaves this machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askNames, blobSha, cleanName, hash, main, pack, parseIds, parseTsv, sourceOf, unpack } from '../build.mjs';

const BUILD = fileURLToPath(new URL('../build.mjs', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const BLOCK_FILE = path.join(FIXTURES, 'aislist_blocklist_channelids.txt');
const WARN_FILE = path.join(FIXTURES, 'aislist_warnlist_channelids.txt');
const SOURCE = sourceOf(fs.readFileSync(BLOCK_FILE), fs.readFileSync(WARN_FILE));
// (its day's seventh, hash(id) % 7 === 5: UCeee… and UCggg…)
const BUILT = 1796700000;
const PREVIOUS = 'https://example.test/list/aislist.json';
const ID = (c) => 'UC' + c.repeat(22);
const A = ID('a'), B = ID('b'), C = ID('c'), D = ID('d'), E = ID('e'), BOTH = 'UC-_-_-_-_-_-_-_-_-_-_-_', I = ID('i');
const F = ID('f'), G = ID('g'), H = ID('h');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aislist-'));
const sorted = (a) => a.every((v, i) => i === 0 || a[i - 1] < v);
const hashes = (...s) => s.map(hash).sort((a, b) => a - b);
const reply = (status, body) => ({
    ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body),
    arrayBuffer: async () => Buffer.from(JSON.stringify(body))
});
/** A fetch for what no test may ask */
const refuse = async (url) => {
    throw new Error('not to be asked: ' + url);
};
/** YouTube's Data API as a fetch: channels (id → name; absent: no such channel); fail: answers given first, one a
 * request; every request noted (its ids, address and key). other: the fetch for every other address */
function youtube(channels, fail = [], other = refuse) {
    const asked = [];
    const get = async (url, init = {}) => {
        if (!url.startsWith('https://www.googleapis.com/youtube/v3/channels?')) {
            return other(url, init);
        }
        const ids = new URL(url).searchParams.get('id').split(',');
        asked.push({ ids, url, key: init.headers['X-Goog-Api-Key'] });
        const f = fail.shift();
        if (f instanceof Error) {
            throw f;
        }
        return f || reply(200, { items: ids.filter((id) => id in channels).map((id) => ({ id, snippet: { title: channels[id] } })) });
    };
    return { get, asked };
}
/** The published aislist.json as a fetch (null: none, 404) */
const published = (json, other = refuse) => async (url, init) => (url === PREVIOUS ? (json ? reply(200, json) : reply(404, {})) : other(url, init));
/** Runs main() with its console quiet: its exit code, what it printed, the files it wrote */
async function run(argv, deps) {
    const [log, error] = [console.log, console.error];
    const lines = [];
    console.log = console.error = (s) => lines.push(String(s));
    try {
        return { code: await main(argv, deps), lines };
    } finally {
        [console.log, console.error] = [log, error];
    }
}
const args = (out, ...more) => ['--from', FIXTURES, '--out', out, '--min-block', '1', '--built', String(BUILT), ...more];
const read = (out) => ({
    f: unpack(fs.readFileSync(path.join(out, 'aislist.bin'))),
    json: JSON.parse(fs.readFileSync(path.join(out, 'aislist.json'), 'utf8')),
    names: new Map(parseTsv(fs.readFileSync(path.join(out, 'names.tsv'), 'utf8')).entries.map((e) => [e.id, e.name]))
});

test('hash is FNV-1a over UTF-16 code units', () => {
    assert.equal(hash(''), 0x811c9dc5);
    assert.equal(hash('a'), 0xe40c292c);
    assert.equal(hash('AI Stories'), 0xc60b3ffa);
    assert.equal(hash('Café ☕'), 0x99331a33);
    assert.equal(hash('😀'), 0xcb31c4b8);
});

test('parseIds reads AiSList\'s lists by id: a BOM, comments, CRLF, a duplicate once, an invalid id counted', () => {
    const { ids, bad } = parseIds(fs.readFileSync(BLOCK_FILE, 'utf8'));
    assert.deepEqual(ids, [A, B, C, D, E, BOTH, I]);
    assert.equal(bad, 1);
    assert.deepEqual(parseIds(fs.readFileSync(WARN_FILE, 'utf8')), { ids: [F, BOTH, G, H], bad: 0 });
    assert.throws(() => parseIds('@handle\n'.repeat(20)), /not a list/);
    assert.throws(() => parseIds('! only a comment\n'), /not a list/);
});

test('parseTsv skips comments and invalid ids, trims names, keeps empty ones as ""', () => {
    const { entries, bad } = parseTsv(fs.readFileSync(path.join(FIXTURES, 'aislist_blocklist_channels.tsv'), 'utf8'));
    assert.equal(bad, 1);
    assert.equal(entries.length, 7);
    assert.deepEqual(entries[0], { id: A, name: 'AI Stories' });
    assert.equal(entries[1].name, 'Café ☕');
    assert.equal(entries[3].name, '');
    assert.throws(() => parseTsv('name\tUCaaaaaaaaaaaaaaaaaaaaaa\n'.repeat(20)), /not a list/);
    assert.throws(() => parseTsv('! only a comment\n'), /not a list/);
});

test('a name cleaned as theSiegs\' lists cleaned it (Python\'s whitespace); the lists\' version from their files\' hashes as git names them', () => {
    const c = String.fromCharCode;
    assert.equal(cleanName('  AI' + c(9) + c(9) + 'Stories ' + c(0x3000) + c(0xa0) + ' 2' + c(0x2028)), 'AI Stories 2');
    assert.equal(cleanName(c(0x200b) + 'x'), c(0x200b) + 'x');
    assert.equal(cleanName('x' + c(0xfeff)), parseTsv(ID('a') + '\tx' + c(0xfeff) + '\n').entries[0].name);
    assert.equal(cleanName('a' + c(0x85) + c(0x1f) + 'b'), 'a b');
    assert.equal(cleanName(undefined), '');
    assert.equal(blobSha(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
    const git = (file) => execFileSync('git', ['hash-object', file], { encoding: 'utf8' }).trim();
    assert.equal(SOURCE, git(BLOCK_FILE).slice(0, 12) + '.' + git(WARN_FILE).slice(0, 12));
});

test('the file built from the fixtures without a key: AiSList\'s ids, theSiegs\' names', async () => {
    const out = tmp();
    const { code } = await run(args(out), { key: '', get: refuse });
    assert.equal(code, 0);
    const bin = fs.readFileSync(path.join(out, 'aislist.bin'));
    assert.equal(bin.toString('latin1', 0, 4), 'AISL');
    assert.equal(bin.readUInt32LE(4), 1);
    assert.equal(bin.readUInt32LE(8), BUILT);
    assert.equal(bin.readUInt32LE(28), 0);
    const { f, json, names } = read(out);
    assert.deepEqual([...f.blockNames], hashes('AI Stories', 'Café ☕', "Chloe's kitchen 💖", 'Both Lists'));
    assert.deepEqual([...f.blockIds], hashes(A, B, C, D, E, BOTH, I));
    // the channel on both lists and its warnlist name are gone from the warn arrays, and so is a name on the blocklist
    assert.deepEqual([...f.warnNames], hashes('Maybe AI', 'École IA'));
    assert.deepEqual([...f.warnIds], hashes(F, G, H));
    assert.deepEqual([12, 16, 20, 24].map((at) => bin.readUInt32LE(at)), [4, 7, 2, 3]);
    assert.equal(bin.length, 32 + 4 * 16);
    for (const a of [f.blockNames, f.blockIds, f.warnNames, f.warnIds]) {
        assert.ok(sorted(a), 'sorted ascending, no duplicates');
    }
    assert.deepEqual(Object.keys(json), ['format', 'built', 'source', 'block', 'warn', 'named', 'checked', 'bytes', 'credit']);
    assert.deepEqual([json.format, json.built, json.source, json.block, json.warn, json.named, json.checked, json.bytes],
        [1, BUILT, SOURCE, 7, 3, 8, 0, bin.length]);
    assert.match(json.credit, /CC BY-NC 4\.0/);
    assert.match(json.credit, /theSiegs/);
    // (D: its name empty at theSiegs; I: not there)
    assert.deepEqual([...names.keys()], [BOTH, A, B, C, E, F, G, H]);
    assert.equal(names.get(BOTH), 'Both Lists');
    const license = fs.readFileSync(path.join(out, 'LICENSE-DATA.md'), 'utf8');
    assert.match(license, /https:\/\/creativecommons\.org\/licenses\/by-nc\/4\.0\//);
    assert.match(license, /names and ids hashed/);
});

test('with a key: YouTube asked for the channels without a name and the day\'s seventh, the key in a header; its names taken, cleaned', async () => {
    const out = tmp();
    const api = youtube({ [I]: '  New   AI ', [E]: 'Chloe\'s new kitchen', [G]: 'AI Stories' });
    const { code } = await run(args(out), { key: 'secret', get: api.get });
    assert.equal(code, 0);
    assert.equal(api.asked.length, 1);
    assert.deepEqual(api.asked[0].ids.sort(), [D, I, E, G].sort());
    assert.equal(api.asked[0].key, 'secret');
    assert.ok(!api.asked[0].url.includes('secret'), 'no key in the address');
    const { f, json, names } = read(out);
    assert.deepEqual([...f.blockNames], hashes('AI Stories', 'Café ☕', 'Chloe\'s new kitchen', 'Both Lists', 'New AI'));
    assert.equal(names.get(I), 'New AI');
    // (D: YouTube has no such channel: kept without a name, asked again only in its seventh)
    assert.equal(names.get(D), '');
    assert.ok(names.has(D));
    assert.equal(json.named, 9);
    assert.equal(json.checked, Math.floor(BUILT / 86400));
});

test('names kept from the build before: taken over theSiegs\' with a key, those of channels no longer listed dropped; the seventh asked once a day', async () => {
    const dir = tmp();
    const kept = path.join(dir, 'names.tsv');
    fs.writeFileSync(kept, '! kept\n' + [[A, 'Renamed AI'], [B, 'Café ☕'], [C, 'AI Stories'], [D, ''], [E, 'Chloe'], [BOTH, 'Both Lists'],
        [F, 'Maybe AI'], [G, 'AI Stories'], [H, 'École IA'], [ID('z'), 'Gone']].map((e) => e.join('\t')).join('\n') + '\n');
    const out = tmp();
    // (E, in the day's seventh, no longer had by YouTube: it keeps the name it had)
    let api = youtube({ [I]: 'New AI', [G]: 'AI Stories' });
    assert.equal((await run(args(out, '--names', kept), { key: 'k', get: api.get })).code, 0);
    let r = read(out);
    assert.ok(!r.json.credit.includes('theSiegs'));
    assert.equal(r.names.get(A), 'Renamed AI');
    assert.equal(r.names.get(E), 'Chloe');
    assert.ok(!r.names.has(ID('z')));
    assert.deepEqual(api.asked.flatMap((a) => a.ids).sort(), [I, E, G].sort());
    assert.equal(r.json.checked, Math.floor(BUILT / 86400));
    // The day's quota spent before all was asked: the day is not taken as checked (its seventh is asked by the next build)
    const cut = tmp();
    assert.equal((await run(args(cut, '--names', kept), { key: 'k', get: youtube({}, [reply(403, { error: { errors: [{ reason: 'quotaExceeded' }] } })]).get })).code, 0);
    r = read(cut);
    assert.equal(r.json.checked, 0);
    assert.ok(!r.names.has(I));
    // The same day again (the published list says it was checked today): only a channel without a name
    const prev = published({ format: 1, source: 'older', named: 9, checked: Math.floor(BUILT / 86400) });
    api = youtube({}, [], prev);
    assert.equal((await run(args(tmp(), '--names', kept, '--previous', PREVIOUS), { key: 'k', get: api.get })).code, 0);
    assert.deepEqual(api.asked.flatMap((a) => a.ids), [I]);
    // Without a key theSiegs' names come over the kept ones (theirs are asked anew while they publish)
    const nokey = tmp();
    assert.equal((await run(args(nokey, '--names', kept), { key: '', get: refuse })).code, 0);
    r = read(nokey);
    assert.equal(r.names.get(A), 'AI Stories');
    assert.match(r.json.credit, /theSiegs/);
});

test('askNames: 50 channels a request, within its budget; the day\'s quota ends it, a refusal says why, a server\'s error or no answer asked once more', async () => {
    const ids = Array.from({ length: 260 }, (_, i) => 'UC' + String(i).padStart(22, '0'));
    const have = Object.fromEntries(ids.filter((_, i) => i % 10).map((id) => [id, 'name ' + id]));
    let api = youtube(have);
    let r = await askNames(ids, 'k', api.get);
    assert.equal(api.asked.length, 6);
    assert.ok(api.asked.every((a) => a.ids.length <= 50));
    assert.deepEqual(api.asked.flatMap((a) => a.ids).sort(), [...ids].sort());
    assert.deepEqual([r.found.size, r.none.length, r.left, r.asked, r.stopped], [234, 26, 0, 6, '']);
    api = youtube(have);
    r = await askNames(ids, 'k', api.get, 2);
    assert.deepEqual([api.asked.length, r.left], [2, 160]);
    const quota = reply(403, { error: { errors: [{ reason: 'quotaExceeded' }] } });
    r = await askNames(ids, 'k', youtube(have, [quota]).get);
    assert.equal(r.stopped, 'quota');
    assert.ok(r.left >= 50 && r.left === ids.length - r.found.size - r.none.length);
    r = await askNames(ids, 'k', youtube(have, [reply(400, { error: { errors: [{ reason: 'keyInvalid' }] } })]).get);
    assert.equal(r.stopped.split(' ').slice(0, 4).join(' '), 'refused: HTTP 400 keyInvalid');
    const one = ids.slice(0, 50);
    assert.equal((await askNames(one, 'k', youtube(have, [reply(500, {})]).get)).stopped, '');
    assert.equal((await askNames(one, 'k', youtube(have, [new Error('reset')]).get)).stopped, '');
    assert.equal((await askNames(one, 'k', youtube(have, [reply(503, {}), reply(503, {})]).get)).stopped, 'failed: HTTP 503');
    assert.match((await askNames(one, 'k', youtube(have, [new Error('reset'), new Error('reset')]).get)).stopped, /^failed: reset/);
});

test('YouTube refusing the key: the list written with the names it has, exit 3', async () => {
    const out = tmp();
    const r = await run(args(out), { key: 'bad', get: youtube({}, [reply(400, { error: { errors: [{ reason: 'keyInvalid' }] } })]).get });
    assert.equal(r.code, 3);
    assert.equal(read(out).json.named, 8);
    assert.ok(r.lines.some((l) => /refused/.test(l)));
});

test('unpack(pack(x)) gives x back', () => {
    const x = {
        blockNames: Uint32Array.of(0, 1, 0x7fffffff, 0xffffffff), blockIds: Uint32Array.of(5),
        warnNames: new Uint32Array(0), warnIds: Uint32Array.of(2, 3), built: BUILT
    };
    const y = unpack(pack(x));
    assert.equal(y.format, 1);
    assert.equal(y.built, BUILT);
    for (const k of ['blockNames', 'blockIds', 'warnNames', 'warnIds']) {
        assert.deepEqual([...y[k]], [...x[k]]);
    }
    assert.throws(() => unpack(pack(x).subarray(0, 40)), /wrong size/);
});

test('a published file of the same lists leaves everything as it is; other lists, or none published, build', async () => {
    const same = tmp();
    const r = await run(args(same, '--previous', PREVIOUS), { key: '', get: published({ format: 1, source: SOURCE }) });
    assert.equal(r.code, 0);
    assert.deepEqual(r.lines, ['unchanged']);
    assert.deepEqual(fs.readdirSync(same), []);
    const other = tmp();
    await run(args(other, '--previous', PREVIOUS), { key: '', get: published({ format: 1, source: 'f'.repeat(25) }) });
    assert.deepEqual(fs.readdirSync(other).sort(), ['LICENSE-DATA.md', 'aislist.bin', 'aislist.json', 'names.tsv']);
    const none = tmp();
    await run(args(none, '--previous', PREVIOUS), { key: '', get: published(null) });
    assert.ok(fs.existsSync(path.join(none, 'aislist.bin')));
});

test('the names lost (fewer than half of those published before, or of the channels where none was): nothing written', async () => {
    const out = path.join(tmp(), 'out');
    await assert.rejects(run(args(out, '--previous', PREVIOUS), { key: '', get: published({ format: 1, source: 'older', named: 17 }) }),
        /only 8 of 10 channels have a name \(17 in the list published before\)/);
    const bare = tmp();
    fs.copyFileSync(BLOCK_FILE, path.join(bare, 'aislist_blocklist_channelids.txt'));
    fs.copyFileSync(WARN_FILE, path.join(bare, 'aislist_warnlist_channelids.txt'));
    await assert.rejects(run(['--from', bare, '--out', out, '--min-block', '1'], { key: '', get: refuse }), /only 0 of 10 channels have a name/);
    assert.equal(fs.existsSync(out), false);
});

test('too few blocklist channels or a missing input: exit 1, nothing written', () => {
    const out = path.join(tmp(), 'out');
    const env = { ...process.env, YT_API_KEY: '' };
    assert.throws(() => execFileSync(process.execPath, [BUILD, '--from', FIXTURES, '--out', out], { stdio: 'pipe', env }),
        (e) => e.status === 1 && /blocklist channels/.test(e.stderr));
    assert.throws(() => execFileSync(process.execPath, [BUILD, '--from', tmp(), '--out', out], { stdio: 'pipe', env }),
        (e) => e.status === 1);
    assert.equal(fs.existsSync(out), false);
});
