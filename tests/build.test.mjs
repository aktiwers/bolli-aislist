// AiSList's lists packed for the TV (build.mjs): the hash pinned to known values (UTF-16 code units, so
// an emoji's two halves), the lists read from small fixtures (comments, CRLF, a duplicate, an empty name, an invalid
// id, names trimmed and otherwise kept), the file's header, counts, sorted unique arrays and size, a channel on both
// lists kept on the blocklist only, pack and unpack round-tripping, a published aislist.json of the same source
// leaving everything as it is, and the sanity checks that abort without writing. No request leaves this machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash, parseTsv, pack, unpack, main } from '../build.mjs';

const BUILD = fileURLToPath(new URL('../build.mjs', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const SOURCE = '0123456789abcdef0123456789abcdef01234567';
const BUILT = 1796700000;

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aislist-'));
const sorted = (a) => a.every((v, i) => i === 0 || a[i - 1] < v);
const hashes = (...s) => s.map(hash).sort((a, b) => a - b);
/** Runs main() with its console quiet; returns its exit code and what it printed */
async function run(argv) {
    const log = console.log;
    const lines = [];
    console.log = (s) => lines.push(String(s));
    try {
        return { code: await main(argv), lines };
    } finally {
        console.log = log;
    }
}

test('hash is FNV-1a over UTF-16 code units', () => {
    assert.equal(hash(''), 0x811c9dc5);
    assert.equal(hash('a'), 0xe40c292c);
    assert.equal(hash('AI Stories'), 0xc60b3ffa);
    assert.equal(hash('Café ☕'), 0x99331a33);
    assert.equal(hash('😀'), 0xcb31c4b8);
});

test('parseTsv skips comments and invalid ids, trims names, keeps empty ones as ""', () => {
    const { entries, bad } = parseTsv(fs.readFileSync(path.join(FIXTURES, 'aislist_blocklist_channels.tsv'), 'utf8'));
    assert.equal(bad, 1);
    assert.equal(entries.length, 7);
    assert.deepEqual(entries[0], { id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'AI Stories' });
    assert.equal(entries[1].name, 'Café ☕');
    assert.equal(entries[3].name, '');
    assert.throws(() => parseTsv('name\tUCaaaaaaaaaaaaaaaaaaaaaa\n'.repeat(20)), /not a list/);
    assert.throws(() => parseTsv('! only a comment\n'), /not a list/);
});

test('the file built from the fixtures', async () => {
    const out = tmp();
    const { code } = await run(['--from', FIXTURES, '--out', out, '--min-block', '1', '--built', String(BUILT)]);
    assert.equal(code, 0);
    const bin = fs.readFileSync(path.join(out, 'aislist.bin'));
    assert.equal(bin.toString('latin1', 0, 4), 'AISL');
    assert.equal(bin.readUInt32LE(4), 1);
    assert.equal(bin.readUInt32LE(8), BUILT);
    assert.equal(bin.readUInt32LE(28), 0);
    const f = unpack(bin);
    assert.deepEqual([...f.blockNames], hashes('AI Stories', 'Café ☕', "Chloe's kitchen 💖", 'Both Lists'));
    assert.deepEqual([...f.blockIds], hashes('UCaaaaaaaaaaaaaaaaaaaaaa', 'UCbbbbbbbbbbbbbbbbbbbbbb',
        'UCcccccccccccccccccccccc', 'UCdddddddddddddddddddddd', 'UCeeeeeeeeeeeeeeeeeeeeee', 'UC-_-_-_-_-_-_-_-_-_-_-_'));
    // the channel on both lists and its warnlist name are gone from the warn arrays, and so is a name on the blocklist
    assert.deepEqual([...f.warnNames], hashes('Maybe AI', 'École IA'));
    assert.deepEqual([...f.warnIds], hashes('UCffffffffffffffffffffff', 'UCgggggggggggggggggggggg', 'UChhhhhhhhhhhhhhhhhhhhhh'));
    const counts = [12, 16, 20, 24].map((at) => bin.readUInt32LE(at));
    assert.deepEqual(counts, [4, 6, 2, 3]);
    assert.equal(bin.length, 32 + 4 * 15);
    for (const a of [f.blockNames, f.blockIds, f.warnNames, f.warnIds]) {
        assert.ok(sorted(a), 'sorted ascending, no duplicates');
    }
    const json = JSON.parse(fs.readFileSync(path.join(out, 'aislist.json'), 'utf8'));
    assert.deepEqual(Object.keys(json), ['format', 'built', 'source', 'block', 'warn', 'bytes', 'credit']);
    assert.equal(json.format, 1);
    assert.equal(json.built, BUILT);
    assert.equal(json.source, SOURCE);
    assert.equal(json.block, 6);
    assert.equal(json.warn, 3);
    assert.equal(json.bytes, bin.length);
    assert.match(json.credit, /CC BY-NC 4\.0/);
    const license = fs.readFileSync(path.join(out, 'LICENSE-DATA.md'), 'utf8');
    assert.match(license, /https:\/\/creativecommons\.org\/licenses\/by-nc\/4\.0\//);
    assert.match(license, /names and ids hashed/);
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

test('a published file of the same source leaves everything as it is; another source or none builds', async (t) => {
    let answer = { format: 1, source: SOURCE };
    const server = http.createServer((req, res) => {
        if (!answer) {
            res.writeHead(404).end();
        } else {
            res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
        }
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => server.close());
    const previous = `http://127.0.0.1:${server.address().port}/aislist.json`;
    const argv = (out) => ['--from', FIXTURES, '--out', out, '--min-block', '1', '--previous', previous];
    const same = tmp();
    const r = await run(argv(same));
    assert.equal(r.code, 0);
    assert.deepEqual(r.lines, ['unchanged']);
    assert.deepEqual(fs.readdirSync(same), []);
    answer = { format: 1, source: 'f'.repeat(40) };
    const other = tmp();
    await run(argv(other));
    assert.deepEqual(fs.readdirSync(other).sort(), ['LICENSE-DATA.md', 'aislist.bin', 'aislist.json']);
    answer = null;
    const none = tmp();
    await run(argv(none));
    assert.ok(fs.existsSync(path.join(none, 'aislist.bin')));
});

test('too few blocklist channels or a missing input: exit 1, nothing written', () => {
    const out = path.join(tmp(), 'out');
    assert.throws(() => execFileSync(process.execPath, [BUILD, '--from', FIXTURES, '--out', out], { stdio: 'pipe' }),
        (e) => e.status === 1 && /blocklist channels/.test(e.stderr));
    assert.throws(() => execFileSync(process.execPath, [BUILD, '--from', tmp(), '--out', out], { stdio: 'pipe' }),
        (e) => e.status === 1);
    assert.equal(fs.existsSync(out), false);
});
