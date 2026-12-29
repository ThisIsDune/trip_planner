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

**Decision (2026-12-29): keep one database until version 1.** Until version 1 ships, the only users are the developer and test accounts, so sharing one database costs little. The dev database and the rest of the dev flow come after version 1 (see [After version 1](#after-version-1-dev-flow)). Version 1 means Phase 7 of [IMPLEMENTATION.md](IMPLEMENTATION.md#99-phase-7-migration-and-pilot-release) is complete: every feature from the initial design is built, and the release acceptance passes.

Rules until then:

- Write migrations that only add things: new tables, new columns that are nullable or have defaults, and new RPCs. The current production code must keep working against the new schema.
- Don't rename or drop a column, table, or RPC in the same release that stops using it. First release code that no longer needs it, then remove it in a later migration.
- Push a migration only when its pull request is ready to merge, then merge right away.
- Give test trips an obvious name, such as `TEST …`, and delete them after testing. Every test trip on a preview is visible in production too.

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

## One-time setup (done 2026-12-29)

- [x] Cloudflare: **Production branch** is `main`. Confirmed: production serves the contents of `main`.
- [x] GitHub: `main` is protected. Changes need a pull request and a passing `test` check, and the branch must be up to date with `main`. No approving review is needed. The rule applies to admins, and force-pushes and deletion are blocked.
- [ ] Google Cloud: check that the production, dev, and local origins listed above are on the OAuth client.
- [x] Supabase: redirect URLs added. Sign-in on `dev` returns to `dev`.
- [x] `feature/trip-manager` merged into `main` (PRs #1 to #3).

## Before version 1

- **Version label.** Show the deployed commit or build date on the Account screen, so it's clear which build a URL is running.
- **Export and backup.** Phase 7 already plans **Export trips** for local data. Also turn on Supabase backups for the production project before general invites.

## After version 1: dev flow

Start this work when Phase 7 is complete and before inviting anyone beyond test users. After that point, other people's trips are in production, and testing against the shared database is no longer acceptable.

1. **Separate dev database.** Create a second Supabase project, `trip-manager-dev`, for `dev` and previews. Apply all migrations to it. Set up Google sign-in for it in Supabase, and add its callback URL to the Google OAuth client.
2. **Choose the config at build time.** Change `scripts/build.sh` so it writes `config.js` for each build from the `CF_PAGES_BRANCH` variable: the production project for `main`, and the dev project for every other branch. Both sets of values are public, so they can live in the repo or in Cloudflare environment variables.
3. **Migrations deployed by CI.** Apply migrations to the dev project while working. A GitHub Actions job on `main` runs `supabase db push` against production, using a repository secret. Migrations then reach production only through a merge.
4. **Database tests in CI.** Run the pgTAP tests (`scripts/test-db.sh`) against the dev project on every pull request that changes `supabase/`.
5. **Update this document.** Remove the shared-database rules, and describe the `dev` URL as a fully separate environment.
