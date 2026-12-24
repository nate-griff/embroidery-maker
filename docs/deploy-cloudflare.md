# Deploying to Cloudflare Workers

The app can be hosted on Cloudflare Workers as static assets instead of GitHub Pages. Workers serves it at the root of its hostname, so the repo can stay private. Nothing here runs by itself: you decide when the app goes live.

What the repo already has:

- `wrangler.jsonc` (repo root): a Worker named `embroidery-maker` with no script, serving `apps/web/dist` as static assets. A link to an unknown path (say `/some/page`) opens the app instead of a 404.
- `apps/web/public/_headers`: the hashed files in `/assets/` are cached for a year; `sw.js` is never cached past a check; everything else (the page, the manifest, the fonts) gets Cloudflare's default, which rechecks on every visit, so a new build is found at once and the update prompt shows.
- `.github/workflows/deploy-workers.yml`, "Deploy to Cloudflare Workers": runs only when you start it, from `main`. It runs the tests, builds at the root path, and runs `wrangler deploy`.
- CI's `workers` job checks the config and the Workers file limits on every push without an account (`wrangler deploy --dry-run`), and runs the app on Workers' asset handling locally (`wrangler dev`) in Chromium and WebKit: root path, headers, deep links, and offline after one visit.

The GitHub Pages workflow is unchanged and still works if you ever want it.

## Steps (GitHub Actions)

1. **Create an API token.** Cloudflare dashboard > My Profile > API Tokens > Create Token > Create Custom Token.
   - Permissions: **Account / Workers Scripts / Edit**. That is all a static-assets Worker needs.
   - Account Resources: Include, your account.
   - If the first deploy fails with an authentication or permission error, make a new token from the **Edit Cloudflare Workers** template instead (it grants more, but is Cloudflare's tested set).
2. **Find your account ID.** Dashboard > Workers & Pages: the Account ID is in the right-hand column (or in the URL after `dash.cloudflare.com/`).
3. **Add two repo secrets.** GitHub > the repo > Settings > Secrets and variables > Actions > New repository secret:
   - `CLOUDFLARE_API_TOKEN`: the token from step 1.
   - `CLOUDFLARE_ACCOUNT_ID`: the ID from step 2.
4. **Deploy.** GitHub > Actions > "Deploy to Cloudflare Workers" > Run workflow, on `main`. When it finishes, the log shows the URL, `https://embroidery-maker.<your-subdomain>.workers.dev`. If your account has never used Workers, open Workers & Pages in the dashboard once first so it sets up your `workers.dev` subdomain.
5. **Check it.** Open the URL on your iPhone, add it to the Home Screen, open it once, then turn on Airplane Mode and open it again.

Run the workflow again whenever you want the live app updated. Open copies show "a new version is ready" and update on a tap. Every deploy counts as a new version, even one whose only changes are docs, because each build is marked with its commit, so open copies show the prompt then too (#40).

## Or: Workers Builds instead of the workflow

Instead of steps 1 to 4 you can let Cloudflare build from the repo: Workers & Pages > Create > Import a repository, pick `nate-griff/embroidery-maker` (it asks to install the Cloudflare GitHub app on the repo), then:

- Root directory: `/` (the default).
- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Leave `BASE_PATH` unset.

Workers Builds deploys on every push to `main` by default. Since you push to `main` often during the rebuild, turn off automatic production deploys in the Worker's Settings > Build if you want to keep deciding when it goes live, and use the deploy workflow or a manual build instead. Use one route or the other, not both.

## Pull request previews

With Workers Builds connected and **Enable Preview Builds** on (Worker > Settings > Build > Branch control), every push to a branch that isn't `main` runs the build command and then the Preview command, `npx wrangler preview`. That creates or updates a Preview named after the branch, under the same `embroidery-maker` Worker, without touching production. The `"previews": {}` block in `wrangler.jsonc` is what `wrangler preview` needs; it is empty because a Preview serves the same static assets with no settings of its own.

Where a Preview is served comes from the hosts enabled for Preview traffic, which are set in the dashboard (Worker > Domains), not in `wrangler.jsonc`:

- A custom domain enabled for Preview only, such as `dev.embroidery-maker.app`: a branch's Preview is at `https://<preview-name>.dev.embroidery-maker.app`. Cloudflare creates the wildcard DNS record and certificate; the certificate can take a little while after the first Preview.
- `workers.dev` Preview URLs, when on: `https://<preview-name>-embroidery-maker.<your-subdomain>.workers.dev`.

The Cloudflare bot's comment on the pull request, and the "Workers Builds" check, link the Preview once the build finishes. Each Preview is its own origin, so its saved design and installed copy are separate from the live app's. Delete an old one with `npx wrangler preview delete --name <preview-name>`.

## Custom domain (optional)

Worker > Settings > Domains & Routes > Add > Custom domain, and enter a hostname in a zone on your account (for example `embroidery.example.com`). Cloudflare creates the DNS record and certificate. The app needs no change: it is built for the root path, so it works the same on the custom domain and on `workers.dev`. You can turn the `workers.dev` URL off on the same page once the custom domain works.

**Keep Cloudflare Zero Trust Access off that hostname** if the app should be public. If an Access application or a wildcard policy covers the hostname (or `*.workers.dev`), visitors get a sign-in page instead of the app, and the service worker can't fetch its files. Check Zero Trust > Access > Applications for anything matching the hostname.

## Running it locally

```sh
npm run build              # root path (BASE_PATH unset)
npm run cf:dev             # wrangler dev on http://localhost:8787, Workers' asset handling
npm run cf:deploy -- --dry-run   # check the config and file limits without deploying
```

`cf:dev` and `cf:deploy` run a pinned Wrangler through `npx` (it is not a project dependency, to keep `npm ci` small). To bump it, change the version in both scripts in the root `package.json`.

## Limits worth knowing

Workers static assets allow 25 MiB per file and 20,000 files per version on the free plan. The biggest file today is the GEOS chunk (about 2.6 MB) and the build has a few hundred files, mostly lettering fonts. CI's dry run fails if a file ever goes over.
