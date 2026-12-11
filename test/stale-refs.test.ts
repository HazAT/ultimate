import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { git } from '../lib/git.ts'
import {
  formatStaleRef,
  ignoreFile,
  projectFiles,
  staleRefs,
  touchedBy,
} from '../lib/stale-refs.ts'

async function project(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'stale-refs-'))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, dirname(path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  return { root, files: Object.keys(files) }
}

it('warns about the lander definition cfd0e93b deleted while skills and READMEs still named it', async () => {
  const { root, files } = await project({
    'agents/worker.md': 'Runs tasks.\n',
    'skills/adopt/SKILL.md': [
      'The lander overlay is `agents/lander.md` (`onFailure: fix`).',
      'Workers follow [the worker](../../agents/worker.md) and `agents/worker.md`.',
      'Models look like `openai-codex/gpt-6` and live in `~/.ultimate/agents/`.',
      'Embed it as `![](preview.png)`.',
      '```sh',
      'cat agents/missing.md `agents/missing.md`',
      '```',
    ].join('\n'),
    'extensions/workspaces/README.md': 'See [the lander](../../agents/lander.md#fix).\n',
  })
  const stale = staleRefs(root, files)

  expect(stale.map(formatStaleRef)).toEqual([
    'skills/adopt/SKILL.md:1: `agents/lander.md` does not exist; fix the path, or add it to .ultimate/refs-ignore',
    'extensions/workspaces/README.md:1: `../../agents/lander.md` does not exist; fix the path, or add it to .ultimate/refs-ignore',
  ])
  expect(touchedBy(stale, ['agents/lander.md'])).toHaveLength(2)
  expect(touchedBy(stale, ['extensions/workspaces/README.md'])).toHaveLength(1)
  expect(touchedBy(stale, ['agents/worker.md'])).toEqual([])
})

it('accepts a reference or a whole file listed in the ignore file', async () => {
  const { root, files } = await project({
    'AGENTS.md': 'Write `.ultimate/worktree-setup.sh` and `agents/gone.md`.\n',
    'agents/example.md': 'Copy `agents/template.md`.\n',
    [ignoreFile]: '# examples\n.ultimate/worktree-setup.sh\nagents/example.md\n',
  })

  expect(staleRefs(root, files).map(({ ref }) => ref)).toEqual(['agents/gone.md'])
})

it('lists only the files it checks, so a huge repository never overflows the listing', async () => {
  const { root } = await project({
    'AGENTS.md': 'See `lib/gone.ts`, `../outside/x.md` and `.git/FETCH_HEAD`.\n',
    'lib/kept.ts': '',
    'src/app/README.md': '',
    'skills/adopt/SKILL.md': 'Run `lib/kept.ts`.\n',
  })
  await git(root, 'init', '-q')
  await git(root, 'add', 'AGENTS.md', 'lib', 'src')
  await git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x')

  const files = await projectFiles(root)
  expect(files.toSorted()).toEqual(['AGENTS.md', 'lib', 'skills', 'skills/adopt/SKILL.md', 'src'])
  expect(staleRefs(root, files).map(({ ref }) => ref)).toEqual(['lib/gone.ts'])
})

it('keeps a sparse index collapsed and scopes listings to a project subdirectory', async () => {
  const { root: origin } = await project({
    'AGENTS.md': 'See `docs/root-gone.md`.\n',
    'docs/kept.md': '',
    'extensions/outside/README.md': 'See `lib/missing.ts`.\n',
    'packages/app/AGENTS.md': 'See `docs/kept.md` and `docs/gone.md`.\n',
    'packages/app/docs/kept.md': '',
    'packages/app/skills/demo/SKILL.md': 'Read `docs/kept.md`.\n',
    'packages/other/AGENTS.md': 'See `docs/other-gone.md`.\n',
  })
  await git(origin, 'init', '-q', '-b', 'main')
  await git(origin, 'add', '.')
  await git(origin, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'init')

  const sparse = await mkdtemp(join(tmpdir(), 'stale-refs-sparse-'))
  await git(tmpdir(), 'clone', '-q', '--no-checkout', `file://${origin}`, sparse)
  await git(sparse, 'sparse-checkout', 'init', '--cone', '--sparse-index')
  await git(sparse, 'sparse-checkout', 'set', 'packages/app')
  await git(sparse, 'checkout', '-q')

  const trace = join(await mkdtemp(join(tmpdir(), 'stale-refs-trace-')), 'trace.jsonl')
  vi.stubEnv('GIT_TRACE2_EVENT', trace)
  try {
    expect((await projectFiles(sparse)).toSorted()).toEqual(['AGENTS.md', 'packages'])
    const app = join(sparse, 'packages/app')
    const appFiles = await projectFiles(app)
    expect(appFiles.toSorted()).toEqual(['AGENTS.md', 'docs', 'skills', 'skills/demo/SKILL.md'])
    expect(staleRefs(app, appFiles).map(({ ref }) => ref)).toEqual(['docs/gone.md'])
  } finally {
    vi.unstubAllEnvs()
  }
  const expansions = (await readFile(trace, 'utf8'))
    .split('\n')
    .filter((line) => line.includes('"label":"ensure_full_index"'))
  expect(expansions).toEqual([])
})
