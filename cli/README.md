# ultimate

Thin bootstrapper CLI for [Ultimate](https://github.com/HazAT/ultimate), a local coding agent you specialize for your project.

## Requirements

- Linux or macOS (WSL on Windows)
- Node 26 or newer
- Git (2.54 or newer recommended)
- pnpm

## Usage

```bash
cd ~/Projects/my-app
npx ultimate@1     # or: pnpx ultimate@1
```

Keep the `@1`: without it, npm gives you Ultimate for Pi Roam, a different program.

To keep an `ultimate` command instead, `npm install -g ultimate@1`.

On first run, it clones [HazAT/ultimate](https://github.com/HazAT/ultimate) into `~/.ultimate/clone` at the latest `vYYYY.M.PATCH` release of the app, runs `pnpm install --frozen-lockfile`, and hands off to `~/.ultimate/clone/bin/ultimate.ts`.

The app's branch is `durable`; a repository without one uses its default branch. A checkout without `bin/ultimate.ts` is refused before anything is put in `~/.ultimate/clone`.

Subsequent launches skip git and pnpm completely (unless `pnpm-lock.yaml` differs from `node_modules/.pnpm/lock.yaml`) and start Ultimate immediately. Updates are handled inside Ultimate from the status line and Settings → Update.

### Options

- `ultimate [dir]` — start Ultimate for `dir` (default: current directory), or open a window if it is already running
- `--port N` — serve on port `N`
- `--no-open` — do not open a browser window
- `--nightly` — first run only: track the app's branch and set `update.channel` to `"nightly"`
- `--ref <ref>` — first run only: check out a specific branch, tag, or commit
- `-v, --version` — print Ultimate and CLI versions
- `-h, --help` — print help

### Environment variables

- `ULTIMATE_CLONE` — override the clone path (default: `~/.ultimate/clone`)
- `ULTIMATE_REPO` — override the Git repository URL to clone

## License

MIT
