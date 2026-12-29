# Release process

Trip Manager is deployed in two parts. Cloudflare Pages serves the static app, and Supabase holds accounts, trips, and sharing. Each Git branch gets its own Pages URL. Only `main` deploys to production.

## Environments

| Branch | URL | Purpose |
|---|---|---|
| `main` | https://trip-manager-9zx.pages.dev | Production: the copy in real use |
| `dev` | https://dev.trip-manager-9zx.pages.dev | Stable staging: test merged features together, with Google sign-in and Gmail |
| `feature/*`, `fix/*` | `https://<branch>.trip-manager-9zx.pages.dev` | Preview for one piece of work |

Cloudflare builds every push with `sh scripts/build.sh` and publishes the `dist` folder. A branch's preview URL uses its name with `/` replaced by `-`.

## Rules

1. **Never push directly to `main`.** All changes reach `main` through a pull request.
2. **Do each piece of work on its own branch.** Name it `feature/<short-name>` or `fix/<short-name>`. Branch from `main`, or from `dev` when the work depends on unreleased changes.
3. **CI must pass before merging.** The [Test workflow](.github/workflows/test.yml) runs the unit tests and the build on every pull request, and on every push to `main` and `dev`.
4. **Run the database tests for schema changes.** CI has no database access. If a branch adds or changes files in `supabase/`, run `sh scripts/test-db.sh` locally and paste the result into the pull request.
5. **Check the preview before merging.** Open the branch's preview URL and try the changed flow there.
6. **Merging to `main` is the release.** Cloudflare deploys it to production within a minute or two.
7. **Change the cache name when shell files change.** Edit `CACHE` in [sw.js](sw.js) whenever a file the service worker caches changes, so installed copies pick up the new files.

## Flow

```
feature/x ──PR──▶ dev ──PR──▶ main
   │               │            │
 preview URL    staging URL   production
```

For a small, low-risk change, open the pull request from `feature/x` straight into `main`. Go through `dev` when a change needs Google sign-in or Gmail, needs testing with two accounts, or has to be tested with other features.

## The shared database: the main gap today

**Every deployment currently uses the same Supabase project.** [config.js](config.js) hard-codes one Supabase URL and key, so production, `dev`, and every preview read and write the same database. Separate frontend URLs do not give separate data:

- Trips created or edited on a preview are real production trips.
- **Running `supabase db push --remote` from a feature branch changes the production schema right away**, before the code is merged. If the new code isn't merged, the production frontend is now running against a schema it wasn't written for.

Rules until the database is split (see Planned work, step 1):

- Write migrations that only add things: new tables, new columns that are nullable or have defaults, and new RPCs. The current production code must keep working against the new schema.
- Don't rename or drop a column, table, or RPC in the same release that stops using it. First release code that no longer needs it, then remove it in a later migration.
- Push a migration only when its pull request is ready to merge, then merge right away.
- Test with throwaway trips and test accounts, not real trips.

Trips created before signing in, marked **On this device**, are stored in the browser's IndexedDB. Browsers keep that storage separate for each origin, so local trips on a preview never touch local trips on production.

## Google sign-in and Gmail origins

Google accepts only exact origins. Wildcards don't work. The OAuth client needs these entries under **Authorized JavaScript origins**:

- `https://trip-manager-9zx.pages.dev`
- `https://dev.trip-manager-9zx.pages.dev`
- `http://127.0.0.1:5173` for local development

Supabase also has to allow each origin as a sign-in redirect. In Supabase, open Authentication → URL Configuration → **Redirect URLs** and add the production and dev URLs, followed by `/**`. Supabase accepts wildcards there, so `https://*.trip-manager-9zx.pages.dev/**` covers every preview.

Previews that aren't registered with Google can't use Gmail import. Test Gmail changes on `dev`.

## Rollback

If production breaks after a merge:

1. Open Cloudflare dashboard → Workers & Pages → trip-manager → **Deployments**.
2. Find the last good production deployment and choose **Rollback to this deployment**.
3. Fix forward on a branch, or revert the merge commit on `main` through a pull request.

The rollback restores the frontend only. Supabase migrations and changed data stay as they are. The old frontend works after a rollback only if the migration rules above were followed.

## One-time setup

- [ ] Cloudflare: Pages project → Settings → Builds & deployments → confirm **Production branch** is `main`.
- [ ] GitHub: Settings → Branches → add a rule for `main`. Require a pull request before merging, and require the `test` status check to pass.
- [ ] Google Cloud: add the production and dev origins listed above to the OAuth client.
- [ ] Supabase: add the redirect URLs listed above.
- [ ] Open a pull request from `feature/trip-manager` into `main` and merge it. Until then, production serves the older contents of `main`.

## Planned work

1. **Separate dev database.** Create a second Supabase project for `dev` and previews. Change `scripts/build.sh` so it writes `config.js` for each build from the `CF_PAGES_BRANCH` variable: the production project for `main`, and the dev project for every other branch. Apply migrations to the dev project first, and to production only after the merge. After this step, previews can no longer change production data or schema.
2. **Migrations deployed by CI.** After step 1, a GitHub Actions job on `main` runs `supabase db push` against production, using a repository secret. Migrations then reach production only through a merge.
3. **Version label.** Show the deployed commit or build date on the Account screen, so it's clear which build a URL is running.
4. **Export and backup.** Phase 7 already plans **Export trips** for local data. Before step 2, also turn on Supabase backups for the production project.
