// The hourly start of bolli-aislist's job, from a Cloudflare timer: GitHub's own schedule did not run it (2026-12-09:
// not once in its first seven hours; theSiegs' job, on the same scheduler, came hours late or not at all). Each hour it
// asks for theSiegs' stats.json and the published aislist.json (two small files) and starts the job (workflow_dispatch)
// only where the source commit differs: about twice a day. GITHUB_TOKEN is a fine-grained token for this repository
// alone, its permission Actions: read and write (a secret of this Worker, never in the code). No web address: nothing
// starts it from outside.
const SOURCE = 'https://raw.githubusercontent.com/theSiegs/aislist-channel-ids/main/lists/stats.json';
const PUBLISHED = 'https://raw.githubusercontent.com/aktiwers/bolli-aislist/list/aislist.json';
const DISPATCH = 'https://api.github.com/repos/aktiwers/bolli-aislist/actions/workflows/aislist.yml/dispatches';

async function json(get, url) {
    const res = await get(url);
    if (!res.ok) {
        throw new Error(url + ': HTTP ' + res.status);
    }
    return res.json();
}

/** One look: 'unchanged', or 'started' with the job started; throws where a request failed (the next hour looks
 * again). get is fetch (tests give their own) */
export async function look(env, get = fetch) {
    const [source, published] = await Promise.all([
        json(get, SOURCE),
        // (none yet, or not readable: the job is started, as its first run was)
        json(get, PUBLISHED).catch(() => null)
    ]);
    if (!source.source_commit) {
        throw new Error('stats.json without source_commit');
    }
    // (FORCE, a var set only to try the token: the job started even so)
    if (published && published.source === source.source_commit && !env.FORCE) {
        return 'unchanged';
    }
    const res = await get(DISPATCH, {
        method: 'POST',
        headers: {
            Authorization: 'Bearer ' + env.GITHUB_TOKEN,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'bolli-aislist-trigger'
        },
        body: JSON.stringify({ ref: 'main' })
    });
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
