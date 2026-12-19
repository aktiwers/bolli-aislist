// AiSList's channel lists (github.com/Override92/AiSList: its blocklist and its warnlist by channel id), each channel
// with its name on YouTube, packed into one small binary file that Bolli YouTube downloads and searches in place,
// without parsing megabytes of text on the TV.
//
// aislist.bin, little-endian: "AISL", u32 format (1), u32 built (unix seconds), u32 nBlockNames, u32 nBlockIds,
// u32 nWarnNames, u32 nWarnIds, u32 0 (reserved): 32 bytes; then four arrays of u32, each sorted ascending without
// duplicates: blockNames, blockIds, warnNames, warnIds. A u32 is hash() of a name or of an id (UC + 22). A channel on
// both lists is the blocklist's only. Beside it aislist.json (format, built, source, block, warn, named, names,
// checked, bytes, credit), LICENSE-DATA.md and names.tsv.
//
// The names: a tile on the TV carries its channel's name and not its id, so the file holds each channel's name beside
// its id, and AiSList publishes ids alone. They are kept from one build to the next in names.tsv (id<TAB>name; a line
// without a name: YouTube has no such channel), every channel ever named, also one that has left the lists (AiSList
// takes some off and puts them back): a name once kept changes only by YouTube's answer. YouTube is asked by each
// channel's public feed (youtube.com/feeds/videos.xml?channel_id=…: no key, no account; its name the feed's author;
// 404: no such channel), one request a channel, AT_ONCE at a time, at most --budget channels a build, for each
// channel without a name and for a sixtieth of all each day (RECHECK; the days without a build are
// caught up at the next ones: a channel renamed is found within about two months); a channel YouTube said it has not is
// asked again within a week as well (GONE_RECHECK: a feed's passing 404 costs no more). The first build, with nothing
// kept, takes theSiegs/aislist-channel-ids' names first (the same lists with names, until 2027-01-17).
// (On the TV, Home's tiles carry no channel id, the other screens' mostly do: so the names.)
//
// node build.mjs --out <dir> [--previous <the published aislist.json>] [--names <the published names.tsv>]
//   [--from <dir>] [--min-block <n>] [--built <unix seconds>] [--budget <requests>]
// --previous, --names: files (none there: the first build). When the previous list is of the same lists
// (sourceOf), prints "unchanged" and writes nothing.
// --from: reads the two lists (and theSiegs' two, where they are there) from a folder instead of downloading them.
// Exit 1, writing nothing: a failed download; a list that is not channel ids or does not end with a line's end (cut
// short); fewer blocklist channels than --min-block (10,000) or than half the list published before; names.tsv
// holding fewer names than the list published before said it had (it never shrinks); or no channel with a name.
// Exit 3 with the list written: YouTube refused the feeds (HTTP 403 or the like) or answered with something else, for
// FAILS_MOST channels in a row, or more than BEHIND_MOST channels are left never asked, or the recheck is more than
// LAG_MOST days behind and this build moved it on by none (YouTube stopping the builds' asking by 429 or failing, build
// after build: one build stopped so is let be, its channels asked by the next). The list goes out with the names it
// has; the run is to fail after it, so it is mailed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const FORMAT = 1;
const AISLIST = 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/';
const FILES = { block: 'aislist_blocklist_channelids.txt', warn: 'aislist_warnlist_channelids.txt' };
const SIEGS = 'https://raw.githubusercontent.com/theSiegs/aislist-channel-ids/main/lists/';
/** theSiegs' lists, the warnlist first (a channel on both has the blocklist's name) */
const SIEGS_FILES = ['aislist_warnlist_channels.tsv', 'aislist_blocklist_channels.tsv'];
/** theSiegs' lists end on 2027-01-17: never asked after (unix seconds); their names are all kept by then */
const SIEGS_UNTIL = Date.UTC(2027, 0, 18) / 1000;
/** A channel's public feed, its id after it */
const FEED = 'https://www.youtube.com/feeds/videos.xml?channel_id=';
/** Requests to YouTube at a time */
const AT_ONCE = 4;
/** Each channel's name is asked anew every this many days (a sixtieth of them a day: ~1,500 of ~89,000, within the
 * budget with room for new channels and the lists' growth) */
export const RECHECK = 60;
/** A channel kept without a name (YouTube said it has none) is asked again every this many days besides (a seventh of
 * them a day, a build's day): a feed that answered 404 in passing for a channel that is there names it within a week */
export const GONE_RECHECK = 7;
/** More channels than this left never asked after a build (no name, not even "not there") fail the run, mailed: the
 * names falling behind (a build's budget asks 3,000; a day's new channels are tens) */
export const BEHIND_MOST = 1000;
/** The recheck this many days behind with no day of it answered by a build fails the run, mailed (a build after a
 * pause in AiSList's changes catches up by its budget, moving it on) */
export const LAG_MOST = 7;
/** Channels whose feed failed in a row (no answer, a server's error, a refusal, not a feed) that stop a build's asking:
 * one channel's failing is that channel's, skipped (asked again by the next build), this many in a row YouTube's */
const FAILS_MOST = 8;
/** Named channels answered at least this many in a build before "not there" for most of them is taken as YouTube's
 * trouble */
const LOST_SURE = 20;
/** XML's named escapes */
const XML_NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
const CREDIT = 'AiSList (https://github.com/Override92/AiSList) by the AiSList contributors, CC BY-NC 4.0; '
    + 'each channel\'s name as YouTube gives it, the first ones via theSiegs/aislist-channel-ids; converted to hashes';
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

/** One of AiSList's lists by channel id: a line an id (parseTsv's rules; what follows a tab is not read). ids: each
 * valid one once, in the list's order; bad: lines whose id is not one */
export function parseIds(text) {
    const { entries, bad } = parseTsv(text);
    return { ids: [...new Set(entries.map((e) => e.id))], bad };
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

/** XML's escapes in a feed's text undone (&amp; &lt; &gt; &quot; &apos; and numbered ones; a number no character has
 * kept as it is) */
export function unescapeXml(text) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, e) => {
        if (e[0] !== '#') {
            return XML_NAMED[e.toLowerCase()];
        }
        const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : whole;
    });
}

/** One channel's name from its public feed, asked once more where it got no answer or its server's error (unless the
 * build stopped meanwhile: stopped()): { name } ('' for HTTP 404: YouTube has no such channel; also for a feed naming
 * none), { fail } (this channel skipped): 'failed: …' (no answer, a server's error), 'refused: HTTP …', 'changed: not
 * a feed' (an answer of another kind: a page, another format), or {} for HTTP 429, the build stopped by it (stop: at
 * once, so that no request of the others' goes out after it) */
async function askName(id, get, stop, stopped) {
    const once = async () => {
        let res;
        let text;
        try {
            res = await get(FEED + id, { signal: AbortSignal.timeout(15000) });
            // (read whole, also a refusal's: its connection kept for the next)
            text = await res.text();
        } catch (e) {
            return { fail: `failed: ${e.message}`, again: true };
        }
        if (res.ok) {
            if (!/<feed[\s>]/.test(text)) {
                return { fail: 'changed: not a feed' };
            }
            const m = /<author>\s*<name>([^<]*)<\/name>/.exec(text);
            return { name: m ? cleanName(unescapeXml(m[1])) : '' };
        }
        if (res.status === 404) {
            return { name: '' };
        }
        if (res.status === 429) {
            stop('too many: HTTP 429');
            return {};
        }
        return { fail: `${res.status < 500 ? 'refused' : 'failed'}: HTTP ${res.status}`, again: res.status >= 500 };
    };
    const r = await once();
    return r.again && !stopped() ? once() : r;
}

/** The names of channels (ids, in the order given) asked of YouTube by their feeds, at most budget channels, AT_ONCE
 * at a time: { found: Map id → name ('' where YouTube has no such channel; a channel whose feed failed not in it),
 * stopped: why it stopped before all were asked, '' where it did not (the budget may still have; a refusal or a
 * change named over the rest, being what needs a look) }. get is fetch (tests give their own) */
export async function askNames(ids, get = fetch, budget = Infinity) {
    const found = new Map();
    let stopped = '';
    let fails = 0;
    let next = 0;
    const stop = (why) => {
        stopped = !stopped || /^(refused|changed)/.test(why) ? why : stopped;
    };
    const isStopped = () => stopped !== '';
    const one = async () => {
        while (!stopped && next < ids.length && next < budget) {
            const id = ids[next++];
            const r = await askName(id, get, stop, isStopped);
            if (r.fail) {
                if (++fails >= FAILS_MOST) {
                    stop(r.fail);
                }
            } else if (r.name !== undefined) {
                fails = 0;
                found.set(id, r.name);
            }
        }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, one));
    return { found, stopped };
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

async function download(get, url) {
    const res = await get(url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) {
        throw new Error(`${url}: HTTP ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
}

/** A file's text; null where there is none */
function readIfThere(file) {
    return file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

/** theSiegs' names as Map id → name (those with one); null: not to be had (a line says why) */
async function siegsNames(from, get) {
    try {
        const texts = await Promise.all(SIEGS_FILES.map((file) => (from ? fs.promises.readFile(path.join(from, file)) : download(get, SIEGS + file))));
        return new Map(texts.flatMap((t) => parseTsv(t.toString('utf8')).entries).filter((e) => e.name).map((e) => [e.id, e.name]));
    } catch (e) {
        console.log(`theSiegs' names not read (${e.message})`);
        return null;
    }
}

function args(argv) {
    const o = { minBlock: 10000, budget: 3000 };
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

/** deps (tests): get in fetch's place */
export async function main(argv, deps = {}) {
    const o = args(argv);
    const get = deps.get || fetch;
    const t0 = Date.now();
    const prevText = readIfThere(o.previous);
    const prev = prevText ? JSON.parse(prevText) : null;
    const read = o.from ? (name) => fs.promises.readFile(path.join(o.from, name)) : (name) => download(get, AISLIST + name);
    const [blockBytes, warnBytes] = await Promise.all([read(FILES.block), read(FILES.warn)]);
    const source = sourceOf(blockBytes, warnBytes);
    if (prev && prev.format === FORMAT && prev.source === source) {
        console.log('unchanged');
        return 0;
    }
    const [block, warn] = [[FILES.block, blockBytes], [FILES.warn, warnBytes]].map(([file, bytes]) => {
        // (a download cut short ends inside a line)
        if (bytes[bytes.length - 1] !== 0x0a) {
            throw new Error(`${file} cut short: it does not end with a line's end`);
        }
        return parseIds(bytes.toString('utf8'));
    });
    const before = (prev && prev.block) || 0;
    const least = Math.max(o.minBlock, Math.ceil(before / 2));
    if (block.ids.length < least) {
        throw new Error(`only ${block.ids.length} blocklist channels (at least ${o.minBlock} wanted, and half of the ${before} `
            + 'published before)');
    }
    const all = [...new Set([...block.ids, ...warn.ids])];
    const built = o.built ?? Math.floor(Date.now() / 1000);

    // The names: those kept (every channel ever named); theSiegs' for the first build, nothing kept (up to
    // SIEGS_UNTIL); YouTube's for those still without one and for the day's sixtieth
    const keptText = readIfThere(o.names);
    const kept = new Map(keptText ? parseTsv(keptText).entries.map((e) => [e.id, e.name]) : []);
    // (names.tsv never shrinks: one holding fewer names than the list before said is lost or broken)
    if (prev && prev.names > kept.size) {
        throw new Error(`names.tsv holds ${kept.size} names where the list published before had ${prev.names}: not built`);
    }
    const names = new Map(kept);
    const unnamed = all.filter((id) => !names.has(id));
    const siegs = unnamed.length && !kept.size && built < SIEGS_UNTIL ? await siegsNames(o.from, get) : null;
    if (siegs) {
        for (const id of unnamed) {
            if (siegs.has(id)) {
                names.set(id, siegs.get(id));
            }
        }
    }
    const today = Math.floor(built / 86400);
    // (the last day whose sixtieth was asked, every day's before it too. None yet, or one past today, which is not to
    // be trusted: yesterday, the names being fresh (theSiegs' or kept), today's sixtieth asked and the round begun.
    // One further back than RECHECK days: RECHECK days back, the sixtieths being all due either way, so a long gap is
    // caught up within the budget, and not one old day at a time)
    const was = prev?.checked;
    let checked = Number.isInteger(was) && was > 0 && was <= today ? Math.max(was, today - RECHECK) : today - 1;
    const from = checked;
    // The channels without a name first, then the sixtieths of the days since checked, the oldest first: where the
    // budget or YouTube stops a build, checked moves on by the days whose sixtieth was all answered, and the next one
    // goes on from there
    const sixtieths = Array.from({ length: RECHECK }, () => []);
    for (const id of all) {
        if (names.has(id)) {
            sixtieths[hash(id) % RECHECK].push(id);
        }
    }
    const days = [];
    for (let day = checked + 1; day <= today; day++) {
        days.push(day);
    }
    const parts = days.map((day) => sixtieths[day % RECHECK]);
    // (the channels YouTube said it has not: also today's seventh of them, by the day's first build, as its sixtieth;
    // each channel asked once)
    const gone = from < today ? all.filter((id) => names.get(id) === '' && hash(id) % GONE_RECHECK === today % GONE_RECHECK) : [];
    const ask = [...new Set(all.filter((id) => !names.has(id)).concat(gone, ...parts))];
    const yt = await askNames(ask, get, o.budget);
    // (YouTube saying most channels it had named are not there is YouTube's trouble: none of its "not there" taken this
    // build, the channels asked again by the next)
    const known = parts.flat().filter((id) => names.get(id) && yt.found.has(id));
    const lost = known.filter((id) => !yt.found.get(id)).length;
    const doubt = known.length >= LOST_SURE && lost * 2 > known.length;
    if (doubt) {
        for (const [id, name] of yt.found) {
            if (!name) {
                yt.found.delete(id);
            }
        }
    }
    // (a channel YouTube no longer has keeps the name it had)
    for (const [id, name] of yt.found) {
        if (name || !names.has(id)) {
            names.set(id, name);
        }
    }
    let i = 0;
    while (i < days.length && parts[i].every((id) => yt.found.has(id))) {
        checked = days[i++];
    }
    const named = all.filter((id) => names.get(id)).length;
    if (!named) {
        throw new Error(`none of the ${all.length} channels has a name: not built`);
    }

    const entry = (id) => ({ id, name: names.get(id) || '' });
    const blockEntries = block.ids.map(entry);
    const a = arrays(blockEntries, warn.ids.map(entry));
    const bin = pack({ ...a, built });
    const json = {
        format: FORMAT, built, source, block: a.blockIds.length, warn: a.warnIds.length, named, names: names.size, checked,
        bytes: bin.length, credit: CREDIT
    };
    const license = `# Data licence\n\n${CREDIT}.\n\nLicence: CC BY-NC 4.0, ${LICENSE_URL}\n\n`
        + 'Changes made: names and ids hashed (FNV-1a, 32 bits); a channel on both lists is kept on the blocklist only. '
        + 'names.tsv: every channel the lists have had, by id, each with its name on YouTube.\n';
    const namesText = '! The channels AiSList\'s lists (https://github.com/Override92/AiSList, CC BY-NC 4.0) have had, by id, '
        + 'each with its name on YouTube as last asked\n! (a line without a name: YouTube has no such channel). Kept from one '
        + 'build to the next: build.mjs\n'
        + [...names.keys()].sort().map((id) => `${id}\t${names.get(id)}\n`).join('');
    fs.mkdirSync(o.out, { recursive: true });
    fs.writeFileSync(path.join(o.out, 'aislist.bin'), bin);
    fs.writeFileSync(path.join(o.out, 'aislist.json'), JSON.stringify(json) + '\n');
    fs.writeFileSync(path.join(o.out, 'LICENSE-DATA.md'), license);
    fs.writeFileSync(path.join(o.out, 'names.tsv'), namesText);
    const odd = oddities(blockEntries);
    const answers = [...yt.found.values()];
    console.log(`source ${source}`);
    console.log(`block: ${a.blockIds.length} ids, ${a.blockNames.length} names, ${block.bad} bad lines skipped`);
    console.log(`warn: ${a.warnIds.length} ids, ${a.warnNames.length} names, ${warn.bad} bad lines skipped, `
        + `${a.both} on the blocklist too`);
    console.log(`names: ${named} of ${all.length} channels; ${kept.size} kept before, ${names.size} kept now`
        + (siegs ? `; theSiegs' read (${unnamed.filter((id) => siegs.has(id)).length} taken)` : '')
        + `; YouTube asked: ${answers.filter(Boolean).length} named, ${answers.filter((n) => !n).length} not there, `
        + `${ask.length - yt.found.size} not asked or failed${yt.stopped ? ` (${yt.stopped})` : ''}`
        + (doubt ? `; "not there" for ${lost} of ${known.length} named channels: none taken` : ''));
    console.log(`blocklist names: ${odd.names} distinct, ${odd.shared} shared by several channels (${odd.channels} `
        + `channels), ${odd.clashes} hash clashes`);
    console.log(`aislist.bin ${bin.length} bytes (gzip ${zlib.gzipSync(bin, { level: 9 }).length}), aislist.json `
        + `${JSON.stringify(json).length + 1} bytes, names.tsv ${Buffer.byteLength(namesText)} bytes, ${Date.now() - t0} ms`);
    if (/^(refused|changed)/.test(yt.stopped)) {
        console.error(`aislist: YouTube's feeds ${yt.stopped}, ${FAILS_MOST} channels in a row: the list is written with `
            + 'the names it had');
        return 3;
    }
    const behind = all.filter((id) => !names.has(id)).length;
    if (behind > BEHIND_MOST) {
        console.error(`aislist: ${behind} channels never asked of YouTube${yt.stopped ? ` (${yt.stopped})` : ''}: the list is `
            + 'written with the names it had');
        return 3;
    }
    if (today - checked > LAG_MOST && checked === from) {
        console.error(`aislist: the recheck ${today - checked} days behind and not moved on${yt.stopped ? ` (${yt.stopped})` : ''}: `
            + 'the list is written with the names it had');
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
