import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createSystem, parseGitStatus } from '../server/system.ts'
import { removeTemp, temp } from './helpers.ts'

const execMock = vi.hoisted(() => vi.fn<typeof import('../lib/exec.ts').exec>())
vi.mock('../lib/exec.ts', async (original) => ({
  ...(await original<typeof import('../lib/exec.ts')>()),
  exec: execMock,
}))

let dir: string
afterEach(async () => {
  execMock.mockReset()
  await removeTemp(dir)
})

async function systemWith(status: () => Promise<{ stdout: string; stderr: string }>) {
  dir = await temp('ultimate-system-')
  const ultimateRoot = join(dir, 'clone')
  const projectRoot = join(dir, 'project')
  const userHome = join(dir, 'profile')
  await Promise.all([
    mkdir(ultimateRoot, { recursive: true }),
    mkdir(projectRoot, { recursive: true }),
    mkdir(userHome, { recursive: true }),
  ])
  execMock.mockImplementation(status)
  const host = {
    ultimateRoot,
    projectRoot,
    userHome,
    database: join(dir, 'db.sqlite'),
    build: () => ({ id: 'test', startedAt: '2026-01-01T00:00:00Z' }),
    modelRuntime: { refresh: async () => {} },
  }
  const registry = Object.assign(() => [], { diagnostics: async () => [] })
  const sys = await createSystem(
    host as never,
    () => () => {},
    'http://127.0.0.1:4747',
    registry,
    () => {},
  )
  return { sys, ultimateRoot }
}

it('parses porcelain v2 status for normal, detached, unborn, clean and dirty repos', () => {
  expect(
    parseGitStatus(
      [
        '# branch.oid 23d4330a84604c3fbdb0bb58b0fb0d5d1d9741e4',
        '# branch.head main',
        '# branch.upstream origin/main',
        '# branch.ab +0 -0',
        '',
      ].join('\n'),
    ),
  ).toEqual({ branch: 'main', sha: '23d4330', dirty: false })

  expect(
    parseGitStatus(
      [
        '# branch.oid 23d4330a84604c3fbdb0bb58b0fb0d5d1d9741e4',
        '# branch.head feature/work',
        '1 .M N... 100644 100644 100644 1111111111111111111111111111111111111111 1111111111111111111111111111111111111111 server/system.ts',
        '',
      ].join('\n'),
    ),
  ).toEqual({ branch: 'feature/work', sha: '23d4330', dirty: true })

  expect(
    parseGitStatus(
      [
        '# branch.oid 23d4330a84604c3fbdb0bb58b0fb0d5d1d9741e4',
        '# branch.head main',
        '? untracked.txt',
        '',
      ].join('\n'),
    ),
  ).toEqual({ branch: 'main', sha: '23d4330', dirty: true })

  expect(
    parseGitStatus(
      [
        '# branch.oid 23d4330a84604c3fbdb0bb58b0fb0d5d1d9741e4',
        '# branch.head (detached)',
        '',
      ].join('\n'),
    ),
  ).toEqual({ branch: '', sha: '23d4330', dirty: false })

  expect(parseGitStatus(['# branch.oid (initial)', '# branch.head main', ''].join('\n'))).toEqual({
    branch: 'main',
    sha: '',
    dirty: false,
  })

  expect(
    parseGitStatus(['# branch.oid (initial)', '# branch.head main', '? README.md', ''].join('\n')),
  ).toEqual({ branch: 'main', sha: '', dirty: true })

  expect(parseGitStatus('')).toEqual({ branch: '', sha: '', dirty: false })
})

it('reads repo status with a single git status --porcelain=v2 --branch call', async () => {
  const { sys, ultimateRoot } = await systemWith(async () => ({
    stdout: [
      '# branch.oid 23d4330a84604c3fbdb0bb58b0fb0d5d1d9741e4',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +0 -0',
      '',
    ].join('\n'),
    stderr: '',
  }))
  try {
    expect(execMock).toHaveBeenCalledTimes(1)
    expect(execMock).toHaveBeenCalledWith('git', ['status', '--porcelain=v2', '--branch'], {
      cwd: ultimateRoot,
    })
    expect(sys.current().code).toEqual({
      ultimateRoot,
      branch: 'main',
      sha: '23d4330',
      dirty: false,
      coreStale: false,
    })
  } finally {
    await sys.close()
  }
})

it('returns empty git status when git fails', async () => {
  const { sys, ultimateRoot } = await systemWith(async () => {
    throw new Error('not a git repository')
  })
  try {
    expect(execMock).toHaveBeenCalledTimes(1)
    expect(sys.current().code).toEqual({
      ultimateRoot,
      branch: '',
      sha: '',
      dirty: false,
      coreStale: false,
    })
  } finally {
    await sys.close()
  }
})
