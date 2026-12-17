# bolli-aislist

Bolli YouTube hides or marks videos of channels on [AiSList](https://github.com/Override92/AiSList), a community list
of channels that publish AI-made content. AiSList publishes its blocklist and its warnlist by channel id (about three
times a day). A tile on the TV knows its channel's name and not its id, so this job keeps each listed channel's name
beside its id (`names.tsv`), and packs both lists into one small binary file (~0.7 MB) that the TV downloads and
searches in place (binary search over sorted 32-bit hashes): an old TV should not parse megabytes of text. A new one is
published within an hour of each change.

Bolli YouTube (Settings › Add-ons › AiSList) asks for the small `aislist.json` at most once an hour while one of its
list settings is on, and downloads `aislist.bin` only when that names a newer list:

```
https://raw.githubusercontent.com/aktiwers/bolli-aislist/list/aislist.json
https://raw.githubusercontent.com/aktiwers/bolli-aislist/list/aislist.bin
```

## Credit and licences

The lists are AiSList's, by the AiSList contributors, under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)
(no commercial use). The channels' names are YouTube's; until December 2026 they came from
[theSiegs/aislist-channel-ids](https://github.com/theSiegs/aislist-channel-ids), which ends on 2027-01-17. The `list`
branch carries the credit in `aislist.json` and `LICENSE-DATA.md`. The code here is GPL-3.0, as Bolli YouTube's.

```
node build.mjs --out <dir> [--previous <url of the published aislist.json>] [--names <url or path of names.tsv>]
  [--from <dir>] [--min-block <n>] [--built <unix seconds>] [--budget <requests>]
```

| Option | |
| --- | --- |
| `--out` | the folder that gets `aislist.bin`, `aislist.json`, `LICENSE-DATA.md` and `names.tsv` |
| `--previous` | the published `aislist.json`: when its `source` is the two lists' version, prints `unchanged` and writes nothing. When it cannot be read (the first run), builds |
| `--names` | the `names.tsv` the build before published: its names are kept. None there (404, no such file): the first build |
| `--from` | reads `aislist_blocklist_channelids.txt` and `aislist_warnlist_channelids.txt` (and theSiegs' `aislist_blocklist_channels.tsv` and `aislist_warnlist_channels.tsv` where they are there) from a folder instead of downloading them (tests, offline runs) |
| `--min-block` | the fewest blocklist channels accepted, 10,000 by default (the tests set 1) |
| `--built` | the build time to write, unix seconds (now by default) |
| `--budget` | the most requests to YouTube's Data API in a run, 2,000 by default (100,000 channels) |

A run asks raw.githubusercontent.com for AiSList's two lists (about 2 MB, gzipped on the way) and, with `--previous`,
the published `aislist.json`; only when the lists changed, `names.tsv`, theSiegs' names where needed, and YouTube. It
aborts with exit 1, writing nothing, when a download fails, a list does not look like channel ids (no id, or more than
1% of lines without a valid one), the blocklist has fewer than `--min-block` channels, a `names.tsv` that is there
cannot be read, or fewer channels have a name than half of those in the list published before (half of all where it
does not say): a list that lost its names would no longer mark a tile, so TVs keep the last one. (Should AiSList ever
drop more than half its channels at once, each version is refused three times, mailed, until the check is eased by
hand.) A build takes about
half a second, and a few seconds more where YouTube is asked.

## The names

Each listed channel's name, from three places in this order:

1. `names.tsv` as the build before published it (the channels still listed).
2. theSiegs' lists (`id<TAB>name`), only where `YT_API_KEY` is not set or nothing was kept: the first `names.tsv`, and
   the names while theSiegs still publish (to 2027-01-17).
3. YouTube's Data API (`channels.list`, `part=snippet`, 50 channels a request, one unit each of the 10,000 a day a key
   has), where `YT_API_KEY` is set: for the channels without a name, and once a day for a seventh of all
   (`hash(id) % 7`, so a channel renamed is found within a week; about 260 units a day). The key goes in a header,
   never in an address. A channel YouTube no longer has keeps the name it had; one it never had keeps none (asked
   again in its seventh). The day's quota spent: the rest waits for the next build. The key refused: the list is
   written with the names it had and the run exits 3 (published, then failed: GitHub mails it).

A name is cleaned as theSiegs' were (runs of whitespace one space, none at its ends: Python's `str.split()`), so a name
asked here hashes as the one it replaces. `names.tsv` is UTF-8, `! ` comment lines, then `UC…<TAB>name` sorted by id;
an empty name: YouTube has no such channel. Without a key, channels AiSList adds after theSiegs stop have no name:
their Shorts are still found by id, their tiles are not.

The key: a Google Cloud project with the YouTube Data API v3 enabled, an API key restricted to that API (Credentials →
Create credentials → API key), set as this repository's secret `YT_API_KEY` (Settings → Secrets and variables →
Actions). No billing account is needed.

## The source

AiSList's `AiSList/aislist_blocklist_channelids.txt` and `AiSList/aislist_warnlist_channelids.txt`: UTF-8 text, LF
lines, a header of comment lines starting with `!` (title, licence, the day it was changed), then one channel id a
line, sorted. Lines starting with `!` or `#` and empty lines are skipped, CRLF and a BOM are taken too; an id must
match `^UC[\w-]{22}$`, other lines are skipped and counted, a duplicate counts once. The lists' version is each file's
hash as git names it (a blob's SHA-1, as GitHub's listing of the folder gives it), its first 12 characters, the two
joined by a dot. A name (from `names.tsv`, theSiegs' or YouTube) is trimmed of surrounding whitespace and otherwise
kept as given (case, Unicode); one from YouTube has its runs of whitespace made one space first (The names); an
empty name gives no name hash.

## aislist.bin (format 1, little-endian)

| Offset | |
| --- | --- |
| 0 | ASCII `AISL` |
| 4 | u32 format, `1` |
| 8 | u32 built, unix seconds |
| 12, 16, 20, 24 | u32 counts: nBlockNames, nBlockIds, nWarnNames, nWarnIds |
| 28 | u32 `0`, reserved |
| 32 | four arrays of u32, in that order, each sorted ascending without duplicates |

Size = 32 + 4 × (sum of the counts). A u32 is FNV-1a over the string's UTF-16 code units (`hash()` in build.mjs,
`String.charCodeAt`, so the TV computes the same in Chrome 38):

```js
let h = 0x811c9dc5;
for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
```

A channel on both lists is the blocklist's only: its id (and its name on the warnlist) is not in the warn arrays,
nor is any warn hash that is a block hash too.

Names are not unique: on 2026-12-17 1,709 of the blocklist's 84,044 distinct names belonged to more than one channel
(4,525 channels in all), so a name's match is weaker than an id's. Two distinct names had the same hash: none.

`aislist.json` beside it: `{ format, built, source, block, warn, named, checked, bytes, credit }` (`source` is the
lists' version; `block` and `warn` count channels, by id; `named` the channels with a name; `checked` the day, in days
since 1970, of the last build whose seventh was all asked; `bytes` the bin's size). `LICENSE-DATA.md` carries the
credit and the licence. Bolli YouTube reads `format`, `built`, `block` and `warn`.

## How it is published

A Cloudflare Worker, `trigger/` (`bolli-aislist-trigger`, deployed with `npx wrangler deploy` in that folder), runs
every hour at minute 41. It asks GitHub for the listing of AiSList's folder (the files' hashes) and for the published
`aislist.json` and, only where the lists' version differs, starts `.github/workflows/aislist.yml`
(`workflow_dispatch`, the run named `aislist <version>`). The workflow runs the build against the published
`aislist.json` and `names.tsv` and, when something was written, pushes the four files as the single commit of an
orphan branch `list`, force-pushed, so the repository's history does not grow by 4 MB a run. It can also be started
by hand (Actions → aislist → Run workflow).

- The Worker does not start a run while one for the same version is under way, nor after 3 runs for it failed: the
  job is then left alone (no failure mailed every hour) until AiSList publishes another version. TVs keep their last
  list.
- Its secret `GITHUB_TOKEN` is a fine-grained token for this repository alone with the permission Actions: Read and
  write, and no expiry date (GitHub deletes a token unused for a year; this one is used every hour). It reads public
  repositories too, so it also asks for AiSList's listing (without it, GitHub's limit for an address is shared by every
  Worker on Cloudflare's). If it is ever deleted, the job is no longer started and TVs keep the last list: make a new
  one and set it again, type Secret. `wrangler deploy` keeps it; never put it in `wrangler.toml`.
- The workflow has no schedule: GitHub's never started it (2026-12-09: not once in seven hours), and in a public
  repository GitHub switches a workflow with a schedule off after 60 days without activity, which would stop the
  Worker's starts too.
- raw.githubusercontent.com caches a file for about 5 minutes: a new list reaches the TVs up to 5 minutes after the
  push.

## Test

`node --test` runs `tests/build.test.mjs` with the small lists in `tests/fixtures/` (YouTube's API faked) and
`tests/trigger.test.mjs`. No request leaves the machine.

## Changing the format

Bolli YouTube reads the file in `src/youtube/api/aislist.ts` and refuses a format it does not know. Its tests keep a
file this job wrote from `tests/fixtures/` (`node build.mjs --from tests/fixtures --out <dir> --min-block 1 --built
1796700000`: format 1, 92 bytes from the fixtures of 2026-12-09, 96 from today's) and check it reads it. A change to the file's layout needs a new format number, and TVs keep
their last list until an app that reads the new format is out.
