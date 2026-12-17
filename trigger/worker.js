// The hourly start of bolli-aislist's job, from a Cloudflare timer: GitHub's own schedule did not run it (2026-12-09:
// not once in its first seven hours). Each hour it asks GitHub for the listing of AiSList's folder (its files' hashes)
// and for the published aislist.json (two small answers) and starts the job (workflow_dispatch) only where the two
// lists' version (each file's hash, its first 12 characters: build.mjs sourceOf) differs from the published one's:
// about three times a day. Not where a run for that version is under way, nor after MAX_FAILED runs for it failed (the
// job is then left alone until AiSList publishes another: no start every hour without end, each failure mailed).
// GITHUB_TOKEN is a fine-grained token for this repository alone, its permission Actions: read and write, no expiry
// date (a secret of this Worker, never in the code); it also reads public repositories, AiSList's listing among them
// (asked without it, GitHub's limit is shared by every Worker on Cloudflare's address). No web address: nothing starts
// it from outside.
const LISTING = 'https://api.github.com/repos/Override92/AiSList/contents/AiSList?ref=main';
const FILES = ['aislist_blocklist_channelids.txt', 'aislist_warnlist_channelids.txt'];
const PUBLISHED = 'https://raw.githubusercontent.com/aktiwers/bolli-aislist/list/aislist.json';
const WORKFLOW = 'https://api.github.com/repos/aktiwers/bolli-aislist/actions/workflows/aislist.yml';
const DISPATCH = WORKFLOW + '/dispatches';
const RUNS = WORKFLOW + '/runs?event=workflow_dispatch&per_page=20';
const MAX_FAILED = 3;

async function json(get, url) {
    const res = await get(url);
    if (!res.ok) {
        throw new Error(url + ': HTTP ' + res.status);
    }
    return res.json();
}

function github(env, init = {}) {
    return {
        ...init,
        headers: {
            Authorization: 'Bearer ' + env.GITHUB_TOKEN,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'bolli-aislist-trigger'
        }
    };
}

/** One look: 'unchanged'; 'under way' or 'given up' (a run for that version running, or MAX_FAILED failed); or
 * 'started' with the job started for it. Throws where a request failed (the next hour looks again). get is fetch
 * (tests give their own) */
export async function look(env, get = fetch) {
    const [listing, published] = await Promise.all([
        json((url) => get(url, github(env)), LISTING),
        // (none yet, or not readable: the job is started, as its first run was)
        json(get, PUBLISHED).catch(() => null)
    ]);
    const commit = FILES.map((name) => {
        const file = Array.isArray(listing) && listing.find((f) => f.name === name);
        if (!file || !/^[0-9a-f]{40}$/.test(file.sha)) {
            throw new Error('AiSList\'s listing without ' + name);
        }
        return file.sha.slice(0, 12);
    }).join('.');
    // (FORCE, a var set only to try the token: the job started even so)
    if (published && published.source === commit && !env.FORCE) {
        return 'unchanged';
    }
    // (the job's runs are named by the commit they were started for: the workflow's run-name)
    const runs = (await json((url) => get(url, github(env)), RUNS)).workflow_runs
        .filter((run) => run.display_title === 'aislist ' + commit);
    if (runs.some((run) => run.status !== 'completed')) {
        return 'under way';
    }
    if (runs.filter((run) => run.conclusion === 'failure').length >= MAX_FAILED) {
        return 'given up';
    }
    const res = await get(DISPATCH, github(env, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { source: commit } }) }));
    if (res.status !== 204) {
        throw new Error('starting the job: HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200));
    }
    return 'started';
}

export default {
    // (a look that failed fails the run: Cloudflare counts it among the Worker's errors, its log says why)
    async scheduled(event, env, ctx) {
        console.log(await look(env));
    }
};
