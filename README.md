# bolli-aislist

Bolli YouTube hides or marks videos of channels on [AiSList](https://github.com/Override92/AiSList), a community list
of channels that publish AI-made content. [theSiegs/aislist-channel-ids](https://github.com/theSiegs/aislist-channel-ids)
turns AiSList's handles into channel ids and names every 6 hours (a new list about twice a day). An old TV should not
parse its 3 MB of text, so this job packs both lists into one small binary file (~0.6 MB) that the TV downloads and
searches in place (binary search over sorted 32-bit hashes). A new one is published within an hour of each change.

Bolli YouTube (Settings › Add-ons › AiSList) asks for the small `aislist.json` at most once an hour while one of its
list settings is on, and downloads `aislist.bin` only when that names a newer list:

```
https://raw.githubusercontent.com/aktiwers/bolli-aislist/list/aislist.json
https://raw.githubusercontent.com/aktiwers/bolli-aislist/list/aislist.bin
```

## Credit and licences

The lists are AiSList's, by the AiSList contributors, under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)
(no commercial use), via theSiegs/aislist-channel-ids. The `list` branch carries that credit in `aislist.json` and
`LICENSE-DATA.md`. The code here is GPL-3.0, as Bolli YouTube's.

```
node build.mjs --out <dir> [--previous <url of the published aislist.json>] [--from <dir>]
```

| Option | |
| --- | --- |
| `--out` | the folder that gets `aislist.bin`, `aislist.json` and `LICENSE-DATA.md` |
| `--previous` | the published `aislist.json`: when its `source` is `stats.json`'s `source_commit`, prints `unchanged` and writes nothing. When it cannot be read (the first run), builds |
| `--from` | reads `stats.json`, `aislist_blocklist_channels.tsv` and `aislist_warnlist_channels.tsv` from a folder instead of downloading them (tests, offline runs) |
| `--min-block` | the fewest blocklist channels accepted, 10,000 by default (the tests set 1) |
| `--built` | the build time to write, unix seconds (now by default) |

A run asks raw.githubusercontent.com for `stats.json` (and, with `--previous`, the published `aislist.json`); only
when the source changed, the two lists (about 3 MB, gzipped on the way). It aborts with exit 1, writing nothing, when
a download fails, a list does not look like `id<TAB>name` (no entry, or more than 1% of lines without a valid id), or
the blocklist has fewer than `--min-block` channels. A full build takes about half a second.

## The source

Each list is UTF-8 text, LF lines: a header of comment lines starting with `!` (title, source commit, licence,
format, a count of names), then `UC…<TAB>name`, one channel a line, sorted by id. Lines starting with `!` or `#` and
empty lines are skipped, CRLF and a BOM are taken too. A name is trimmed of surrounding whitespace and otherwise kept
as given (case, Unicode); an empty name gives no name hash. An id must match `^UC[\w-]{22}$`; other lines are
skipped and counted.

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

Names are not unique: in December 2026 1,268 of the blocklist's 69,244 distinct names belonged to more than one
channel (3,422 channels in all), so a name's match is weaker than an id's. Two distinct names had the same hash: none.

`aislist.json` beside it: `{ format, built, source, block, warn, bytes, credit }` (`source` is the AiSList commit the
lists were made from; `block` and `warn` count channels, by id; `bytes` the bin's size). `LICENSE-DATA.md` carries
the credit and the licence.

## How it is published

A Cloudflare Worker, `trigger/` (`bolli-aislist-trigger`, deployed with `npx wrangler deploy` in that folder), runs
every hour at minute 41. It asks for theSiegs' `stats.json` and the published `aislist.json` and, only where the
source commit differs, starts `.github/workflows/aislist.yml` (`workflow_dispatch`, the run named `aislist <commit>`).
The workflow runs the build against the published `aislist.json` and, when something was written, pushes the three
files as the single commit of an orphan branch `list`, force-pushed, so the repository's history does not grow by
0.6 MB a run. It can also be started by hand (Actions → aislist → Run workflow).

- The Worker does not start a run while one for the same commit is under way, nor after 3 runs for it failed: the job
  is then left alone (no failure mailed every hour) until theSiegs publish another commit. TVs keep their last list.
- Its secret `GITHUB_TOKEN` is a fine-grained token for this repository alone with the permission Actions: Read and
  write, and no expiry date (GitHub deletes a token unused for a year; this one is used about twice a day). If it is
  ever deleted, the job is no longer started and TVs keep the last list: make a new one and set it again, type Secret.
  `wrangler deploy` keeps it; never put it in `wrangler.toml`.
- The workflow has no schedule: GitHub's never started it (2026-12-09: not once in seven hours), and in a public
  repository GitHub switches a workflow with a schedule off after 60 days without activity, which would stop the
  Worker's starts too.
- raw.githubusercontent.com caches a file for about 5 minutes: a new list reaches the TVs up to 5 minutes after the
  push.

## Test

`node --test` runs `tests/build.test.mjs` with the small lists in `tests/fixtures/`. No request leaves the machine.

## Changing the format

Bolli YouTube reads the file in `src/youtube/api/aislist.ts` and refuses a format it does not know. Its tests keep a
file this job wrote from `tests/fixtures/` (`node build.mjs --from tests/fixtures --out <dir> --min-block 1 --built
1796700000`, 92 bytes) and check it reads it. A change to the file's layout needs a new format number, and TVs keep
their last list until an app that reads the new format is out.
