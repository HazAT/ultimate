# Upgrade migrations

Ultimate uses CalVer (`YYYY.M.PATCH`, e.g. `2026.12.0`, `2026.12.1`, `2027.1.0` — valid npm semver with no leading
zeros). Breaking changes can ship in any release whenever needed; instead of relying on major version bumps, add a
short Markdown guide here:

```
migrations/<version>-<slug>.md
```

For example: `migrations/2026.12.1-flatten-chapters.md`.

## How `update` uses this folder

On both the **stable** and **nightly** channels, `extensions/update` checks `HEAD...<target>` before touching disk.
When the incoming range adds a new `migrations/*.md` file (excluding this `README.md`), `update` pauses **Update now**
and switches to **Upgrade with @ultimate**.

Before checking out the new code, `update` reads each incoming guide with `git show <target>:<path>` and hands it to
the running `@ultimate`. Once the user is prepared and confirms, `@ultimate` applies the update with:

```js
await tools.action({ extension: 'update', action: 'update', args: { allowMigration: true } })
```

If `server/`, `shared/`, `pnpm-lock.yaml`, or `patches/` changed, `@ultimate` then calls `restart` and resumes in the
new version with the guide still in context to finish post-restart steps.

## Writing a migration guide

Keep guides short, concrete, and directly actionable by `@ultimate`:

1. **What changes** — plain-language summary for the user.
2. **Scope (machine-wide vs. per-project)** — distinguish shared `~/.ultimate/` changes from per-project store/config
   steps. Remember that updating the shared Ultimate clone updates code for every other project running from it on the
   same machine (those instances show `updated · restart`).
3. **Before switching** — what running `@ultimate` should inspect, back up, edit, or confirm before applying the update.
4. **After restart** — what resumed `@ultimate` should verify or finish on the new version.

## Cutting a release

Run `pnpm release --dry-run` on a clean checkout of the default branch to preview the next CalVer version
(`YYYY.M.PATCH` in UTC), release notes, and any detected `migrations/*.md` guides (a filename whose version prefix
differs from the target release triggers a non-blocking warning and is never auto-renamed). Run `pnpm release` to run
`pnpm check`, bump `package.json` when needed, create the annotated `vYYYY.M.PATCH` tag, and push atomically;
`.github/workflows/release.yml` then creates the GitHub Release from the tag.
