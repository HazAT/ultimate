import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { cloneState } from '../../extensions/update/clone.ts'
import { gitIn } from '../../extensions/update/server.ts'
import { fetchOrigin } from '../../lib/fast-forward.ts'
import { git } from '../../lib/git.ts'

const cliPath = resolve('cli/ultimate.mjs')

const roots: string[] = []
async function tempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

afterAll(async () => {
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

const fakeSupervisor = `#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

if (process.env.FAKE_ULTIMATE_WAIT_SIGNAL === '1') {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      process.stdout.write(\`SIGNAL:\${sig}\\n\`)
      process.exit(0)
    })
  }
  process.stdout.write('READY\\n')
  setInterval(() => {}, 60_000)
} else {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), root }) + '\\n')
  process.exit(Number(process.env.FAKE_ULTIMATE_EXIT_CODE ?? 0))
}
`

async function createFakePnpm(binDir: string, logPath: string) {
  await mkdir(binDir, { recursive: true })
  const script = `#!/usr/bin/env node
import { appendFileSync, copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
if (args[0] === '--version') {
  process.stdout.write('11.8.0\\n')
  process.exit(0)
}
appendFileSync(
  ${JSON.stringify(logPath)},
  JSON.stringify({
    args,
    cwd: process.cwd(),
    envKeys: Object.keys(process.env).filter((k) => /^(npm_|INIT_CWD)/.test(k)).sort(),
    registry: process.env.npm_config_registry,
  }) + '\\n',
)
if (process.env.FAKE_PNPM_FAIL === '1') {
  process.stderr.write('simulated pnpm install failure\\n')
  process.exit(2)
}
mkdirSync(join(process.cwd(), 'node_modules', '.pnpm'), { recursive: true })
copyFileSync(join(process.cwd(), 'pnpm-lock.yaml'), join(process.cwd(), 'node_modules', '.pnpm', 'lock.yaml'))
`
  const pnpmPath = join(binDir, 'pnpm')
  await writeFile(pnpmPath, script, 'utf8')
  await chmod(pnpmPath, 0o755)
}

async function createUpstreamRepo(options: { tagged?: boolean } = {}) {
  const tagged = options.tagged ?? true
  const repo = await tempDir('ultimate-cli-upstream-')
  await git(repo, 'init', '-q', '-b', 'main')
  await git(repo, 'config', 'user.email', 'test@example.com')
  await git(repo, 'config', 'user.name', 'Test')

  async function commit(files: Record<string, string>, message: string) {
    for (const [name, content] of Object.entries(files)) {
      const target = join(repo, name)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, content, 'utf8')
    }
    await git(repo, 'add', '-A')
    await git(repo, 'commit', '-q', '-m', message)
    return git(repo, 'rev-parse', 'HEAD')
  }

  const v1 = await commit(
    {
      'package.json': JSON.stringify({ name: 'ultimate', version: '2026.9.0' }),
      'pnpm-lock.yaml': 'lockfileVersion: 9.0\n# v2026.9.0\n',
      'bin/ultimate.ts': fakeSupervisor,
      'marker.txt': 'v2026.9.0\n',
    },
    'release 2026.9.0',
  )
  if (tagged) await git(repo, 'tag', 'v2026.9.0')

  const v2Release = await commit(
    {
      'package.json': JSON.stringify({ name: 'ultimate', version: '2026.12.0' }),
      'pnpm-lock.yaml': 'lockfileVersion: 9.0\n# v2026.12.0\n',
      'marker.txt': 'v2026.12.0\n',
    },
    'release 2026.12.0',
  )
  if (tagged) {
    await git(repo, 'tag', '-a', 'v2026.12.0', '-m', 'Release v2026.12.0')
    await git(repo, 'tag', 'v2026.01.0')
    await git(repo, 'tag', 'v99')
  }

  const mainHead = await commit(
    {
      'package.json': JSON.stringify({ name: 'ultimate', version: '2026.12.1' }),
      'pnpm-lock.yaml': 'lockfileVersion: 9.0\n# main-nightly\n',
      'marker.txt': 'main-nightly\n',
    },
    'unreleased main commit',
  )
  if (tagged) await git(repo, 'tag', 'v2026.12.1-rc.1')

  await git(repo, 'checkout', '-q', '-b', 'v2')
  const v2Branch = await commit(
    {
      'package.json': JSON.stringify({ name: 'ultimate', version: '2026.12.0-v2' }),
      'pnpm-lock.yaml': 'lockfileVersion: 9.0\n# v2-branch\n',
      'marker.txt': 'v2-branch\n',
    },
    'v2 branch commit',
  )
  await git(repo, 'checkout', '-q', 'main')

  return { repo, v1, v2Release, mainHead, v2Branch }
}

async function switchMainToPiRoam(repo: string) {
  await git(repo, 'branch', '-m', 'main', 'durable')
  await git(repo, 'checkout', '-q', '--orphan', 'main')
  await git(repo, 'rm', '-rfq', '.')
  await writeFile(join(repo, 'package.json'), JSON.stringify({ name: 'ultimate-roam' }), 'utf8')
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '-q', '-m', 'pi roam')
  await git(repo, 'tag', 'v2027.1.0')
}

const localBranches = async (dir: string) =>
  (await git(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')).split('\n')

function runProcess(
  args: string[],
  env: Record<string, string | undefined>,
  cwd?: string,
): Promise<{ code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', rejectPromise)
    child.on('exit', (code, signal) => resolvePromise({ code, signal, stdout, stderr }))
  })
}

async function createEnv(repo?: string) {
  const home = await tempDir('ultimate-cli-home-')
  const binDir = join(home, 'fake-bin')
  const pnpmLog = join(home, 'pnpm.log')
  await createFakePnpm(binDir, pnpmLog)
  const cloneDir = join(home, '.ultimate', 'clone')
  const env: Record<string, string> = {
    HOME: home,
    PATH: `${binDir}:${process.env.PATH ?? ''}`,
    ULTIMATE_USER_HOME: home,
    ...(repo ? { ULTIMATE_REPO: repo } : {}),
  }
  return { home, binDir, pnpmLog, cloneDir, env }
}

async function readPnpmCalls(logPath: string) {
  if (!existsSync(logPath)) return []
  return (await readFile(logPath, 'utf8'))
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(
      (line) =>
        JSON.parse(line) as {
          args: string[]
          cwd: string
          envKeys: string[]
          registry?: string
        },
    )
}

describe('cli bootstrap and handoff', () => {
  it('handles --help and --version without cloning', async () => {
    const { cloneDir, env } = await createEnv()
    const help = await runProcess(['--help'], env)
    expect(help.code).toBe(0)
    expect(help.stdout).toContain('Usage: ultimate [dir] [--port N] [--no-open]')
    expect(existsSync(cloneDir)).toBe(false)

    const version = await runProcess(['--version'], env)
    expect(version.code).toBe(0)
    expect(version.stdout).toContain('ultimate cli 1.0.1')
    expect(version.stdout).toContain('not installed yet')
    expect(existsSync(cloneDir)).toBe(false)
  })

  it('bootstraps ~/.ultimate/clone on local main at latest vYYYY.M.PATCH tag compatible with extensions/update, then fast-paths', async () => {
    const { repo, v2Release } = await createUpstreamRepo()
    const { cloneDir, pnpmLog, env } = await createEnv(repo)

    const first = await runProcess(['/tmp/my-project', '--port', '4812', '--no-open'], {
      ...env,
      npm_execpath: '/fake/npm-cli.js',
      npm_lifecycle_event: 'npx',
      npm_package_name: 'ultimate',
      npm_config_local_prefix: '/fake/npx',
      npm_config_registry: 'https://registry.example.test',
    })
    expect(first.code).toBe(0)
    expect(first.stderr).toContain('Checked out v2026.12.0')
    expect(JSON.parse(first.stdout)).toMatchObject({
      argv: ['/tmp/my-project', '--port', '4812', '--no-open'],
      root: cloneDir,
    })

    expect(await git(cloneDir, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(await git(cloneDir, 'rev-parse', 'HEAD')).toBe(v2Release)
    expect(await git(cloneDir, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe('origin/main')

    const state = await cloneState(gitIn(cloneDir), cloneDir, { channel: 'stable' })
    expect(state).toMatchObject({
      branch: 'main',
      version: '2026.12.0',
      channel: 'stable',
      latestTag: 'v2026.12.0',
      targetTag: 'v2026.12.0',
      behind: 0,
      ahead: 0,
    })
    expect(state.refused).toBeUndefined()

    const calls = await readPnpmCalls(pnpmLog)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      args: ['install', '--frozen-lockfile'],
      cwd: cloneDir,
      registry: 'https://registry.example.test',
    })
    expect(calls[0].envKeys).toEqual(['npm_config_registry'])

    const version = await runProcess(['--version'], env)
    expect(version.code).toBe(0)
    expect(version.stdout.trim()).toBe(`ultimate 2026.12.0 (clone: ${cloneDir}, cli: 1.0.1)`)

    await writeFile(join(cloneDir, 'marker.txt'), 'local-dirty-edit\n', 'utf8')
    const second = await runProcess(['--no-open'], {
      ...env,
      FAKE_ULTIMATE_EXIT_CODE: '7',
    })
    expect(second.code).toBe(7)
    expect(await readFile(join(cloneDir, 'marker.txt'), 'utf8')).toBe('local-dirty-edit\n')
    expect(await readPnpmCalls(pnpmLog)).toHaveLength(1)

    await writeFile(join(cloneDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n# updated\n', 'utf8')
    const third = await runProcess(['--no-open'], env)
    expect(third.code).toBe(0)
    expect(await readPnpmCalls(pnpmLog)).toHaveLength(2)
  })

  it('supports --nightly with settings.json persistence and refuses --nightly/--ref on an existing clone', async () => {
    const { repo, mainHead } = await createUpstreamRepo()
    const { home, cloneDir, env } = await createEnv(repo)

    const first = await runProcess(['--nightly', '--no-open'], env)
    expect(first.code).toBe(0)
    expect(await git(cloneDir, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(await git(cloneDir, 'rev-parse', 'HEAD')).toBe(mainHead)

    const settings = JSON.parse(
      await readFile(join(home, '.ultimate', 'settings.json'), 'utf8'),
    ) as { update?: { channel?: string } }
    expect(settings.update?.channel).toBe('nightly')

    const state = await cloneState(gitIn(cloneDir), cloneDir, { channel: 'nightly' })
    expect(state).toMatchObject({ branch: 'main', channel: 'nightly', behind: 0, ahead: 0 })
    expect(state.refused).toBeUndefined()

    const retryNightly = await runProcess(['--nightly'], env)
    expect(retryNightly.code).toBe(1)
    expect(retryNightly.stderr).toContain('already exists')

    const retryRef = await runProcess(['--ref', 'v2'], env)
    expect(retryRef.code).toBe(1)
    expect(retryRef.stderr).toContain('already exists')
  })

  it('supports --ref for remote branches (v2) and merged release tags without detaching HEAD', async () => {
    const { repo, v2Branch, v1 } = await createUpstreamRepo()
    const branchEnv = await createEnv(repo)

    const runV2 = await runProcess(['--ref', 'v2', '--no-open'], branchEnv.env)
    expect(runV2.code).toBe(0)
    expect(await git(branchEnv.cloneDir, 'symbolic-ref', '--short', 'HEAD')).toBe('v2')
    expect(await git(branchEnv.cloneDir, 'rev-parse', 'HEAD')).toBe(v2Branch)

    const tagEnv = await createEnv(repo)
    const runTag = await runProcess(['--ref', 'v2026.9.0', '--no-open'], tagEnv.env)
    expect(runTag.code).toBe(0)
    expect(await git(tagEnv.cloneDir, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(await git(tagEnv.cloneDir, 'rev-parse', 'HEAD')).toBe(v1)

    const state = await cloneState(gitIn(tagEnv.cloneDir), tagEnv.cloneDir, { channel: 'stable' })
    expect(state).toMatchObject({ branch: 'main', targetTag: 'v2026.12.0', behind: 1 })
    expect(state.refused).toBeUndefined()
  })

  it('falls back to origin default branch with a notice when no vYYYY.M.PATCH tag exists yet', async () => {
    const { repo, mainHead } = await createUpstreamRepo({ tagged: false })
    const { cloneDir, env } = await createEnv(repo)

    const run = await runProcess(['--no-open'], env)
    expect(run.code).toBe(0)
    expect(run.stderr).toContain('No stable vYYYY.M.PATCH release tag found on origin/main yet')
    expect(await git(cloneDir, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(await git(cloneDir, 'rev-parse', 'HEAD')).toBe(mainHead)

    const state = await cloneState(gitIn(cloneDir), cloneDir, { channel: 'stable' })
    expect(state).toMatchObject({ branch: 'main', noReleases: true, behind: 0 })
    expect(state.refused).toBeUndefined()
  })

  it.each(['stable', 'nightly'] as const)(
    'installs %s from durable once an unrelated main is the default branch, and the updater follows it',
    async (channel) => {
      const { repo, v2Release, mainHead } = await createUpstreamRepo()
      await switchMainToPiRoam(repo)
      const { cloneDir, env } = await createEnv(repo)

      const run = await runProcess(channel === 'nightly' ? ['--nightly'] : [], env)
      expect(run.stderr).not.toContain('v2027.1.0')
      expect(run.code).toBe(0)
      expect(await git(cloneDir, 'rev-parse', 'HEAD')).toBe(
        channel === 'nightly' ? mainHead : v2Release,
      )
      expect(await localBranches(cloneDir)).toEqual(['durable'])
      expect(await git(cloneDir, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe('origin/durable')

      await git(repo, 'checkout', '-q', 'durable')
      await git(repo, 'commit', '-q', '--allow-empty', '-m', 'release 2026.12.3')
      await git(repo, 'tag', 'v2026.12.3')
      await git(repo, 'checkout', '-q', 'main')
      await fetchOrigin(gitIn(cloneDir))
      expect(await git(cloneDir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')).toBe(
        'origin/durable',
      )
      const state = await cloneState(gitIn(cloneDir), cloneDir, { channel })
      expect(state).toMatchObject({ branch: 'durable', latestTag: 'v2026.12.3', ahead: 0 })
      expect(state.behind).toBeGreaterThan(0)
      expect(state.refused).toBeUndefined()
    },
  )

  it('keeps --ref working for app tags, branches and commits after the switch', async () => {
    const { repo, v1, v2Release, v2Branch } = await createUpstreamRepo()
    await switchMainToPiRoam(repo)
    for (const [ref, head, branches] of [
      ['v2026.12.0', v2Release, ['durable']],
      ['v2', v2Branch, ['v2']],
      [v1, v1, ['']],
    ] as const) {
      const { home, env } = await createEnv(repo)
      const cloneDir = join(home, 'clones', 'bridge')
      const run = await runProcess(['--ref', ref], { ...env, ULTIMATE_CLONE: cloneDir })
      expect(run.code).toBe(0)
      expect(await git(cloneDir, 'rev-parse', 'HEAD')).toBe(head)
      expect(await localBranches(cloneDir)).toEqual(branches)
    }
  })

  it('refuses a checkout that is not the app and leaves no clone behind', async () => {
    const { repo } = await createUpstreamRepo()
    await switchMainToPiRoam(repo)
    const { home, cloneDir, pnpmLog, env } = await createEnv(repo)
    const expectRefused = async (args: string[], message: string) => {
      const run = await runProcess(args, env)
      expect(run.code).toBe(1)
      expect(run.stderr).toContain(message)
      expect(existsSync(cloneDir)).toBe(false)
      expect(await readdir(join(home, '.ultimate'))).toEqual([])
      expect(await readPnpmCalls(pnpmLog)).toEqual([])
    }
    await expectRefused(['--ref', 'main'], 'Ref "main"')
    await expectRefused(['--ref', 'v2027.1.0'], 'missing bin/ultimate.ts')
    await expectRefused(['--ref', 'nope'], 'Ref "nope" was not found')

    await git(repo, 'branch', '-m', 'durable', 'elsewhere')
    await expectRefused([], 'origin/main')
    await expectRefused(['--nightly'], 'missing bin/ultimate.ts')

    const retry = await runProcess(['--ref', 'v2026.12.0'], env)
    expect(retry.code).toBe(0)
  })

  it('forwards SIGTERM to bin/ultimate.ts and waits for a clean shutdown', async () => {
    const { repo } = await createUpstreamRepo()
    const { env } = await createEnv(repo)

    const boot = await runProcess(['--no-open'], env)
    expect(boot.code).toBe(0)

    const child = spawn(process.execPath, [cliPath, '--no-open'], {
      env: { ...env, FAKE_ULTIMATE_WAIT_SIGNAL: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    await new Promise<void>((resolveReady, rejectReady) => {
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
        if (stdout.includes('READY\n')) resolveReady()
      })
      child.on('error', rejectReady)
      child.on('exit', (code) => rejectReady(new Error(`Exited early with ${code}`)))
    })

    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((res) => {
      child.on('exit', (code, signal) => res({ code, signal }))
    })
    child.kill('SIGTERM')
    const result = await exited
    expect(result).toEqual({ code: 0, signal: null })
    expect(stdout).toContain('SIGNAL:SIGTERM')
  })

  it('cleans up staging dir on clone failure and reports missing git/pnpm or bad clone dir clearly', async () => {
    const { home, cloneDir, env } = await createEnv(join(await tempDir('missing-'), 'nope.git'))
    const failedClone = await runProcess([], env)
    expect(failedClone.code).toBe(1)
    expect(failedClone.stderr).toContain('git clone failed')
    expect(existsSync(cloneDir)).toBe(false)
    const ultimateDirEntries = await readdir(join(home, '.ultimate'))
    expect(ultimateDirEntries.filter((entry) => entry.startsWith('.clone-tmp-'))).toEqual([])

    const noTools = await createEnv()
    const missingGit = await runProcess([], { ...noTools.env, PATH: '/nonexistent' })
    expect(missingGit.code).toBe(1)
    expect(missingGit.stderr).toContain('git is required')

    const gitOnlyDir = await tempDir('git-only-')
    const gitBin = (process.env.PATH ?? '')
      .split(':')
      .map((dir) => join(dir, 'git'))
      .find((candidate) => existsSync(candidate))
    expect(gitBin).toBeDefined()
    await writeFile(
      join(gitOnlyDir, 'git'),
      `#!/bin/sh\nexec ${JSON.stringify(gitBin)} "$@"\n`,
      'utf8',
    )
    await chmod(join(gitOnlyDir, 'git'), 0o755)
    const missingPnpm = await runProcess([], { ...noTools.env, PATH: gitOnlyDir })
    expect(missingPnpm.code).toBe(1)
    expect(missingPnpm.stderr).toContain('pnpm is required')

    const broken = await createEnv()
    await mkdir(broken.cloneDir, { recursive: true })
    const badClone = await runProcess([], broken.env)
    expect(badClone.code).toBe(1)
    expect(badClone.stderr).toContain('missing bin/ultimate.ts')
  })
})
