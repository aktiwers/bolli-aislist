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
node build.mjs --out <dir> [--previous <the published aislist.json>] [--names <the published names.tsv>]
  [--from <dir>] [--min-block <n>] [--built <unix seconds>] [--budget <requests>]
```

| Option | |
| --- | --- |
| `--out` | the folder that gets `aislist.bin`, `aislist.json`, `LICENSE-DATA.md` and `names.tsv` |
| `--previous` | the published `aislist.json`, a file: when its `source` is the two lists' version, prints `unchanged` and writes nothing. None there: the first build |
| `--names` | the published `names.tsv`, a file: its names are kept. None there: the first build |
| `--from` | reads `aislist_blocklist_channelids.txt` and `aislist_warnlist_channelids.txt` (and theSiegs' `aislist_blocklist_channels.tsv` and `aislist_warnlist_channels.tsv` where they are there) from a folder instead of downloading them (tests, offline runs) |
| `--min-block` | the fewest blocklist channels accepted, 10,000 by default (the tests set 1) |
| `--built` | the build time to write, unix seconds (now by default) |
| `--budget` | the most channels asked of YouTube in a run (one request each, a failed one asked once more), 3,000 by default |

The workflow hands over the published `aislist.json` and `names.tsv` from a checkout of the `list` branch (in a
fresh copy of this repository, without that branch, the checkout fails: make the first list by hand and push it there
as the publish step does). A run asks
raw.githubusercontent.com for AiSList's two lists (about 2 MB, gzipped on the way); only when they changed, theSiegs'
names where needed, and YouTube. It aborts with exit 1, writing nothing, when:

- a download fails, a list does not look like channel ids (no id, or more than 1% of lines without a valid one), or a
  list does not end with a line's end (cut short on its way);
- the blocklist has fewer channels than `--min-block` or than half of the list published before (one update changes a
  few thousand at most). Should AiSList ever drop more than half at once, each version is refused three times, mailed,
  until the check is eased by hand;
- `names.tsv` holds fewer names than the list published before said it had (`names`): it never shrinks, so a shorter
  one is lost or broken, and a list built from it would no longer mark those channels' tiles;
- no channel has a name.

TVs then keep the last list. A build takes about half a second, and about a minute more where YouTube is asked for
the day's channels (~1,500 feeds, four at a time).

## The names

Each listed channel's name, from three places in this order:

1. `names.tsv` as the build before published it: every channel the lists have had, also one they no longer have
   (AiSList takes some off and puts them back), so a name once kept changes only by YouTube's answer.
2. theSiegs' lists (`id<TAB>name`), for the first build (nothing kept), until 2027-01-17 (theSiegs' end: never
   asked after).
3. YouTube, by each channel's public feed (`https://www.youtube.com/feeds/videos.xml?channel_id=UC…`: no key, no
   account; the name is the feed's `<author><name>`, read whole, 19–33 KB; HTTP 404: no such channel), one request a
   channel, four at a time: for the channels still without one, then for a
   sixtieth of all each day (`hash(id) % 60`, the days without a build caught up at the next ones, the oldest first,
   from 60 days back at most; the first build asks the day's own: a channel renamed is found within about two months;
   about 1,500 requests a day). Where
   `--budget` or YouTube stops a build, the days whose sixtieth was all answered count as asked and the next build
   goes on from there. A channel YouTube no longer has keeps the name it had; one it never had keeps none (asked again
   in its sixtieth). HTTP 429 (too many): the rest waits for the next build. A channel whose feed fails (no answer or
   a server's error, each asked once more; refused, 403 and the like; an answer that is not a feed) is skipped and
   asked again by the next build; 8 channels in a row are YouTube's trouble and stop the build's asking. Refused or
   not a feed 8 times in a row: the list is written with the names it had and the run exits 3 (published, then
   failed: GitHub mails it). "Not there" for most of the named channels a build asks (20 at least) is YouTube's
   trouble too: none of that build's "not there" is taken.
   (No API key: the feeds give the name alone, which is all that is needed. YouTube's Data API would answer 50
   channels a request, but needs a key in this repository's secrets.)

A name is cleaned as theSiegs' were (runs of whitespace one space, none at its ends: Python's `str.split()`), so a name
asked here hashes as the one it replaces. `names.tsv` is UTF-8, `! ` comment lines, then `UC…<TAB>name` sorted by id;
an empty name: YouTube has no such channel. On the TV, Home's tiles carry no channel id (the other screens' mostly
do), so a channel is found there by its name alone.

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

`aislist.json` beside it: `{ format, built, source, block, warn, named, names, checked, bytes, credit }` (`source` is
the lists' version; `block` and `warn` count channels, by id; `named` the listed channels with a name; `names` the
channels in `names.tsv`; `checked` the last day, in days since 1970, whose sixtieth was all asked, every day's before
it too; `bytes` the bin's size). `LICENSE-DATA.md` carries the credit and the licence. Bolli YouTube reads `format`,
`built`, `block` and `warn`.

## How it is published

A Cloudflare Worker, `trigger/` (`bolli-aislist-trigger`, deployed with `npx wrangler deploy` in that folder), runs
every hour at minute 41. It asks GitHub for the listing of AiSList's folder (the files' hashes) and for the published
`aislist.json` and, only where the lists' version differs, starts `.github/workflows/aislist.yml`
(`workflow_dispatch`, the run named `aislist <version>`). The workflow runs the build against the published
`aislist.json` and `names.tsv` (from a checkout of `list`) and, when something was written, pushes the four files as
the single commit of an orphan branch `list`, force-pushed from that checkout, so the repository's history does not
grow by 4 MB a run and a file that has not changed is not sent again. It can also be started
by hand (Actions → aislist → Run workflow).

- The Worker does not start a run while one for the same version is under way, nor after 3 runs for it failed: the
  job is then left alone (no failure mailed every hour) until AiSList publishes another version. TVs keep their last
  list. Where GitHub's listing lacks AiSList's folder or one of its two files, the version is `missing`: the job is
  started for it three times, whatever comes of them (it fails on its download and is mailed, or finds the files there
  after all), then left alone until the listing has them again. The runs are found among the last 20 (about a week):
  a second such spell within one is not started.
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
