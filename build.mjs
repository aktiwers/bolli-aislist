// AiSList's channel lists (via theSiegs/aislist-channel-ids: a channel id, a tab, its name) packed into one small
// binary file that Bolli YouTube downloads and searches in place, without parsing megabytes of text on the TV.
//
// aislist.bin, little-endian: "AISL", u32 format (1), u32 built (unix seconds), u32 nBlockNames, u32 nBlockIds,
// u32 nWarnNames, u32 nWarnIds, u32 0 (reserved): 32 bytes; then four arrays of u32, each sorted ascending without
// duplicates: blockNames, blockIds, warnNames, warnIds. A u32 is hash() of a name (trimmed, otherwise as given) or of
// an id (UC + 22). A channel on both lists is the blocklist's only. Beside it aislist.json (format, built, source
// commit, counts, size, credit) and LICENSE-DATA.md.
//
// node build.mjs --out <dir> [--previous <url of the published aislist.json>] [--from <dir>]
//   [--min-block <n>] [--built <unix seconds>]
// --previous: when its source is stats.json's source_commit, prints "unchanged" and writes nothing.
// --from: reads stats.json and the two TSVs from a folder instead of downloading them.
// Exit 1, writing nothing, on a failed download, a TSV that is not id<TAB>name, or fewer than --min-block (10,000)
// blocklist channels.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const FORMAT = 1;
const SOURCE = 'https://raw.githubusercontent.com/theSiegs/aislist-channel-ids/main/lists/';
const FILES = { stats: 'stats.json', block: 'aislist_blocklist_channels.tsv', warn: 'aislist_warnlist_channels.tsv' };
const CREDIT = 'AiSList (https://github.com/Override92/AiSList) by the AiSList contributors, CC BY-NC 4.0, '
    + 'via theSiegs/aislist-channel-ids; converted to hashes';
const LICENSE_URL = 'https://creativecommons.org/licenses/by-nc/4.0/';
const ID = /^UC[\w-]{22}$/;
const HEADER = 32;

/** FNV-1a (32 bits) over a string's UTF-16 code units, as the TV computes it */
export function hash(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h;
}

/** One list's text: lines of id<TAB>name; lines starting with ! or # and empty lines are comments. entries: every
 * line with a valid id ({ id, name }, the name trimmed, '' when there is none); bad: lines whose id is not one.
 * Throws when the text does not look like the list: no entry, or more bad lines than 1% (and 10) */
export function parseTsv(text) {
    const entries = [];
    let bad = 0;
    let lines = 0;
    for (const raw of text.replace(/^﻿/, '').split('\n')) {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        if (!line.trim() || line[0] === '!' || line[0] === '#') {
            continue;
        }
        lines++;
        const cols = line.split('\t');
        const id = cols[0].trim();
        if (!ID.test(id)) {
            bad++;
            continue;
        }
        entries.push({ id, name: (cols[1] || '').trim() });
    }
    if (!entries.length || bad > Math.max(10, lines * 0.01)) {
        throw new Error(`not a list of id<TAB>name: ${entries.length} entries, ${bad} bad lines of ${lines}`);
    }
    return { entries, bad };
}

/** Hashes sorted ascending, duplicates and those in `minus` (a sorted array) removed */
function uniqueSorted(strings, minus = []) {
    const out = Uint32Array.from(strings, hash).sort();
    const drop = new Set(minus);
    let n = 0;
    for (let i = 0; i < out.length; i++) {
        if ((n === 0 || out[i] !== out[n - 1]) && !drop.has(out[i])) {
            out[n++] = out[i];
        }
    }
    return out.slice(0, n);
}

/** The two lists' entries as the four hash arrays; the warnlist without the blocklist's channels (by id; their names
 * on the warnlist go too) and without any hash that is on the blocklist already. both: warnlist channels dropped */
export function arrays(blockEntries, warnEntries) {
    const blockIdSet = new Set(blockEntries.map((e) => e.id));
    const warn = warnEntries.filter((e) => !blockIdSet.has(e.id));
    const names = (list) => list.map((e) => e.name).filter((n) => n);
    const blockNames = uniqueSorted(names(blockEntries));
    const blockIds = uniqueSorted([...blockIdSet]);
    return {
        both: warnEntries.length - warn.length, blockNames, blockIds,
        warnNames: uniqueSorted(names(warn), blockNames),
        warnIds: uniqueSorted(warn.map((e) => e.id), blockIds)
    };
}

/** The file: header and the four arrays (each already sorted and unique) */
export function pack({ blockNames, blockIds, warnNames, warnIds, built }) {
    const lists = [blockNames, blockIds, warnNames, warnIds];
    const buf = Buffer.alloc(HEADER + 4 * lists.reduce((n, a) => n + a.length, 0));
    buf.write('AISL', 0, 'latin1');
    buf.writeUInt32LE(FORMAT, 4);
    buf.writeUInt32LE(built >>> 0, 8);
    lists.forEach((a, i) => buf.writeUInt32LE(a.length, 12 + 4 * i));
    buf.writeUInt32LE(0, 28);
    let at = HEADER;
    for (const a of lists) {
        for (const v of a) {
            buf.writeUInt32LE(v >>> 0, at);
            at += 4;
        }
    }
    return buf;
}

/** The file read back: { format, built, blockNames, blockIds, warnNames, warnIds } (the arrays as Uint32Array) */
export function unpack(buf) {
    if (buf.length < HEADER || buf.toString('latin1', 0, 4) !== 'AISL') {
        throw new Error('not an AISL file');
    }
    const counts = [0, 1, 2, 3].map((i) => buf.readUInt32LE(12 + 4 * i));
    if (buf.length !== HEADER + 4 * counts.reduce((a, b) => a + b, 0)) {
        throw new Error('AISL file of the wrong size');
    }
    const out = { format: buf.readUInt32LE(4), built: buf.readUInt32LE(8) };
    let at = HEADER;
    ['blockNames', 'blockIds', 'warnNames', 'warnIds'].forEach((k, i) => {
        const a = new Uint32Array(counts[i]);
        for (let j = 0; j < a.length; j++, at += 4) {
            a[j] = buf.readUInt32LE(at);
        }
        out[k] = a;
    });
    return out;
}

/** Names that several channels share: how many distinct names have more than one id, and how many distinct names
 * share a hash with another (32 bits over ~70k names: about one expected) */
export function oddities(entries) {
    const ids = new Map();
    for (const e of entries) {
        if (e.name) {
            (ids.get(e.name) || ids.set(e.name, new Set()).get(e.name)).add(e.id);
        }
    }
    let shared = 0;
    let channels = 0;
    for (const s of ids.values()) {
        if (s.size > 1) {
            shared++;
            channels += s.size;
        }
    }
    const byHash = new Map();
    let clashes = 0;
    for (const name of ids.keys()) {
        const h = hash(name);
        if (byHash.has(h)) {
            clashes++;
        } else {
            byHash.set(h, name);
        }
    }
    return { names: ids.size, shared, channels, clashes };
}

async function download(url, timeout = 60000) {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    if (!res.ok) {
        throw new Error(`${url}: HTTP ${res.status}`);
    }
    return res.text();
}

function args(argv) {
    const o = { minBlock: 10000 };
    for (let i = 0; i < argv.length; i++) {
        const k = argv[i];
        const v = argv[++i];
        if (v === undefined) {
            throw new Error(`${k} wants a value`);
        }
        if (k === '--out') {
            o.out = v;
        } else if (k === '--previous') {
            o.previous = v;
        } else if (k === '--from') {
            o.from = v;
        } else if (k === '--min-block') {
            o.minBlock = Number(v);
        } else if (k === '--built') {
            o.built = Number(v);
        } else {
            throw new Error(`unknown option ${k}`);
        }
    }
    if (!o.out) {
        throw new Error('--out <dir> is needed');
    }
    return o;
}

export async function main(argv) {
    const o = args(argv);
    const t0 = Date.now();
    const read = o.from
        ? async (name) => fs.promises.readFile(path.join(o.from, name), 'utf8')
        : (name) => download(SOURCE + name);
    const stats = JSON.parse(await read(FILES.stats));
    const source = stats.source_commit;
    if (typeof source !== 'string' || !source) {
        throw new Error('stats.json has no source_commit');
    }
    if (o.previous) {
        let prev = null;
        try {
            prev = JSON.parse(await download(o.previous, 20000));
        } catch (e) {
            console.log(`previous not read (${e.message}): building`);
        }
        if (prev && prev.format === FORMAT && prev.source === source) {
            console.log('unchanged');
            return 0;
        }
    }
    const [blockText, warnText] = await Promise.all([read(FILES.block), read(FILES.warn)]);
    const block = parseTsv(blockText);
    const warn = parseTsv(warnText);
    const a = arrays(block.entries, warn.entries);
    if (a.blockIds.length < o.minBlock) {
        throw new Error(`only ${a.blockIds.length} blocklist channels (at least ${o.minBlock} wanted)`);
    }
    const built = o.built ?? Math.floor(Date.now() / 1000);
    const bin = pack({ ...a, built });
    const json = {
        format: FORMAT, built, source, block: a.blockIds.length, warn: a.warnIds.length, bytes: bin.length, credit: CREDIT
    };
    const license = `# Data licence\n\n${CREDIT}.\n\nLicence: CC BY-NC 4.0, ${LICENSE_URL}\n\n`
        + 'Changes made: names and ids hashed (FNV-1a, 32 bits); a channel on both lists is kept on the blocklist only.\n';
    fs.mkdirSync(o.out, { recursive: true });
    fs.writeFileSync(path.join(o.out, 'aislist.bin'), bin);
    fs.writeFileSync(path.join(o.out, 'aislist.json'), JSON.stringify(json) + '\n');
    fs.writeFileSync(path.join(o.out, 'LICENSE-DATA.md'), license);
    const odd = oddities(block.entries);
    console.log(`source ${source}`);
    console.log(`block: ${block.entries.length} lines, ${a.blockIds.length} ids, ${a.blockNames.length} names, `
        + `${block.bad} bad ids skipped`);
    console.log(`warn: ${warn.entries.length} lines, ${a.warnIds.length} ids, ${a.warnNames.length} names, `
        + `${warn.bad} bad ids skipped, ${a.both} on the blocklist too`);
    console.log(`blocklist names: ${odd.names} distinct, ${odd.shared} shared by several channels (${odd.channels} `
        + `channels), ${odd.clashes} hash clashes`);
    console.log(`aislist.bin ${bin.length} bytes (gzip ${zlib.gzipSync(bin, { level: 9 }).length}), aislist.json `
        + `${JSON.stringify(json).length + 1} bytes, ${Date.now() - t0} ms`);
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
        console.error(`aislist: ${e.message}`);
        process.exit(1);
    });
}
