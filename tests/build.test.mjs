// AiSList's lists packed for the TV (build.mjs): the hash pinned to known values (UTF-16 code units, so an emoji's
// two halves); AiSList's id lists read from small fixtures (a BOM, comments, CRLF, a duplicate, an invalid id) and
// theSiegs' names (an empty name, names trimmed and otherwise kept); a name cleaned as theSiegs' lists cleaned it; the
// lists' version as the trigger makes it; the file's header, counts, sorted unique arrays and size, a channel on both
// lists kept on the blocklist only; names.tsv kept from one build to the next (every channel ever named, a kept name
// over theSiegs'); YouTube's Data API asked for the channels without a name and for the day's seventh, 50 a request,
// its key in a header, its quota and its refusal; pack and unpack round-tripping; a published aislist.json of the
// same lists leaving everything as it is; and the checks that abort without writing (a list cut short or halved, a
// names.tsv shorter than the last, no names). No request leaves this machine.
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
const TODAY = Math.floor(BUILT / 86400);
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
/** The published aislist.json as the workflow hands it over: a file */
const previous = (json) => {
    const file = path.join(tmp(), 'aislist.json');
    fs.writeFileSync(file, JSON.stringify(json));
    return file;
};
/** A names.tsv of entries [id, name] */
const namesFile = (entries) => {
    const file = path.join(tmp(), 'names.tsv');
    fs.writeFileSync(file, '! kept\n' + entries.map((e) => e.join('\t')).join('\n') + '\n');
    return file;
};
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
    assert.deepEqual(Object.keys(json), ['format', 'built', 'source', 'block', 'warn', 'named', 'names', 'checked', 'bytes', 'credit']);
    assert.deepEqual([json.format, json.built, json.source, json.block, json.warn, json.named, json.names, json.checked, json.bytes],
        [1, BUILT, SOURCE, 7, 3, 8, 8, 0, bin.length]);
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
    const yesterday = previous({ format: 1, source: 'older', checked: TODAY - 1 });
    const { code } = await run(args(out, '--previous', yesterday), { key: 'secret', get: api.get });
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
    assert.equal(json.checked, TODAY);
});

test('with a key, the sevenths of days without a build caught up (at most all seven): the first build asks all', async () => {
    // (D and I: no name in theSiegs' either: asked whatever the day)
    const listed = [A, B, C, D, E, BOTH, I, F, G, H];
    for (const [since, days] of [[TODAY - 3, 3], [TODAY - 9, 7], [null, 7]]) {
        const api = youtube({});
        const prev = since === null ? [] : ['--previous', previous({ format: 1, source: 'older', checked: since })];
        assert.equal((await run(args(tmp(), ...prev), { key: 'k', get: api.get })).code, 0);
        const due = new Set(Array.from({ length: days }, (_, i) => (TODAY - i) % 7));
        assert.deepEqual(api.asked.flatMap((a) => a.ids).sort(), listed.filter((id) => id === D || id === I || due.has(hash(id) % 7)).sort(), `checked ${since}`);
    }
});

test('a build stopped by its budget: the days whose seventh was all answered count as asked, the next build goes on with the day after; a checked day past today not trusted', async () => {
    const dir = tmp();
    const ids = Array.from({ length: 400 }, (_, i) => 'UC' + String(i).padStart(22, '0'));
    fs.writeFileSync(path.join(dir, 'aislist_blocklist_channelids.txt'), ids.join('\n') + '\n');
    fs.copyFileSync(WARN_FILE, path.join(dir, 'aislist_warnlist_channelids.txt'));
    const kept = namesFile(ids.map((id) => [id, 'n' + id]));
    const build = async (checked, budget) => {
        const api = youtube({});
        const out = tmp();
        const prev = previous({ format: 1, source: 'older', checked });
        assert.equal((await run(['--from', dir, '--out', out, '--min-block', '1', '--built', String(BUILT), '--names', kept, '--previous', prev, '--budget', String(budget)],
            { key: 'k', get: api.get })).code, 0);
        return { asked: api.asked.flatMap((a) => a.ids), checked: read(out).json.checked };
    };
    // (a week late, the warnlist's channels without a name asked first: 3 of them)
    const unnamed = parseIds(fs.readFileSync(WARN_FILE, 'utf8')).ids.filter((id) => !ids.includes(id));
    // (the days from the one after checked, the oldest first, seven at most)
    const days = Array.from({ length: 7 }, (_, i) => TODAY - 9 + i);
    const seventh = (day) => ids.filter((id) => hash(id) % 7 === day % 7);
    let r = await build(TODAY - 10, 3);
    assert.equal(r.asked.length, 150);
    assert.equal(new Set(r.asked).size, 150, 'none asked twice');
    assert.deepEqual(r.asked.slice(0, unnamed.length).sort(), unnamed.sort());
    let done = 0;
    let room = 150 - unnamed.length;
    while (done < 7 && seventh(days[done]).length <= room) {
        room -= seventh(days[done++]).length;
    }
    assert.ok(done >= 1 && done < 7, 'the budget ends inside the week');
    assert.equal(r.checked, days[done - 1]);
    r = await build(r.checked, 100);
    assert.deepEqual(r.asked.slice(unnamed.length, unnamed.length + seventh(days[done]).length), seventh(days[done]), 'on with the day after');
    assert.equal(r.checked, TODAY);
    r = await build(TODAY + 3, 100);
    assert.equal(r.asked.length, unnamed.length + ids.length, 'a checked day past today: all asked');
});

test('names kept from the build before: kept over theSiegs\', also those of channels no longer listed; theSiegs\' read only for a channel without one; the seventh asked once a day', async () => {
    const kept = namesFile([[A, 'Renamed AI'], [B, 'Café ☕'], [C, 'AI Stories'], [D, ''], [E, 'Chloe'], [BOTH, 'Both Lists'],
        [F, 'Maybe AI'], [G, 'AI Stories'], [H, 'École IA'], [ID('z'), 'Gone']]);
    const out = tmp();
    // (E, in the day's seventh, no longer had by YouTube: it keeps the name it had)
    let api = youtube({ [I]: 'New AI', [G]: 'AI Stories' });
    const yesterday = previous({ format: 1, source: 'older', checked: TODAY - 1 });
    let ran = await run(args(out, '--names', kept, '--previous', yesterday), { key: 'k', get: api.get });
    assert.equal(ran.code, 0);
    assert.ok(!ran.lines.some((l) => /theSiegs/.test(l)), 'theSiegs\' not read: a key and names kept');
    let r = read(out);
    assert.equal(r.names.get(A), 'Renamed AI');
    assert.equal(r.names.get(E), 'Chloe');
    assert.equal(r.names.get(ID('z')), 'Gone');
    assert.equal(r.json.names, 11);
    assert.deepEqual(api.asked.flatMap((a) => a.ids).sort(), [I, E, G].sort());
    assert.equal(r.json.checked, TODAY);
    // The day's quota spent before all was asked: the day is not taken as checked (its seventh is asked by the next build)
    const cut = tmp();
    assert.equal((await run(args(cut, '--names', kept, '--previous', yesterday), { key: 'k', get: youtube({}, [reply(403, { error: { errors: [{ reason: 'quotaExceeded' }] } })]).get })).code, 0);
    r = read(cut);
    assert.equal(r.json.checked, TODAY - 1);
    assert.ok(!r.names.has(I));
    // The same day again (the published list says it was checked today): only a channel without a name
    api = youtube({});
    const prev = previous({ format: 1, source: 'older', names: 10, checked: TODAY });
    assert.equal((await run(args(tmp(), '--names', kept, '--previous', prev), { key: 'k', get: api.get })).code, 0);
    assert.deepEqual(api.asked.flatMap((a) => a.ids), [I]);
    // Without a key: theSiegs' for the channel without a name (I: none there either), a kept name kept
    const nokey = tmp();
    ran = await run(args(nokey, '--names', kept), { key: '', get: refuse });
    assert.equal(ran.code, 0);
    assert.ok(ran.lines.some((l) => /theSiegs' read \(0 taken\)/.test(l)));
    r = read(nokey);
    assert.equal(r.names.get(A), 'Renamed AI');
    // Every listed channel named: theSiegs' not read
    const all = namesFile([[A, 'Renamed AI'], [B, 'Café ☕'], [C, 'AI Stories'], [D, ''], [E, 'Chloe'], [BOTH, 'Both Lists'], [I, 'New AI'],
        [F, 'Maybe AI'], [G, 'AI Stories'], [H, 'École IA']]);
    ran = await run(args(tmp(), '--names', all), { key: '', get: refuse });
    assert.ok(!ran.lines.some((l) => /theSiegs/.test(l)));
});

test('askNames: 50 channels a request, within its budget; the day\'s quota ends it, a refusal says why, a server\'s error or no answer asked once more', async () => {
    const ids = Array.from({ length: 260 }, (_, i) => 'UC' + String(i).padStart(22, '0'));
    const have = Object.fromEntries(ids.filter((_, i) => i % 10).map((id) => [id, 'name ' + id]));
    let api = youtube(have);
    let r = await askNames(ids, 'k', api.get);
    assert.equal(api.asked.length, 6);
    assert.ok(api.asked.every((a) => a.ids.length <= 50));
    assert.deepEqual(api.asked.flatMap((a) => a.ids).sort(), [...ids].sort());
    const answers = [...r.found.values()];
    assert.deepEqual([r.found.size, answers.filter(Boolean).length, answers.filter((n) => !n).length, r.asked, r.stopped], [260, 234, 26, 6, '']);
    assert.equal(r.found.get(ids[1]), 'name ' + ids[1]);
    api = youtube(have);
    r = await askNames(ids, 'k', api.get, 2);
    assert.deepEqual([api.asked.length, r.found.size, r.stopped], [2, 100, '']);
    const quota = reply(403, { error: { errors: [{ reason: 'quotaExceeded' }] } });
    r = await askNames(ids, 'k', youtube(have, [quota]).get);
    assert.equal(r.stopped, 'quota');
    assert.ok(r.found.size <= ids.length - 50);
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
    const r = await run(args(same, '--previous', previous({ format: 1, source: SOURCE })), { key: '', get: refuse });
    assert.equal(r.code, 0);
    assert.deepEqual(r.lines, ['unchanged']);
    assert.deepEqual(fs.readdirSync(same), []);
    const other = tmp();
    await run(args(other, '--previous', previous({ format: 1, source: 'f'.repeat(25) })), { key: '', get: refuse });
    assert.deepEqual(fs.readdirSync(other).sort(), ['LICENSE-DATA.md', 'aislist.bin', 'aislist.json', 'names.tsv']);
    const none = tmp();
    await run(args(none, '--previous', path.join(tmp(), 'aislist.json')), { key: '', get: refuse });
    assert.ok(fs.existsSync(path.join(none, 'aislist.bin')));
});

test('nothing written where a list is cut short or half of the one before, names.tsv is shorter than the one before, or no channel has a name', async () => {
    const out = path.join(tmp(), 'out');
    const cut = tmp();
    fs.writeFileSync(path.join(cut, 'aislist_blocklist_channelids.txt'), fs.readFileSync(BLOCK_FILE, 'utf8').trimEnd());
    fs.copyFileSync(WARN_FILE, path.join(cut, 'aislist_warnlist_channelids.txt'));
    await assert.rejects(run(['--from', cut, '--out', out, '--min-block', '1'], { key: '', get: refuse }), /aislist_blocklist_channelids\.txt cut short/);
    await assert.rejects(run(args(out, '--previous', previous({ format: 1, source: 'older', block: 15 })), { key: '', get: refuse }),
        /only 7 blocklist channels \(at least 1 wanted, and half of the 15 published before\)/);
    assert.equal((await run(args(tmp(), '--previous', previous({ format: 1, source: 'older', block: 14 })), { key: '', get: refuse })).code, 0);
    // (names.tsv never shrinks: shorter, or gone, it is lost or broken)
    const ten = namesFile([[A, 'a'], [B, 'b'], [C, 'c'], [D, ''], [E, 'e'], [BOTH, 'both'], [I, 'i'], [F, 'f'], [G, 'g'], [H, 'h']]);
    await assert.rejects(run(args(out, '--names', ten, '--previous', previous({ format: 1, source: 'older', names: 11 })), { key: '', get: refuse }),
        /names\.tsv holds 10 names where the list published before had 11/);
    await assert.rejects(run(args(out, '--previous', previous({ format: 1, source: 'older', names: 11 })), { key: '', get: refuse }), /holds 0 names/);
    assert.equal((await run(args(tmp(), '--names', ten, '--previous', previous({ format: 1, source: 'older', names: 10 })), { key: '', get: refuse })).code, 0);
    // No names anywhere: theSiegs' not there, or not asked after they end (2027-01-17)
    const bare = tmp();
    fs.copyFileSync(BLOCK_FILE, path.join(bare, 'aislist_blocklist_channelids.txt'));
    fs.copyFileSync(WARN_FILE, path.join(bare, 'aislist_warnlist_channelids.txt'));
    await assert.rejects(run(['--from', bare, '--out', out, '--min-block', '1'], { key: '', get: refuse }), /none of the 10 channels has a name/);
    await assert.rejects(run(['--from', FIXTURES, '--out', out, '--min-block', '1', '--built', '1801000000'], { key: '', get: refuse }),
        /none of the 10 channels has a name/);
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
