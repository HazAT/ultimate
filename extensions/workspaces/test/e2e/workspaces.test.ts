import { execFileSync, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import { context, prepareHarness } from '../../../../server/harness.ts'
import { Metadata } from '../../../../server/metadata.ts'
import workspaceExtension from '../../server.ts'
import { workspaces } from '../../workspaces.ts'
import { exec } from '../../../../lib/exec.ts'
import { git } from '../../../../lib/git.ts'
import { ignoring, isNoProcess } from '../../../../lib/errors.shared.ts'
import { groupTarget } from '../../../../lib/process-group.ts'
import { temp, until, createTestExtensionHost } from '../../../../test/helpers.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close()
})
async function repository() {
  const directory = await temp('ultimate-workspaces-')
  const projectRoot = join(directory, 'project')
  await mkdir(projectRoot)
  await git(projectRoot, 'init', '-b', 'main')
  await git(projectRoot, 'config', 'user.email', 'test@example.com')
  await git(projectRoot, 'config', 'user.name', 'Test')
  await writeFile(join(projectRoot, 'base.txt'), 'base')
  await git(projectRoot, 'add', '.')
  await git(projectRoot, 'commit', '-m', 'base')
  return { directory, projectRoot, home: join(directory, 'state') }
}
/** Open the workspaces extension on `paths` in this process, as the server does after a crash. */
async function reopen(
  paths: Awaited<ReturnType<typeof repository>>,
  commands: string[],
  worktree: Record<string, unknown> = {},
) {
  const prepared = await prepareHarness({
    ...paths,
    userHome: paths.directory,
    ultimateRoot: paths.projectRoot,
  })
  let opened: Awaited<ReturnType<typeof prepared.open>>
  const resources = new Map<string, unknown>()
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    ...prepared,
    harness: () => opened.harness,
    metadata: Metadata,
    implement: () => {},
    need: () => ({}),
    want: () => undefined,
    react: () => {},
    projectSettings: async () => ({ isolates: { worktree: { ...worktree, setup: commands } } }),
    extensions: () => [{ name: 'workspaces', enabled: true }],
    resource<T>(key: string, create: () => T): T {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key) as T
    },
    onOpen: () => {},
    onClose: (close: () => Promise<void>) => closers.push(close),
  })
  prepared.registry.install(workspaceExtension(host))
  opened = await prepared.open()
  cleanup.push(async () => {
    for (const close of closers) await close()
    await opened.close()
  })
  return workspaces(host)
}
/** Kill a child spawned `detached` with every process it started, as a crash of its machine would. */
async function crash(child: ChildProcess) {
  const exited =
    child.exitCode === null && child.signalCode === null ? once(child, 'exit') : undefined
  try {
    process.kill(groupTarget(child.pid!), 'SIGKILL')
  } catch (error) {
    ignoring(isNoProcess)(error)
  }
  await exited
}
/** A server process on `paths` that starts one isolated conversation, writes its id to `idFile` and stays up. */
function startServer(
  paths: Awaited<ReturnType<typeof repository>>,
  worktree: Record<string, unknown>,
  idFile: string,
  gitWrapperFolder?: string,
  wrappedGit?: string,
) {
  const script = `
    import { writeFile } from 'node:fs/promises';
    import { prepareHarness } from './server/harness.ts';
    import extension, { actions } from './extensions/workspaces/server.ts';
    const paths = ${JSON.stringify(paths)};
    const prepared = await prepareHarness({ ...paths, ultimateRoot: paths.projectRoot, userHome: paths.directory });
    let opened;
    const resources = new Map();
    const host = { ...prepared, harness: () => opened.harness, metadata: (await import('./server/metadata.ts')).Metadata,
      projectSettings: async () => ({ isolates: { worktree: ${JSON.stringify(worktree)} } }),
      extensions: () => [{ name: 'workspaces', enabled: true }],
      implement: () => {}, need: () => ({}), want: () => undefined, react: () => {},
      resource: (key, create) => { if (!resources.has(key)) resources.set(key, create()); return resources.get(key) },
      onOpen: () => {}, onClose: () => {} };
    prepared.registry.install(extension(host));
    opened = await prepared.open();
    await writeFile(${JSON.stringify(idFile)}, String((await actions.create({}, { host })).id));
    setInterval(() => {}, 1000);
  `
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...(gitWrapperFolder
        ? { PATH: `${gitWrapperFolder}:${process.env.PATH}`, GIT_SHIM_TARGET: wrappedGit }
        : {}),
    },
  })
  let output = ''
  child.stderr.on('data', (data) => {
    output += data.toString()
  })
  return { child, errors: () => output }
}
it('clears and reruns a configured add command a crash interrupted', async () => {
  const paths = await repository()
  const started = join(paths.directory, 'started')
  const gate = join(paths.directory, 'gate')
  const idFile = join(paths.directory, 'id')
  // The command registers the worktree, then hangs: the crash comes before Ultimate checks the branch out.
  const worktree = {
    path: join(paths.directory, 'trees', '{name}'),
    add: `git worktree add --detach {path} HEAD && echo add >> '${started}' && while [ ! -f '${gate}' ]; do sleep 0.05; done`,
  }
  const { child, errors } = startServer(paths, worktree, idFile)
  try {
    await until(async () => {
      if (child.exitCode !== null) throw new Error(errors())
      return readFile(started, 'utf8').then(
        (text) => text.endsWith('\n'),
        () => false,
      )
    })
    await crash(child)
    const id = Number(await readFile(idFile, 'utf8')) as ConversationId
    await writeFile(gate, '')
    const service = await reopen(paths, [], worktree)
    await service.ready(id, context)
    const workspace = (await service.get(id, context))!
    expect(workspace.state).toBe('ready')
    expect(workspace.path).toBe(
      join(
        await realpath(paths.directory),
        'trees',
        `ult-${workspace.branch.slice('ultimate/'.length)}`,
      ),
    )
    expect((await readFile(started, 'utf8')).trim().split('\n')).toHaveLength(2)
    expect(await git(workspace.path, 'branch', '--show-current')).toBe(workspace.branch)
  } finally {
    await crash(child)
  }
})
it.each(['symlinked home mid-setup', 'branch creation before registration'])(
  'resumes preparation after a process crash: %s',
  async (scenario) => {
    const paths = await repository()
    const physicalHome = join(paths.directory, 'physical-state')
    await mkdir(physicalHome)
    await symlink(physicalHome, paths.home)
    const started = join(paths.directory, 'started')
    const gate = join(paths.directory, 'gate')
    const idFile = join(paths.directory, 'id')
    const commands = [`echo attempt >> '${started}'; while [ ! -f '${gate}' ]; do sleep 0.05; done`]
    const cwd = paths.projectRoot
    const found = execFileSync('/bin/sh', ['-c', 'command -v git'], { cwd, encoding: 'utf8' })
    const gitBin = resolve(cwd, found.trimEnd())
    const bin = join(paths.directory, 'bin')
    await mkdir(bin)
    await writeFile(
      join(bin, 'git'),
      `#!/bin/sh
if [ "$1 $2" = "worktree add" ]; then
  "$GIT_SHIM_TARGET" branch "$4" "$6" || exit 1
  echo branch > '${started}'
  while [ ! -f '${gate}' ]; do sleep 0.05; done
fi
exec "$GIT_SHIM_TARGET" "$@"
`,
      { mode: 0o755 },
    )
    const { child, errors } = startServer(
      paths,
      { setup: commands },
      idFile,
      scenario === 'branch creation before registration' ? bin : undefined,
      gitBin,
    )
    try {
      await until(async () => {
        if (child.exitCode !== null) throw new Error(errors())
        // The shell creates the file before it writes the line: a crash between the two left it empty.
        return readFile(started, 'utf8').then(
          (text) => text.endsWith('\n'),
          () => false,
        )
      })
      await crash(child)
      const id = Number(await readFile(idFile, 'utf8')) as ConversationId
      await writeFile(gate, '')
      const service = await reopen(paths, commands)
      await service.ready(id, context)
      const workspace = (await service.get(id, context))!
      expect(workspace.state).toBe('ready')
      expect(workspace.path).toBe(join(await realpath(physicalHome), 'worktrees', String(id)))
      expect((await readFile(started, 'utf8')).trim().split('\n')).toHaveLength(2)
      expect(await git(workspace.path, 'branch', '--show-current')).toBe(workspace.branch)
    } finally {
      await crash(child)
    }
  },
)

/** A server killed while Git removed the checkout of its failed setup: `node_modules`, the listing and the branch are left. */
async function interruptedRemoval() {
  const paths = await repository()
  await writeFile(join(paths.projectRoot, '.gitignore'), 'node_modules/\n')
  await git(paths.projectRoot, 'add', '.')
  await git(paths.projectRoot, 'commit', '-m', 'ignore')
  const started = join(paths.directory, 'started')
  const fixed = join(paths.directory, 'fixed')
  const idFile = join(paths.directory, 'id')
  const trees = { path: join(paths.directory, 'trees', '{name}') }
  const commands = [
    `test -f base.txt && mkdir -p node_modules && touch node_modules/installed && test -f '${fixed}'`,
  ]
  const bin = join(paths.directory, 'bin')
  await mkdir(bin)
  await writeFile(
    join(bin, 'git'),
    `#!/bin/sh
if [ "$1 $2" = "worktree remove" ]; then
  rm "$3/.git" "$3/.gitignore" "$3/base.txt" && echo removing > '${started}'
  while :; do sleep 0.05; done
fi
exec /usr/bin/git "$@"
`,
    { mode: 0o755 },
  )
  // Another checkout that lost its .git: a repository-wide prune would drop it.
  const other = join(paths.directory, 'other')
  await git(paths.projectRoot, 'worktree', 'add', other, '-b', 'other')
  await rm(join(other, '.git'))
  const { child, errors } = startServer(paths, { ...trees, setup: commands }, idFile, bin)
  try {
    await until(async () => {
      if (child.exitCode !== null) throw new Error(errors())
      return readFile(started, 'utf8').then(
        (text) => text.endsWith('\n'),
        () => false,
      )
    })
  } finally {
    await crash(child)
  }
  const id = Number(await readFile(idFile, 'utf8')) as ConversationId
  const listed = () => git(paths.projectRoot, 'worktree', 'list', '--porcelain')
  const path = /^worktree (.*\/ult-.*)$/m.exec(await listed())![1]
  const branch = `ultimate/${path.split('/ult-')[1]}`
  expect(await readdir(path)).toEqual(['node_modules'])
  await writeFile(fixed, '')
  return {
    ...paths,
    id,
    path,
    branch,
    other,
    listed,
    recover: async () => {
      const service = await reopen(paths, commands, trees)
      await service.ready(id, context)
      return service
    },
  }
}
it('rebuilds a checkout whose removal after a failed setup a crash interrupted', async () => {
  const f = await interruptedRemoval()
  const service = await f.recover()
  expect((await service.get(f.id, context))!.state).toBe('ready')
  expect(await git(f.path, 'status', '--porcelain')).toBe('')
  expect(await git(f.path, 'branch', '--show-current')).toBe(f.branch)
  expect(await f.listed()).toContain(f.other)
  expect(await readFile(join(f.other, 'base.txt'), 'utf8')).toBe('base')
})
it.each(['holds files Git does not ignore', 'has moved'])(
  'keeps a checkout whose interrupted removal %s, and its error names the way out',
  async (reason) => {
    const f = await interruptedRemoval()
    if (reason === 'has moved') {
      const args = ['commit-tree', 'main^{tree}', '-p', 'main', '-m', 'moved']
      const moved = await git(f.projectRoot, ...args)
      await git(f.projectRoot, 'update-ref', `refs/heads/${f.branch}`, moved)
    } else await writeFile(join(f.path, 'notes.txt'), 'mine')
    const tip = await git(f.projectRoot, 'rev-parse', f.branch)
    const left = await readdir(f.path)
    const service = await f.recover()
    const failed = (await service.get(f.id, context))!
    expect(failed.state).toBe('failed')
    expect(failed.error).toContain(reason)
    expect(await readdir(f.path)).toEqual(left)
    expect(await git(f.projectRoot, 'rev-parse', f.branch)).toBe(tip)

    const aside = join(f.directory, 'aside')
    await rename(f.path, aside)
    await exec('sh', ['-c', failed.error!.split('then run: ')[1]])
    expect(await service.unavailable(f.id, context)).toBeUndefined()
    expect(await git(f.path, 'rev-parse', 'HEAD')).toBe(tip)
    expect(await readdir(aside)).toEqual(left)
    expect(await f.listed()).toContain(f.other)
  },
)
