// AiSList's channel lists (github.com/Override92/AiSList: its blocklist and its warnlist by channel id), each channel
// with its name on YouTube, packed into one small binary file that Bolli YouTube downloads and searches in place,
// without parsing megabytes of text on the TV.
//
// aislist.bin, little-endian: "AISL", u32 format (1), u32 built (unix seconds), u32 nBlockNames, u32 nBlockIds,
// u32 nWarnNames, u32 nWarnIds, u32 0 (reserved): 32 bytes; then four arrays of u32, each sorted ascending without
// duplicates: blockNames, blockIds, warnNames, warnIds. A u32 is hash() of a name or of an id (UC + 22). A channel on
// both lists is the blocklist's only. Beside it aislist.json (format, built, source, counts, size, credit),
// LICENSE-DATA.md and names.tsv.
//
// The names: a tile on the TV carries its channel's name and not its id, so the file holds each channel's name beside
// its id, and AiSList publishes ids alone. They are kept from one build to the next in names.tsv (id<TAB>name; a line
// without a name: YouTube has no such channel) and asked of the YouTube Data API (channels.list: 50 channels a
// request, each one unit of its 10,000 a day) for the channels that have none yet and, once a day, for a seventh of
// all (RECHECK: a channel renamed is found within a week). The key comes in the environment (YT_API_KEY) and is sent
// in a header, never in an address. Without a key, and for the first names.tsv, the names are
// theSiegs/aislist-channel-ids' (the same lists with names, which ends on 2027-01-17).
//
// node build.mjs --out <dir> [--previous <url of the published aislist.json>] [--names <url or path of the kept
//   names.tsv>] [--from <dir>] [--min-block <n>] [--built <unix seconds>] [--budget <requests>]
// --previous: when its source is the two lists' (sourceOf), prints "unchanged" and writes nothing.
// --from: reads the two lists (and theSiegs' two, where they are there) from a folder instead of downloading them.
// Exit 1, writing nothing, on a failed download, a list that is not channel ids, fewer than --min-block (10,000)
// blocklist channels, a names.tsv that is there and cannot be read, or fewer than half the channels named that the
// list published before had (the names lost: a list without them would no longer mark a tile). Exit 3 with the list
// written: YouTube's API refused the key (the list goes out with the names it has; the run is to fail after it).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const FORMAT = 1;
const AISLIST = 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/';
const FILES = { block: 'aislist_blocklist_channelids.txt', warn: 'aislist_warnlist_channelids.txt' };
const SIEGS = 'https://raw.githubusercontent.com/theSiegs/aislist-channel-ids/main/lists/';
const SIEGS_FILES = { block: 'aislist_blocklist_channels.tsv', warn: 'aislist_warnlist_channels.tsv' };
const API = 'https://www.googleapis.com/youtube/v3/channels';
/** Channels a request to the API (its most) */
const BATCH = 50;
/** Requests to the API at a time */
const AT_ONCE = 4;
/** Each channel's name is asked anew every this many days (a seventh of them a day) */
const RECHECK = 7;
const CREDIT = 'AiSList (https://github.com/Override92/AiSList) by the AiSList contributors, CC BY-NC 4.0; '
    + 'each channel\'s name as YouTube gives it; converted to hashes';
const LICENSE_URL = 'https://creativecommons.org/licenses/by-nc/4.0/';
const ID = /^UC[\w-]{22}$/;
const HEADER = 32;
/** What Python's str.split() takes for whitespace (theSiegs' lists made their names with it: cleanName) */
const SPACE = new RegExp('[' + [0x9, 0xa, 0xb, 0xc, 0xd, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002,
    0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000]
    .map((c) => String.fromCharCode(c)).join('') + ']+', 'g');

/** FNV-1a (32 bits) over a string's UTF-16 code units, as the TV computes it */
export function hash(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h;
}

/** A list's lines that count: not empty, not a comment (! or #), without a BOM or a CR */
function linesOf(text) {
    return (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split('\n').map((raw) => (raw.endsWith('\r') ? raw.slice(0, -1) : raw))
        .filter((line) => line.trim() && line[0] !== '!' && line[0] !== '#');
}

/** One of AiSList's lists by channel id: a line an id (what follows a tab is not read). ids: each valid one once, in
 * the list's order; bad: lines whose id is not one. Throws when the text does not look like the list: no id, or more
 * bad lines than 1% (and 10) */
export function parseIds(text) {
    const ids = new Set();
    const lines = linesOf(text);
    let bad = 0;
    for (const line of lines) {
        const id = line.split('\t')[0].trim();
        if (ID.test(id)) {
            ids.add(id);
        } else {
            bad++;
        }
    }
    if (!ids.size || bad > Math.max(10, lines.length * 0.01)) {
        throw new Error(`not a list of channel ids: ${ids.size} ids, ${bad} bad lines of ${lines.length}`);
    }
    return { ids: [...ids], bad };
}

/** A list of names (names.tsv, theSiegs'): lines of id<TAB>name. entries: every line with a valid id ({ id, name },
 * the name trimmed, '' when there is none); bad: lines whose id is not one. Throws when the text does not look like
 * the list: no entry, or more bad lines than 1% (and 10) */
export function parseTsv(text) {
    const entries = [];
    const lines = linesOf(text);
    let bad = 0;
    for (const line of lines) {
        const cols = line.split('\t');
        const id = cols[0].trim();
        if (!ID.test(id)) {
            bad++;
            continue;
        }
        entries.push({ id, name: (cols[1] || '').trim() });
    }
    if (!entries.length || bad > Math.max(10, lines.length * 0.01)) {
        throw new Error(`not a list of id<TAB>name: ${entries.length} entries, ${bad} bad lines of ${lines.length}`);
    }
    return { entries, bad };
}

/** A file's hash as git names it (a blob's): what GitHub's listing of AiSList's folder tells of each file */
export function blobSha(bytes) {
    return crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** The two lists' version, as the trigger makes it from GitHub's listing (trigger/worker.js): the first 12
 * characters of each file's hash */
export function sourceOf(blockBytes, warnBytes) {
    return blobSha(blockBytes).slice(0, 12) + '.' + blobSha(warnBytes).slice(0, 12);
}

/** A channel's name on one line as theSiegs' lists had it (runs of whitespace one space), and trimmed as a name read
 * back is (parseTsv: JavaScript's trim, which also takes a BOM), so a name asked here hashes as the one it replaces and
 * as itself in the builds after */
export function cleanName(title) {
    return String(title || '').replace(SPACE, ' ').trim();
}

/** One request to the API for up to BATCH channels: { names: Map id → name } of those YouTube has, or { stopped }:
 * 'quota' (the day's units spent), 'refused: …' (the key or the request: needs a look), 'failed: …' (no answer, or
 * its server's error twice: the next build asks again) */
async function askBatch(batch, key, get) {
    const url = `${API}?part=snippet&fields=${encodeURIComponent('items(id,snippet(title))')}&maxResults=${BATCH}`
        + `&id=${batch.join(',')}`;
    for (let again = false; ; again = true) {
        let res;
        try {
            res = await get(url, {
                headers: { 'X-Goog-Api-Key': key, Accept: 'application/json' }, signal: AbortSignal.timeout(30000)
            });
            if (res.ok) {
                const names = new Map();
                for (const item of (await res.json()).items || []) {
                    names.set(item.id, cleanName(item.snippet && item.snippet.title));
                }
                return { names };
            }
        } catch (e) {
            if (again) {
                return { stopped: `failed: ${e.message}` };
            }
            continue;
        }
        let reason = '';
        try {
            const error = (await res.json()).error || {};
            reason = (error.errors && error.errors[0] && error.errors[0].reason) || error.status || '';
        } catch (e) {
            // (an answer that is no JSON: its status alone)
        }
        if (/quotaExceeded|dailyLimitExceeded|rateLimitExceeded/i.test(reason)) {
            return { stopped: 'quota' };
        }
        if (res.status < 500) {
            return { stopped: `refused: HTTP ${res.status} ${reason}`.trimEnd() };
        }
        if (again) {
            return { stopped: `failed: HTTP ${res.status} ${reason}`.trimEnd() };
        }
    }
}

/** The names of channels (ids, in the order given) asked of YouTube's Data API with key, at most budget requests,
 * AT_ONCE at a time. found: Map id → name; none: ids YouTube answered without (no such channel, or one without a
 * name); asked: requests answered; left: ids not asked (the budget, or stopped: askBatch's, '' none). get is fetch
 * (tests give their own) */
export async function askNames(ids, key, get = fetch, budget = Infinity) {
    const found = new Map();
    const none = [];
    let asked = 0;
    let stopped = '';
    let next = 0;
    const one = async () => {
        while (!stopped && next * BATCH < ids.length && next < budget) {
            const batch = ids.slice(next * BATCH, ++next * BATCH);
            const r = await askBatch(batch, key, get);
            if (r.stopped) {
                stopped = stopped || r.stopped;
                return;
            }
            asked++;
            for (const id of batch) {
                const name = r.names.get(id);
                if (name) {
                    found.set(id, name);
                } else {
                    none.push(id);
                }
            }
        }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, one));
    return { found, none, asked, left: ids.length - found.size - none.length, stopped };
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

/** The two lists' entries ({ id, name }, '' no name) as the four hash arrays; the warnlist without the blocklist's
 * channels (by id; their names on the warnlist go too) and without any hash that is on the blocklist already. both:
 * warnlist channels dropped */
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

async function download(get, url, timeout = 60000) {
    const res = await get(url, { signal: AbortSignal.timeout(timeout) });
    if (!res.ok) {
        throw new Error(`${url}: HTTP ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
}

/** The names kept by the build before (names.tsv at a web address or a path) as Map id → name ('' YouTube had none);
 * null: none kept yet (the first build: HTTP 404, no such file). Throws where it is there and cannot be read */
async function keptNames(where, get) {
    let text;
    if (/^https?:/.test(where)) {
        const res = await get(where, { signal: AbortSignal.timeout(60000) });
        if (res.status === 404) {
            return null;
        }
        if (!res.ok) {
            throw new Error(`${where}: HTTP ${res.status}`);
        }
        text = await res.text();
    } else if (!fs.existsSync(where)) {
        return null;
    } else {
        text = fs.readFileSync(where, 'utf8');
    }
    return new Map(parseTsv(text).entries.map((e) => [e.id, e.name]));
}

/** theSiegs' two lists' names as Map id → name (those with one); null: not to be had (a line says why) */
async function siegsNames(from, get) {
    const names = new Map();
    try {
        for (const file of [SIEGS_FILES.warn, SIEGS_FILES.block]) {
            const text = from ? fs.readFileSync(path.join(from, file), 'utf8') : (await download(get, SIEGS + file)).toString('utf8');
            for (const e of parseTsv(text).entries) {
                if (e.name) {
                    names.set(e.id, e.name);
                }
            }
        }
    } catch (e) {
        console.log(`theSiegs' names not read (${e.message})`);
        return null;
    }
    return names;
}

function args(argv) {
    const o = { minBlock: 10000, budget: 2000 };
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
        } else if (k === '--names') {
            o.names = v;
        } else if (k === '--from') {
            o.from = v;
        } else if (k === '--min-block') {
            o.minBlock = Number(v);
        } else if (k === '--built') {
            o.built = Number(v);
        } else if (k === '--budget') {
            o.budget = Number(v);
        } else {
            throw new Error(`unknown option ${k}`);
        }
    }
    if (!o.out) {
        throw new Error('--out <dir> is needed');
    }
    return o;
}

/** deps (tests): get in fetch's place, key in the environment's YT_API_KEY's */
export async function main(argv, deps = {}) {
    const o = args(argv);
    const get = deps.get || fetch;
    const key = deps.key !== undefined ? deps.key : process.env.YT_API_KEY || '';
    const t0 = Date.now();
    const read = o.from ? (name) => fs.promises.readFile(path.join(o.from, name)) : (name) => download(get, AISLIST + name);
    const [blockBytes, warnBytes] = await Promise.all([read(FILES.block), read(FILES.warn)]);
    const source = sourceOf(blockBytes, warnBytes);
    let prev = null;
    if (o.previous) {
        try {
            prev = JSON.parse((await download(get, o.previous, 20000)).toString('utf8'));
        } catch (e) {
            console.log(`previous not read (${e.message}): building`);
        }
        if (prev && prev.format === FORMAT && prev.source === source) {
            console.log('unchanged');
            return 0;
        }
    }
    const block = parseIds(blockBytes.toString('utf8'));
    const warn = parseIds(warnBytes.toString('utf8'));
    if (block.ids.length < o.minBlock) {
        throw new Error(`only ${block.ids.length} blocklist channels (at least ${o.minBlock} wanted)`);
    }
    const all = [...new Set([...block.ids, ...warn.ids])];
    const built = o.built ?? Math.floor(Date.now() / 1000);

    // The names: those kept (of the channels still listed), theSiegs' over them where there is no key or nothing
    // kept, then YouTube's for the channels without one and for the day's seventh
    const kept = o.names ? await keptNames(o.names, get) : null;
    const names = new Map();
    for (const id of kept ? all : []) {
        if (kept.has(id)) {
            names.set(id, kept.get(id));
        }
    }
    const siegs = !key || !kept ? await siegsNames(o.from, get) : null;
    for (const id of siegs ? all : []) {
        if (siegs.has(id)) {
            names.set(id, siegs.get(id));
        }
    }
    const today = Math.floor(built / 86400);
    let checked = prev && Number.isInteger(prev.checked) ? prev.checked : 0;
    let api = null;
    if (key) {
        const fresh = all.filter((id) => !names.has(id));
        const again = checked === today ? [] : all.filter((id) => names.has(id) && hash(id) % RECHECK === today % RECHECK);
        api = await askNames([...fresh, ...again], key, get, o.budget);
        for (const [id, name] of api.found) {
            names.set(id, name);
        }
        // (a channel YouTube no longer has keeps the name it had; one that never had one is not asked every build)
        for (const id of api.none) {
            if (!names.has(id)) {
                names.set(id, '');
            }
        }
        if (!api.left) {
            checked = today;
        }
    }
    const named = all.filter((id) => names.get(id)).length;
    const before = prev && Number.isFinite(prev.named) ? prev.named : null;
    if (before !== null ? named < before * 0.5 : named < all.length * 0.5) {
        throw new Error(`only ${named} of ${all.length} channels have a name`
            + (before !== null ? ` (${before} in the list published before)` : '') + ': not published');
    }

    const entry = (id) => ({ id, name: names.get(id) || '' });
    const blockEntries = block.ids.map(entry);
    const a = arrays(blockEntries, warn.ids.map(entry));
    const bin = pack({ ...a, built });
    const credit = CREDIT + (siegs ? '; names via theSiegs/aislist-channel-ids' : '');
    const json = {
        format: FORMAT, built, source, block: a.blockIds.length, warn: a.warnIds.length, named, checked, bytes: bin.length,
        credit
    };
    const license = `# Data licence\n\n${credit}.\n\nLicence: CC BY-NC 4.0, ${LICENSE_URL}\n\n`
        + 'Changes made: names and ids hashed (FNV-1a, 32 bits); a channel on both lists is kept on the blocklist only. '
        + 'names.tsv: the lists\' channels by id, each with its name on YouTube.\n';
    const namesText = '! The channels on AiSList\'s lists (https://github.com/Override92/AiSList, CC BY-NC 4.0) by id, each '
        + 'with its name on YouTube as last asked\n! (a line without a name: YouTube has no such channel). Kept from one '
        + 'build to the next: build.mjs\n'
        + all.filter((id) => names.has(id)).sort().map((id) => `${id}\t${names.get(id)}\n`).join('');
    fs.mkdirSync(o.out, { recursive: true });
    fs.writeFileSync(path.join(o.out, 'aislist.bin'), bin);
    fs.writeFileSync(path.join(o.out, 'aislist.json'), JSON.stringify(json) + '\n');
    fs.writeFileSync(path.join(o.out, 'LICENSE-DATA.md'), license);
    fs.writeFileSync(path.join(o.out, 'names.tsv'), namesText);
    const odd = oddities(blockEntries);
    console.log(`source ${source}`);
    console.log(`block: ${a.blockIds.length} ids, ${a.blockNames.length} names, ${block.bad} bad lines skipped`);
    console.log(`warn: ${a.warnIds.length} ids, ${a.warnNames.length} names, ${warn.bad} bad lines skipped, `
        + `${a.both} on the blocklist too`);
    console.log(`names: ${named} of ${all.length} channels, ${kept ? kept.size : 'none'} kept before`
        + (siegs ? `, theSiegs' ${siegs.size} read` : '')
        + (api ? `, YouTube asked ${api.asked} times: ${api.found.size} named, ${api.none.length} not there`
            + (api.left ? `, ${api.left} not asked` : '') + (api.stopped ? ` (${api.stopped})` : '') : ', no key: none asked')
        + `; without one ${all.length - named}`);
    console.log(`blocklist names: ${odd.names} distinct, ${odd.shared} shared by several channels (${odd.channels} `
        + `channels), ${odd.clashes} hash clashes`);
    console.log(`aislist.bin ${bin.length} bytes (gzip ${zlib.gzipSync(bin, { level: 9 }).length}), aislist.json `
        + `${JSON.stringify(json).length + 1} bytes, names.tsv ${Buffer.byteLength(namesText)} bytes, ${Date.now() - t0} ms`);
    if (api && api.stopped.startsWith('refused')) {
        console.error(`aislist: YouTube's API refused (${api.stopped.slice(9)}): the list is written with the names it had`);
        return 3;
    }
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
        console.error(`aislist: ${e.message}`);
        process.exit(1);
    });
}
