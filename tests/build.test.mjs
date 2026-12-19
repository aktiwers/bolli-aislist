// AiSList's lists packed for the TV (build.mjs): the hash pinned to known values (UTF-16 code units, so an emoji's
// two halves); AiSList's id lists read from small fixtures (a BOM, comments, CRLF, a duplicate, an invalid id) and
// theSiegs' names (an empty name, names trimmed and otherwise kept); a name cleaned as theSiegs' lists cleaned it; the
// lists' version as the trigger makes it; the file's header, counts, sorted unique arrays and size, a channel on both
// lists kept on the blocklist only; names.tsv kept from one build to the next (every channel ever named, a kept name
// over theSiegs'); YouTube asked by each channel's public feed (no key) for the channels without a name and for the
// day's sixtieth, a feed read only up to its channel's name, 429 and a refusal; pack and unpack round-tripping; a published aislist.json of the
// same lists leaving everything as it is; and the checks that abort without writing (a list cut short or halved, a
// names.tsv shorter than the last, no names). No request leaves this machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askNames, BEHIND_MOST, blobSha, cleanName, GONE_RECHECK, hash, LAG_MOST, main, pack, parseIds, parseTsv, RECHECK, sourceOf, unescapeXml, unpack } from '../build.mjs';

const BUILD = fileURLToPath(new URL('../build.mjs', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const BLOCK_FILE = path.join(FIXTURES, 'aislist_blocklist_channelids.txt');
const WARN_FILE = path.join(FIXTURES, 'aislist_warnlist_channelids.txt');
const SOURCE = sourceOf(fs.readFileSync(BLOCK_FILE), fs.readFileSync(WARN_FILE));
// (its day's sixtieth, hash(id) % 60 === 21: UCbbb…, UCddd… and UC-_-…)
const BUILT = 1795521600;
const TODAY = Math.floor(BUILT / 86400);
const ID = (c) => 'UC' + c.repeat(22);
const A = ID('a'), B = ID('b'), C = ID('c'), D = ID('d'), E = ID('e'), BOTH = 'UC-_-_-_-_-_-_-_-_-_-_-_', I = ID('i');
const F = ID('f'), G = ID('g'), H = ID('h');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aislist-'));
const sorted = (a) => a.every((v, i) => i === 0 || a[i - 1] < v);
const hashes = (...s) => s.map(hash).sort((a, b) => a - b);
/** An answer of YouTube's without a feed in it (404's page, an error's) */
const reply = (status) => new Response(status === 404 ? '<html>not found</html>' : '', { status });
/** A fetch for what no test may ask */
const refuse = async (url) => {
    throw new Error('not to be asked: ' + url);
};
const escaped = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/'/g, '&apos;');
/** A channel's feed as YouTube gives it (its name in its title and its author, escaped) */
const feed = (name) => new Response('<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">'
    + `<title>${escaped(name)}</title><author>\n   <name>${escaped(name)}</name>\n   <uri>https://www.youtube.com/channel/x</uri>\n  </author>`
    + '<entry></entry></feed>', { status: 200 });
/** fail's answers: a status, an Error thrown, or an answer */
const answer = (f) => {
    if (f instanceof Error) {
        throw f;
    }
    return typeof f === 'number' ? reply(f) : f;
};
/** YouTube's channel feeds as a fetch: channels (id → name, or a status it always answers; absent: no such channel,
 * 404); fail: answers given first, one a request (answer); every channel asked noted */
function youtube(channels, fail = []) {
    const asked = [];
    const get = async (url) => {
        if (!url.startsWith('https://www.youtube.com/feeds/videos.xml?channel_id=')) {
            return refuse(url);
        }
        const id = new URL(url).searchParams.get('channel_id');
        asked.push(id);
        if (fail.length) {
            return answer(fail.shift());
        }
        const c = channels[id];
        return c === undefined ? reply(404) : typeof c === 'number' ? reply(c) : feed(c);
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

test('the first build from the fixtures (nothing kept, YouTube not answering): AiSList\'s ids, theSiegs\' names', async () => {
    const out = tmp();
    const { code } = await run(args(out), { get: refuse });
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
        [1, BUILT, SOURCE, 7, 3, 8, 8, TODAY - 1, bin.length]);
    // (checked: none before, yesterday; today's sixtieth not answered)
    assert.match(json.credit, /CC BY-NC 4\.0/);
    assert.match(json.credit, /theSiegs/);
    // (D: its name empty at theSiegs; I: not there)
    assert.deepEqual([...names.keys()], [BOTH, A, B, C, E, F, G, H]);
    assert.equal(names.get(BOTH), 'Both Lists');
    const license = fs.readFileSync(path.join(out, 'LICENSE-DATA.md'), 'utf8');
    assert.match(license, /https:\/\/creativecommons\.org\/licenses\/by-nc\/4\.0\//);
    assert.match(license, /names and ids hashed/);
});

test('YouTube asked by the channels\' feeds for the channels without a name and the day\'s sixtieth, no key; its names taken, unescaped, cleaned', async () => {
    const out = tmp();
    const api = youtube({ [I]: '  New   AI ', [B]: 'Café & co ☕', [BOTH]: 'Both <Lists>' });
    const yesterday = previous({ format: 1, source: 'older', checked: TODAY - 1 });
    const { code } = await run(args(out, '--previous', yesterday), { get: api.get });
    assert.equal(code, 0);
    // (D and I: no name; B and BOTH: the day's sixtieth)
    assert.deepEqual([...api.asked].sort(), [D, I, B, BOTH].sort());
    const { f, json, names } = read(out);
    assert.deepEqual([...f.blockNames], hashes('AI Stories', 'Café & co ☕', 'Chloe\'s kitchen 💖', 'Both <Lists>', 'New AI'));
    assert.equal(names.get(I), 'New AI');
    // (D: YouTube has no such channel: kept without a name, asked again in its sixtieth and its seventh)
    assert.equal(names.get(D), '');
    assert.ok(names.has(D));
    assert.equal(json.named, 9);
    assert.equal(json.checked, TODAY);
});

test('the sixtieths of days without a build caught up (at most all sixty); the first build, or one after a build that asked none, asks today\'s', async () => {
    // (D and I: no name in theSiegs' either: asked whatever the day)
    const listed = [A, B, C, D, E, BOTH, I, F, G, H];
    for (const [since, days] of [[TODAY - 3, 3], [TODAY - 70, RECHECK], [null, 1], [0, 1]]) {
        const api = youtube({});
        const prev = since === null ? [] : ['--previous', previous({ format: 1, source: 'older', checked: since })];
        assert.equal((await run(args(tmp(), ...prev), { get: api.get })).code, 0);
        const due = new Set(Array.from({ length: days }, (_, i) => (TODAY - i) % RECHECK));
        assert.deepEqual([...api.asked].sort(), listed.filter((id) => id === D || id === I || due.has(hash(id) % RECHECK)).sort(), `checked ${since}`);
    }
});

test('a build stopped by its budget: the days whose sixtieth was all answered count as asked, the next build goes on with the day after; a checked day past today not trusted, one long past taken as RECHECK days back', async () => {
    const dir = tmp();
    const ids = Array.from({ length: 400 }, (_, i) => 'UC' + String(i).padStart(22, '0'));
    fs.writeFileSync(path.join(dir, 'aislist_blocklist_channelids.txt'), ids.join('\n') + '\n');
    fs.copyFileSync(WARN_FILE, path.join(dir, 'aislist_warnlist_channelids.txt'));
    const kept = namesFile(ids.map((id) => [id, 'n' + id]));
    const named = Object.fromEntries(ids.map((id) => [id, 'n' + id]));
    const build = async (checked, budget) => {
        const api = youtube(named);
        const out = tmp();
        const prev = previous({ format: 1, source: 'older', checked });
        assert.equal((await run(['--from', dir, '--out', out, '--min-block', '1', '--built', String(BUILT), '--names', kept, '--previous', prev, '--budget', String(budget)],
            { get: api.get })).code, 0);
        return { asked: api.asked, checked: read(out).json.checked };
    };
    // (ten days late, the warnlist's channels without a name asked first)
    const unnamed = parseIds(fs.readFileSync(WARN_FILE, 'utf8')).ids.filter((id) => !ids.includes(id));
    // (the days from the one after checked, the oldest first, sixty at most)
    const days = Array.from({ length: 10 }, (_, i) => TODAY - 9 + i);
    const part = (day) => ids.filter((id) => hash(id) % RECHECK === day % RECHECK);
    let r = await build(TODAY - 10, 60);
    assert.equal(r.asked.length, 60);
    assert.equal(new Set(r.asked).size, 60, 'none asked twice');
    assert.deepEqual(r.asked.slice(0, unnamed.length).sort(), unnamed.sort());
    let done = 0;
    let room = 60 - unnamed.length;
    while (done < 10 && part(days[done]).length <= room) {
        room -= part(days[done++]).length;
    }
    assert.ok(done >= 1 && done < 10, 'the budget ends inside the ten days');
    assert.equal(r.checked, days[done - 1]);
    r = await build(r.checked, 1000);
    assert.deepEqual(r.asked.slice(unnamed.length, unnamed.length + part(days[done]).length), part(days[done]), 'on with the day after');
    assert.equal(r.checked, TODAY);
    r = await build(TODAY + 3, 1000);
    assert.deepEqual(r.asked.slice(unnamed.length), part(TODAY), 'a checked day past today: as yesterday');
    // (a year without a build: on from RECHECK days back, its days counted as they are answered)
    r = await build(TODAY - 365, 20);
    assert.deepEqual(r.asked.slice(unnamed.length, unnamed.length + part(TODAY - RECHECK + 1).length), part(TODAY - RECHECK + 1));
    assert.ok(r.checked > TODAY - RECHECK && r.checked < TODAY, `checked ${TODAY - r.checked} days back`);
});

test('names kept from the build before: kept over theSiegs\', also those of channels no longer listed; theSiegs\' read only by the first build; the sixtieth asked once a day', async () => {
    const kept = namesFile([[A, 'Renamed AI'], [B, 'Café ☕'], [C, 'AI Stories'], [D, ''], [E, 'Chloe'], [BOTH, 'Both Lists'],
        [F, 'Maybe AI'], [G, 'AI Stories'], [H, 'École IA'], [ID('z'), 'Gone']]);
    const out = tmp();
    // (BOTH, in the day's sixtieth, no longer had by YouTube: it keeps the name it had)
    let api = youtube({ [I]: 'New AI', [B]: 'Café ☕☕' });
    const yesterday = previous({ format: 1, source: 'older', checked: TODAY - 1 });
    let ran = await run(args(out, '--names', kept, '--previous', yesterday), { get: api.get });
    assert.equal(ran.code, 0);
    assert.ok(!ran.lines.some((l) => /theSiegs/.test(l)), 'theSiegs\' not read: names kept');
    let r = read(out);
    assert.equal(r.names.get(A), 'Renamed AI');
    assert.equal(r.names.get(B), 'Café ☕☕');
    assert.equal(r.names.get(BOTH), 'Both Lists');
    assert.equal(r.names.get(ID('z')), 'Gone');
    assert.equal(r.json.names, 11);
    assert.deepEqual([...api.asked].sort(), [I, B, D, BOTH].sort());
    assert.equal(r.json.checked, TODAY);
    // YouTube saying too many before all was asked: the day is not taken as checked (its sixtieth is asked by the next build)
    const cut = tmp();
    // (all four asked at once answered so)
    assert.equal((await run(args(cut, '--names', kept, '--previous', yesterday), { get: youtube({}, [429, 429, 429, 429]).get })).code, 0);
    r = read(cut);
    assert.equal(r.json.checked, TODAY - 1);
    assert.ok(!r.names.has(I));
    // The same day again (the published list says it was checked today): only a channel without a name
    api = youtube({});
    const prev = previous({ format: 1, source: 'older', names: 10, checked: TODAY });
    assert.equal((await run(args(tmp(), '--names', kept, '--previous', prev), { get: api.get })).code, 0);
    assert.deepEqual(api.asked, [I]);
    // YouTube not answering: the kept names kept, theSiegs' not read (nothing kept is the first build's alone)
    ran = await run(args(tmp(), '--names', kept), { get: refuse });
    assert.equal(ran.code, 0);
    assert.ok(!ran.lines.some((l) => /theSiegs/.test(l)));
    // (I and the day's sixtieth: B, D, BOTH; each asked twice, failing, skipped)
    assert.ok(ran.lines.some((l) => /YouTube asked: 0 named, 0 not there, 4 not asked or failed$/.test(l)));
});

test('askNames: one request a channel, within its budget; a feed\'s name unescaped and cleaned, 404 no such channel; 429 ends it', async () => {
    const ids = Array.from({ length: 26 }, (_, i) => 'UC' + String(i).padStart(22, '0'));
    const have = Object.fromEntries(ids.filter((_, i) => i % 10).map((id) => [id, ' name &  <' + id + '> \'s ']));
    let api = youtube(have);
    let r = await askNames(ids, api.get);
    assert.deepEqual([...api.asked].sort(), [...ids].sort());
    const answers = [...r.found.values()];
    assert.deepEqual([r.found.size, answers.filter(Boolean).length, answers.filter((n) => !n).length, r.stopped], [26, 23, 3, '']);
    assert.equal(r.found.get(ids[1]), 'name & <' + ids[1] + '> \'s');
    api = youtube(have);
    r = await askNames(ids, api.get, 5);
    assert.deepEqual([api.asked.length, r.found.size, r.stopped], [5, 5, '']);
    // (429: the four asked at once answered, the first with it; none asked after it, none asked again)
    api = youtube(have, [429, 500, 500, 500]);
    r = await askNames(ids, api.get);
    assert.deepEqual([r.stopped, r.found.size, api.asked.length], ['too many: HTTP 429', 0, 4]);
    // (a feed that names no channel: no name, a kept one stays)
    const one = ids.slice(1, 2);
    assert.equal((await askNames(one, async () => new Response('<feed></feed>', { status: 200 }))).found.get(one[0]), '');
});

test('askNames: a channel whose feed fails is skipped and the rest asked (a server\'s error or no answer asked once more); FAILS_MOST in a row stop it, a refusal or a change named over the rest', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => 'UC' + String(i).padStart(22, '0'));
    const have = Object.fromEntries(ids.map((id) => [id, 'n' + id]));
    // (one channel failing for good: every build would stop at it, its sixtieth never done)
    for (const bad of [500, 403, 410]) {
        const api = youtube({ ...have, [ids[0]]: bad });
        const r = await askNames(ids, api.get);
        assert.deepEqual([r.stopped, r.found.size, r.found.has(ids[0])], ['', 29, false], `HTTP ${bad}`);
        assert.equal(api.asked.filter((id) => id === ids[0]).length, bad >= 500 ? 2 : 1);
    }
    let r = await askNames(ids.slice(0, 1), youtube(have, [500]).get);
    assert.deepEqual([r.stopped, r.found.size], ['', 1]);
    r = await askNames(ids.slice(0, 1), youtube(have, [new Error('reset')]).get);
    assert.deepEqual([r.stopped, r.found.size], ['', 1]);
    // (an answer that is not a feed, a page in its place: not "no such channel")
    const page = () => new Response('<!DOCTYPE html><html><body>Before you continue</body></html>', { status: 200 });
    r = await askNames(ids.slice(0, 3), youtube(have, [page()]).get);
    assert.deepEqual([r.stopped, r.found.size, r.found.has(ids[0])], ['', 2, false]);
    // (YouTube's: FAILS_MOST in a row, a server's error and no answer asked twice each)
    const many = (f) => Array.from({ length: 16 }, f);
    assert.equal((await askNames(ids, youtube(have, many(() => 503)).get)).stopped, 'failed: HTTP 503');
    assert.match((await askNames(ids, youtube(have, many(() => new Error('reset'))).get)).stopped, /^failed: reset/);
    assert.equal((await askNames(ids, youtube(have, many(() => 403)).get)).stopped, 'refused: HTTP 403');
    assert.equal((await askNames(ids, youtube(have, many(page)).get)).stopped, 'changed: not a feed');
    // (a refusal named over a server's errors come first)
    r = await askNames(ids, youtube(have, [503, 503, 503, 503, 503, 503, ...many(() => 403)]).get);
    assert.equal(r.stopped, 'refused: HTTP 403');
    // (answers between failures: not in a row)
    r = await askNames(ids, youtube(have, [403, 403, 403, 403, feed('a'), 403, 403, 403, 403, feed('b'), 403, 403, 403]).get);
    assert.equal(r.stopped, '');
    assert.equal(unescapeXml('a &amp;lt; &quot;b&apos; &#65;&#x42; &#x1F496;'), 'a &lt; "b\' AB 💖');
    assert.equal(unescapeXml('&#x110000; &#99999999999999999999; &#0; &#xD800;'), '&#x110000; &#99999999999999999999; &#0; &#xD800;');
});

test('YouTube saying "not there" for most named channels of the day\'s part: none of its "not there" taken, the days left to the next build', async () => {
    const dir = tmp();
    const ids = Array.from({ length: 400 }, (_, i) => 'UC' + String(i).padStart(22, '0'));
    const fresh = ID('n');
    fs.writeFileSync(path.join(dir, 'aislist_blocklist_channelids.txt'), [...ids, fresh].join('\n') + '\n');
    fs.copyFileSync(WARN_FILE, path.join(dir, 'aislist_warnlist_channelids.txt'));
    const kept = namesFile(ids.map((id) => [id, 'n' + id]));
    const prev = previous({ format: 1, source: 'older', checked: TODAY - 61 });
    const build = async (channels, code = 0) => {
        const out = tmp();
        const ran = await run(['--from', dir, '--out', out, '--min-block', '1', '--built', String(BUILT), '--names', kept, '--previous', prev],
            { get: youtube(channels).get });
        assert.equal(ran.code, code);
        return { ...read(out), lines: ran.lines };
    };
    // (the recheck 60 days behind and not moved on: written, mailed, LAG_MOST)
    let r = await build({}, 3);
    assert.ok(r.lines.some((l) => /"not there" for 400 of 400 named channels: none taken/.test(l)));
    assert.ok(!r.names.has(fresh), 'the new channel left without a name: asked again');
    assert.equal(r.json.checked, TODAY - RECHECK, 'no day counted as asked');
    assert.equal(r.names.get(ids[0]), 'n' + ids[0]);
    // (a few gone: taken)
    r = await build(Object.fromEntries(ids.filter((_, i) => i % 50).map((id) => [id, 'n' + id])));
    assert.ok(!r.lines.some((l) => /none taken/.test(l)));
    assert.equal(r.names.get(fresh), '');
    assert.equal(r.json.checked, TODAY);
});

test('a channel YouTube said it has not: asked again in its seventh of the days (GONE_RECHECK) besides its sixtieth, its name taken where the feed has one now; not on another day', async () => {
    const listed = [A, B, C, D, E, BOTH, I, F, G, H];
    const sixtieth = (id) => hash(id) % RECHECK === TODAY % RECHECK;
    const seventh = listed.filter((id) => hash(id) % GONE_RECHECK === TODAY % GONE_RECHECK && !sixtieth(id));
    const other = listed.filter((id) => hash(id) % GONE_RECHECK !== TODAY % GONE_RECHECK && !sixtieth(id));
    assert.ok(seventh.length && other.length, 'the fixtures have both');
    const kept = namesFile(listed.map((id) => [id, id === seventh[0] || id === other[0] ? '' : 'n' + id]));
    const yesterday = previous({ format: 1, source: 'older', checked: TODAY - 1, names: listed.length });
    const out = tmp();
    const api = youtube({ [seventh[0]]: 'Back again', [other[0]]: 'Not asked' });
    assert.equal((await run(args(out, '--previous', yesterday, '--names', kept), { get: api.get })).code, 0);
    assert.ok(api.asked.includes(seventh[0]), 'its seventh: asked');
    assert.ok(!api.asked.includes(other[0]), 'another day\'s: not');
    assert.equal(new Set(api.asked).size, api.asked.length, 'each once');
    const { names } = read(out);
    assert.equal(names.get(seventh[0]), 'Back again');
    assert.equal(names.get(other[0]), '');
    // (a second build the same day: its sixtieth and its seventh asked already)
    const again = youtube({ [seventh[0]]: 'Back again' });
    const today = previous({ format: 1, source: 'older', checked: TODAY, names: listed.length });
    assert.equal((await run(args(tmp(), '--previous', today, '--names', kept), { get: again.get })).code, 0);
    assert.ok(!again.asked.includes(seventh[0]), 'not asked again that day');
});

test('YouTube stopping the asking (429): the list written, exit 0 while few channels are left never asked; more than BEHIND_MOST left, exit 3 (mailed)', async () => {
    const dir = tmp();
    const ids = Array.from({ length: BEHIND_MOST + 1 }, (_, i) => 'UC' + String(i).padStart(22, '0'));
    const named = ID('n');
    fs.copyFileSync(WARN_FILE, path.join(dir, 'aislist_warnlist_channelids.txt'));
    const build = async (list) => {
        fs.writeFileSync(path.join(dir, 'aislist_blocklist_channelids.txt'), [named, ...list].join('\n') + '\n');
        const out = tmp();
        const r = await run(['--from', dir, '--out', out, '--min-block', '1', '--built', String(BUILT), '--names', namesFile([[named, 'Named']])],
            { get: youtube({}, [429]).get });
        return { ...r, json: read(out).json };
    };
    let r = await build(ids.slice(0, 10));
    assert.equal(r.code, 0, 'ten left: the next build asks them');
    assert.equal(r.json.named, 1);
    r = await build(ids);
    assert.equal(r.code, 3);
    assert.equal(r.json.named, 1, 'written all the same');
    assert.ok(r.lines.some((l) => /\d+ channels never asked of YouTube \(too many: HTTP 429\)/.test(l)), r.lines.join('\n'));
});

test('the recheck more than LAG_MOST days behind and not moved on by a build (YouTube answering 429 build after build): exit 3; moved on by one, as after a pause in AiSList\'s changes: exit 0', async () => {
    const listed = [A, B, C, D, E, BOTH, I, F, G, H];
    const kept = namesFile(listed.map((id) => [id, 'n' + id]));
    // (the last day asked more than LAG_MOST days back, the one after it A's sixtieth: A asked first, and refused. With
    // ten channels most days' sixtieths are empty, which count as answered; the lists' ~89,000 fill every one)
    let last = TODAY - LAG_MOST - 1;
    while ((last + 1) % RECHECK !== hash(A) % RECHECK) {
        last--;
    }
    const lagging = previous({ format: 1, source: 'older', checked: last, names: listed.length });
    let r = await run(args(tmp(), '--previous', lagging, '--names', kept), { get: youtube({}, [429]).get });
    assert.equal(r.code, 3);
    assert.ok(r.lines.some((l) => /the recheck \d+ days behind and not moved on \(too many: HTTP 429\)/.test(l)), r.lines.join('\n'));
    r = await run(args(tmp(), '--previous', lagging, '--names', kept), { get: youtube(Object.fromEntries(listed.map((id) => [id, 'n' + id]))).get });
    assert.equal(r.code, 0, 'answered: moved on');
});

test('YouTube refusing the feeds (FAILS_MOST in a row): the list written with the names it has, exit 3', async () => {
    const out = tmp();
    // (all ten due: the last day asked long ago)
    const old = previous({ format: 1, source: 'older', checked: TODAY - 70 });
    const r = await run(args(out, '--previous', old), { get: youtube({}, Array.from({ length: 10 }, () => 403)).get });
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
    const r = await run(args(same, '--previous', previous({ format: 1, source: SOURCE })), { get: refuse });
    assert.equal(r.code, 0);
    assert.deepEqual(r.lines, ['unchanged']);
    assert.deepEqual(fs.readdirSync(same), []);
    const other = tmp();
    await run(args(other, '--previous', previous({ format: 1, source: 'f'.repeat(25) })), { get: refuse });
    assert.deepEqual(fs.readdirSync(other).sort(), ['LICENSE-DATA.md', 'aislist.bin', 'aislist.json', 'names.tsv']);
    const none = tmp();
    await run(args(none, '--previous', path.join(tmp(), 'aislist.json')), { get: refuse });
    assert.ok(fs.existsSync(path.join(none, 'aislist.bin')));
});

test('nothing written where a list is cut short or half of the one before, names.tsv is shorter than the one before, or no channel has a name', async () => {
    const out = path.join(tmp(), 'out');
    const cut = tmp();
    fs.writeFileSync(path.join(cut, 'aislist_blocklist_channelids.txt'), fs.readFileSync(BLOCK_FILE, 'utf8').trimEnd());
    fs.copyFileSync(WARN_FILE, path.join(cut, 'aislist_warnlist_channelids.txt'));
    await assert.rejects(run(['--from', cut, '--out', out, '--min-block', '1'], { get: refuse }), /aislist_blocklist_channelids\.txt cut short/);
    await assert.rejects(run(args(out, '--previous', previous({ format: 1, source: 'older', block: 15 })), { get: refuse }),
        /only 7 blocklist channels \(at least 1 wanted, and half of the 15 published before\)/);
    assert.equal((await run(args(tmp(), '--previous', previous({ format: 1, source: 'older', block: 14 })), { get: refuse })).code, 0);
    // (names.tsv never shrinks: shorter, or gone, it is lost or broken)
    const ten = namesFile([[A, 'a'], [B, 'b'], [C, 'c'], [D, ''], [E, 'e'], [BOTH, 'both'], [I, 'i'], [F, 'f'], [G, 'g'], [H, 'h']]);
    await assert.rejects(run(args(out, '--names', ten, '--previous', previous({ format: 1, source: 'older', names: 11 })), { get: refuse }),
        /names\.tsv holds 10 names where the list published before had 11/);
    await assert.rejects(run(args(out, '--previous', previous({ format: 1, source: 'older', names: 11 })), { get: refuse }), /holds 0 names/);
    assert.equal((await run(args(tmp(), '--names', ten, '--previous', previous({ format: 1, source: 'older', names: 10 })), { get: refuse })).code, 0);
    // No names anywhere: theSiegs' not there, or not asked after they end (2027-01-17)
    const bare = tmp();
    fs.copyFileSync(BLOCK_FILE, path.join(bare, 'aislist_blocklist_channelids.txt'));
    fs.copyFileSync(WARN_FILE, path.join(bare, 'aislist_warnlist_channelids.txt'));
    await assert.rejects(run(['--from', bare, '--out', out, '--min-block', '1'], { get: refuse }), /none of the 10 channels has a name/);
    await assert.rejects(run(['--from', FIXTURES, '--out', out, '--min-block', '1', '--built', '1801000000'], { get: refuse }),
        /none of the 10 channels has a name/);
    assert.equal(fs.existsSync(out), false);
});

test('too few blocklist channels or a missing input: exit 1, nothing written', () => {
    const out = path.join(tmp(), 'out');
    assert.throws(() => execFileSync(process.execPath, [BUILD, '--from', FIXTURES, '--out', out], { stdio: 'pipe' }),
        (e) => e.status === 1 && /blocklist channels/.test(e.stderr));
    assert.throws(() => execFileSync(process.execPath, [BUILD, '--from', tmp(), '--out', out], { stdio: 'pipe' }),
        (e) => e.status === 1);
    assert.equal(fs.existsSync(out), false);
});
