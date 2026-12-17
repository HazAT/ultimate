import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { ModelRuntime, ProjectTrustStore } from '@earendil-works/pi-coding-agent'
import { expect, it } from 'vitest'
import { agentDefinitions, agentRoots, saveDefinition, saveOverlay } from '../lib/agents.ts'
import { git, isolatable, noCommit, noRepository } from '../lib/git.ts'
import { readJson, updateJson, writeJson } from '../lib/json-file.ts'
import { decisionRoot, readDecision } from '../lib/project-setup.ts'
import { readSettings, updateSettings } from '../lib/settings.ts'
import { shortTitle } from '../lib/title.ts'
import { temp } from './helpers.ts'

it('titles a long Markdown prompt by its first meaningful line, cut short', () => {
  const prompt = `## Goal\nDesign a redesign of @ultimate's conversation view (the "chat" mode of the transcript) so it reads as one conversation.\n\n${'More detail. '.repeat(500)}`
  const title = shortTitle(prompt)
  expect(title).toBe('Design a redesign of @ultimate\'s conversation view (the "ch…')
  expect(title.length).toBeLessThanOrEqual(60)
  expect(shortTitle('**Task:** find the callers')).toBe('Task: find the callers')
  expect(shortTitle('fork task')).toBe('fork task')
})

it('reports a looping agent symlink as one error and keeps discovering the rest', async () => {
  const root = await temp('ultimate-lib-')
  await mkdir(join(root, 'agents'))
  await writeFile(
    join(root, 'agents/good.md'),
    '---\nname: good\ndescription: Good helper\n---\nDo the work.\n',
  )
  await symlink('loop.md', join(root, 'agents/loop.md'))
  const resources = new Map<string, unknown>()
  const discovery = await agentDefinitions({
    ultimateRoot: root,
    projectRoot: root,
    userHome: root,
    modelRuntime: await ModelRuntime.create(),
    resource: <T>(key: string, create: () => T) =>
      (resources.get(key) ?? resources.set(key, create()).get(key)) as T,
  })
  expect(discovery.definitions.map((definition) => definition.name)).toEqual(['good'])
  expect(discovery.errors).toMatchObject([
    { name: 'loop', path: join(root, 'agents/loop.md'), error: expect.stringContaining('ELOOP') },
  ])
})

it.each(['same folder', 'symlinked project', 'symlinked home', 'symlinked agents folder'])(
  'treats a project sharing the user agent folder as user scope only (%s)',
  async (kind) => {
    const base = await realpath(await temp('ultimate-lib-'))
    const realHome = join(base, 'home')
    const other = join(base, 'other')
    await mkdir(join(realHome, '.ultimate/agents'), { recursive: true })
    await mkdir(join(other, '.ultimate'), { recursive: true })
    let userHome = realHome
    let projectRoot = realHome
    if (kind === 'symlinked project') {
      projectRoot = join(base, 'project-link')
      await symlink(realHome, projectRoot)
    }
    if (kind === 'symlinked home') {
      userHome = join(base, 'home-link')
      await symlink(realHome, userHome)
    }
    if (kind === 'symlinked agents folder') {
      projectRoot = other
      await symlink(join(realHome, '.ultimate/agents'), join(other, '.ultimate/agents'))
    }
    new ProjectTrustStore(join(userHome, '.ultimate')).set(await realpath(projectRoot), true)
    const ultimateRoot = join(base, 'ultimate')
    const userFolder = join(userHome, '.ultimate/agents')
    const overlay = join(userFolder, 'good-extra.md')
    await mkdir(join(ultimateRoot, 'agents'), { recursive: true })
    await writeFile(
      join(ultimateRoot, 'agents/good.md'),
      '---\nname: good\ndescription: Good helper\n---\nDo the work.\n',
    )
    await writeFile(overlay, '---\naddTools: []\nname: good\n---\nExtra.\n')
    const modelRuntime = await ModelRuntime.create()
    const roots = await agentRoots(ultimateRoot, projectRoot, userHome)
    expect(roots.filter((root) => root.path.endsWith('.ultimate/agents'))).toEqual([
      { source: 'user', path: userFolder },
    ])
    const { definitions } = await agentDefinitions({
      ultimateRoot,
      projectRoot,
      userHome,
      modelRuntime,
      resource: <T>(_key: string, create: () => T) => create(),
    })
    const good = definitions.find((definition) => definition.name === 'good')!
    expect(good.instructions.match(/Extra\./g)).toHaveLength(1)
    expect(good.overlays).toHaveLength(1)

    const form = { description: 'Better helper' }
    const before = await readFile(overlay, 'utf8')
    const shared = "This project's .ultimate/agents is ~/.ultimate/agents: save to user"
    await expect(
      saveOverlay(
        { ultimateRoot, projectRoot, userHome },
        modelRuntime,
        'project',
        'good',
        form,
        good.instructions,
      ),
    ).rejects.toThrow(shared)
    await expect(
      saveDefinition({ projectRoot, userHome }, modelRuntime, 'project', 'good', form, 'x'),
    ).rejects.toThrow(shared)
    expect(await readFile(overlay, 'utf8')).toBe(before)

    await saveOverlay(
      { ultimateRoot, projectRoot, userHome },
      modelRuntime,
      'user',
      'good',
      form,
      good.instructions,
    )
    const saved = await readFile(overlay, 'utf8')
    expect(saved).toContain('description: Better helper')
    expect(saved.match(/Extra\./g)).toHaveLength(1)
    expect(saved).not.toContain('User additions')
  },
)

it('rejects project saves when .ultimate is a symlink to the home one and agents does not exist yet', async () => {
  const base = await realpath(await temp('ultimate-lib-'))
  const userHome = join(base, 'home')
  const projectRoot = join(base, 'project')
  await mkdir(join(userHome, '.ultimate'), { recursive: true })
  await mkdir(projectRoot)
  await symlink(join(userHome, '.ultimate'), join(projectRoot, '.ultimate'))
  new ProjectTrustStore(join(userHome, '.ultimate')).set(projectRoot, true)
  const ultimateRoot = join(base, 'ultimate')
  await mkdir(ultimateRoot)
  const roots = await agentRoots(ultimateRoot, projectRoot, userHome)
  expect(roots.map((root) => root.source)).not.toContain('project')
  await expect(
    saveDefinition(
      { projectRoot, userHome },
      await ModelRuntime.create(),
      'project',
      'fresh',
      { description: 'Fresh helper' },
      'Do the work.',
    ),
  ).rejects.toThrow("This project's .ultimate/agents is ~/.ultimate/agents: save to user")
  expect(await readdir(join(userHome, '.ultimate'))).not.toContain('agents')
})

it('reads a missing JSON file as the fallback and rejects unreadable JSON', async () => {
  const dir = await temp('ultimate-lib-')
  expect(await readJson(join(dir, 'missing.json'), { ports: {} })).toEqual({ ports: {} })
  await writeFile(join(dir, 'broken.json'), '{')
  await expect(readJson(join(dir, 'broken.json'), {})).rejects.toThrow(SyntaxError)
})

it('writes two-space JSON with a trailing newline into new folders and leaves no temporary file', async () => {
  const dir = await temp('ultimate-lib-')
  const path = join(dir, 'nested/settings.json')
  await writeJson(path, { a: 1 })
  await writeJson(path, { b: [true] })
  expect(await readFile(path, 'utf8')).toBe('{\n  "b": [\n    true\n  ]\n}\n')
  expect(await readdir(join(dir, 'nested'))).toEqual(['settings.json'])
})

it('writes through a symlinked file to its target and keeps the link', async () => {
  const dir = await temp('ultimate-lib-')
  await mkdir(join(dir, 'repo'))
  await writeFile(join(dir, 'repo/settings.json'), '{}\n')
  await symlink('repo/settings.json', join(dir, 'settings.json'))
  await writeJson(join(dir, 'settings.json'), { a: 1 })
  expect((await lstat(join(dir, 'settings.json'))).isSymbolicLink()).toBe(true)
  expect(await readlink(join(dir, 'settings.json'))).toBe('repo/settings.json')
  expect(await readFile(join(dir, 'repo/settings.json'), 'utf8')).toBe('{\n  "a": 1\n}\n')
  expect(await readdir(join(dir, 'repo'))).toEqual(['settings.json'])
})

const readCounter = (file: string) => readJson<{ count: number }>(file, { count: 0 })

it('serialises concurrent updates of one file, and a failed update does not block later ones', async () => {
  const dir = await temp('ultimate-lib-')
  const path = join(dir, 'counter.json')
  const increment = () =>
    updateJson(path, readCounter, (value) => {
      value.count++
    })
  const failing = updateJson(path, readCounter, () => {
    throw new Error('refused')
  })
  await Promise.all([
    ...Array.from({ length: 10 }, increment),
    expect(failing).rejects.toThrow('refused'),
    ...Array.from({ length: 10 }, increment),
  ])
  expect(await readCounter(path)).toEqual({ count: 20 })
})

it('keeps other settings keys and refuses a settings file that is not an object', async () => {
  const dir = await temp('ultimate-lib-')
  const path = join(dir, 'settings.json')
  expect(await readSettings(path)).toEqual({})
  await writeJson(path, { keep: 'me' })
  await updateSettings(path, (value) => {
    value.added = true
  })
  expect(await readSettings(path)).toEqual({ keep: 'me', added: true })
  await writeFile(path, '[]')
  await expect(readSettings(path)).rejects.toThrow('Settings must be a JSON object')
  await expect(updateSettings(path, () => {})).rejects.toThrow('Settings must be a JSON object')
})

it('trims git output, reports a failed command with its stderr and explains why a folder is not isolatable', async () => {
  const dir = await temp('ultimate-lib-')
  await expect(git(dir, 'rev-parse', '--show-toplevel')).rejects.toThrow(
    /Command failed: git rev-parse --show-toplevel\n.*not a git repository/,
  )
  expect(await isolatable(dir)).toEqual({ reason: noRepository })
  const repo = join(dir, 'repo')
  await mkdir(repo)
  await git(repo, 'init', '-q', '-b', 'main')
  expect(await isolatable(repo)).toEqual({ reason: noCommit })
  expect(await git({ cwd: repo, timeout: 0 }, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
  await git(repo, 'config', 'alias.hold', `!mkfifo held && read release < held`)
  await expect(git({ cwd: repo, timeout: 1 }, 'hold')).rejects.toThrow(
    `git hold timed out after 0.001 s in ${repo}`,
  )
})

it('reads a project trust decision while a killed process still holds the trust lock', async () => {
  const userHome = await temp('ultimate-trust-')
  const projectRoot = await realpath(await temp('ultimate-project-'))
  new ProjectTrustStore(join(userHome, '.ultimate')).set(projectRoot, true)
  await mkdir(join(userHome, '.ultimate/trust.json.lock'))
  expect(readDecision(projectRoot, userHome)).toEqual({ decision: true })
})

it('reports a malformed trust store instead of reading a decision from it', async () => {
  const userHome = await temp('ultimate-trust-')
  const projectRoot = await realpath(await temp('ultimate-project-'))
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/trust.json'),
    JSON.stringify({ [projectRoot]: true, '/other': 'yes' }),
  )
  expect(readDecision(projectRoot, userHome)).toEqual({
    decision: null,
    error: expect.stringContaining('must be true, false, or null'),
  })
})

it('owns the decision itself when its .git file is not a Git link', async () => {
  const root = await realpath(await temp())
  await writeFile(
    join(root, '.git'),
    'worldtree: /home/me/world/.worldtree/state/scoped/6/ws.sock\nworkspace: 6\n',
  )
  expect(decisionRoot(root)).toBe(root)
  expect(readDecision(root, await temp())).toEqual({ decision: null })
})
