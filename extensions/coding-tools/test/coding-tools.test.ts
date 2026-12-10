import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { createBashTool } from '@earendil-works/pi-durable/tools'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { createNodePhotonImages } from '@earendil-works/pi-durable/images/node'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import type { ToolExecutionApi } from '@earendil-works/pi-durable'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { afterEach, expect, it, vi } from 'vitest'
import codingTools from '../server.ts'
import { skillHints } from '../skill-hints.ts'
import { context } from '../../../server/harness.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { projectSkills } from '../../../server/skills.ts'
import { settled } from '../../../lib/errors.shared.ts'
import { temp, until } from '../../../test/helpers.ts'

afterEach(() => vi.unstubAllEnvs())

const inertHost = {
  home: '',
  userHome: '/home/someone',
  harness: undefined as never,
  images: undefined as never,
  need: (() => ({})) as ExtensionHost['need'],
  notice: () => {},
  skills: () => [],
  onOpen: () => {},
  react: () => {},
}

it('uses a 600-second default tripwire and names background: true on every timeout', async () => {
  vi.stubEnv('ULTIMATE_BASH_TIMEOUT', undefined)
  const execute = vi
    .fn<ReturnType<typeof createBashTool>['execute']>()
    .mockRejectedValue(new Error('Command timed out after 600 seconds'))
  const wrapper = codingTools({
    ...inertHost,
    emit: vi.fn<ExtensionHost['emit']>() as ExtensionHost['emit'],
  }).wraps!.find((wrap) => wrap.kind === 'tool' && wrap.tool === 'bash')!
  if (wrapper.kind !== 'tool') throw new Error('Missing bash wrapper')
  const bash = wrapper.wrap({ ...createBashTool(), execute })
  const api = {} as ToolExecutionApi
  await expect(bash.execute({ command: 'sleep' }, api, context)).rejects.toThrow(
    /^Tripwire: bash ran past the 600 s default limit and was stopped\. .*`background: true`/,
  )
  expect(execute.mock.calls[0][0]).toEqual({ command: 'sleep', timeout: 600 })
  // Agents raised timeout and ran into it again instead of backgrounding a test suite or a server.
  await expect(bash.execute({ command: 'sleep', timeout: 1200 }, api, context)).rejects.toThrow(
    /^Command timed out after 600 seconds\. .*`background: true`/,
  )
  expect(execute.mock.calls[1][0]).toEqual({ command: 'sleep', timeout: 1200 })
  vi.stubEnv('ULTIMATE_BASH_TIMEOUT', '42')
  await expect(bash.execute({ command: 'sleep' }, api, context)).rejects.toThrow(
    'the 42 s default limit',
  )
  expect(execute.mock.calls[2][0]).toEqual({ command: 'sleep', timeout: 42 })
})

/** A grey 8-bit grayscale PNG of `width`x`height`. */
function png(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth; colour type 0 (grayscale), default compression, filter and interlace
  const rows = Buffer.alloc((width + 1) * height, 128)
  for (let row = 0; row < height; row++) rows[row * (width + 1)] = 0 // filter: none
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

it('refuses the secret store however the path is written', async () => {
  const read = codingTools({
    ...inertHost,
    userHome: '/home/someone',
    emit: vi.fn<ExtensionHost['emit']>() as ExtensionHost['emit'],
  }).tools!.find((tool) => tool.name === 'read')!
  const api = {
    env: new NodeExecutionEnv({ cwd: '/home/someone/.ultimate' }),
  } as unknown as ToolExecutionApi
  for (const path of [
    '@secrets.json',
    './secrets.json',
    'file:///home/someone/.ultimate/secrets.json',
  ])
    await expect(read.execute({ path }, api, context)).rejects.toThrow('Secrets panel')
})

it('answers a URL with the tool that fetches it, not a missing file', async () => {
  const read = codingTools({
    ...inertHost,
    userHome: '/home/someone',
    emit: vi.fn<ExtensionHost['emit']>() as ExtensionHost['emit'],
  }).tools!.find((tool) => tool.name === 'read')!
  const api = { env: new NodeExecutionEnv({ cwd: '/home/someone' }) } as unknown as ToolExecutionApi
  await expect(read.execute({ path: 'https://example.com/doc.md' }, api, context)).rejects.toThrow(
    'https://example.com/doc.md is a URL: read opens local files only. Fetch it with web_fetch',
  )
})

it('reads a file that a parallel edit is writing only once the edit is done', async () => {
  const cwd = await temp('ultimate-read-during-edit-')
  const file = join(cwd, 'styles.css')
  await writeFile(file, Array.from({ length: 2000 }, (_, i) => `line ${i + 1}`).join('\n'))
  let release!: () => void
  const written = new Promise<void>((resolve) => (release = resolve))
  let truncated = false
  class TruncateFirstEnv extends NodeExecutionEnv {
    override async writeFile(path: string, content: string, writeContext: typeof context) {
      await writeFile(path, '')
      truncated = true
      await written
      return super.writeFile(path, content, writeContext)
    }
  }
  const tools = codingTools({
    ...inertHost,
    emit: vi.fn<ExtensionHost['emit']>() as ExtensionHost['emit'],
  }).tools!
  const api = { env: new TruncateFirstEnv({ cwd }) } as unknown as ToolExecutionApi
  const edit = tools
    .find((tool) => tool.name === 'edit')!
    .execute(
      { path: 'styles.css', edits: [{ oldText: 'line 1\n', newText: 'line one\n' }] },
      api,
      context,
    )
  await until(() => truncated)
  const read = tools
    .find((tool) => tool.name === 'read')!
    .execute({ path: 'styles.css', offset: 1500, limit: 1 }, api, context)
  const turns = async () => {
    for (let turn = 0; turn < 100; turn++) await new Promise(setImmediate)
  }
  await Promise.race([settled(read), turns()])
  release()
  await edit
  expect(JSON.stringify((await read).output)).toContain('line 1500')
})

it('reads an image past the 2000 px limit shrunk to fit, keeping its aspect ratio', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ultimate-read-'))
  try {
    await writeFile(join(dir, 'wide.png'), png(3000, 30))
    const read = codingTools({
      ...inertHost,
      images: await createNodePhotonImages({ worker: false }),
      emit: vi.fn<ExtensionHost['emit']>() as ExtensionHost['emit'],
    }).tools!.find((tool) => tool.name === 'read')!
    const api = {
      env: new NodeExecutionEnv({ cwd: dir }),
      agent: async () => ({}),
    } as unknown as ToolExecutionApi
    const result = await read.execute({ path: 'wide.png' }, api, context)
    expect(result.isError).toBeFalsy()
    expect(result.output).toEqual([
      expect.objectContaining({ type: 'image', mimeType: 'image/png' }),
    ])
    expect(result.diagnostics?.[0].message).toContain(
      'Resized from 3000x30 to 2000x20. Multiply coordinates by 1.50',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('hints once per conversation about Solid files and new extension folders unless the skill was read', async () => {
  const cwd = await temp('ultimate-skill-hints-')
  const skillPath = (name: string) => join(cwd, 'skills', name, 'SKILL.md')
  for (const name of ['solid-ui', 'write-extension']) {
    const path = skillPath(name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, `---\nname: ${name}\ndescription: Test skill\n---\nRead the rules.`)
  }
  await mkdir(join(cwd, 'extensions/existing'), { recursive: true })
  await writeFile(join(cwd, 'extensions/existing/server.ts'), 'original')
  const registry = createRegistry()
  const models = createModels()
  const faux = fauxProvider()
  const skills: ExtensionHost['skills'] = (dir) =>
    projectSkills({ ultimateRoot: cwd, projectRoot: cwd, userHome: cwd }, dir).skills
  const env = new NodeExecutionEnv({ cwd })
  models.setProvider(faux.provider)
  registry.install(
    codingTools({
      ...inertHost,
      emit: vi.fn<ExtensionHost['emit']>() as ExtensionHost['emit'],
      skills,
    }),
  )
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models,
      registry,
      env: () => env,
    },
    context,
  )
  try {
    const agent = { model: { provider: 'faux', modelId: 'faux-1' } }
    const root = await harness.root(context, { agent })
    const reader = await harness.createConversation(
      { ownership: { kind: 'ownerless' }, agent },
      context,
    )
    harness.resume()
    const run = async (conversation: typeof root, ...args: Parameters<typeof fauxToolCall>) => {
      faux.setResponses([
        fauxAssistantMessage(fauxToolCall(...args), { stopReason: 'toolUse' }),
        fauxAssistantMessage('Done'),
      ])
      const receipt = await conversation.submit({ type: 'input', content: 'Run the tool' }, context)
      await receipt.wait(context)
      const latest = (await conversation.entries({}, 8, undefined, context)).items
        .flatMap((entry) => entry.model ?? [])
        .find((message) => message.role === 'toolResult')
      expect(latest?.isError).toBe(false)
      return latest?.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n')
    }
    const write = (conversation: typeof root, path: string) =>
      run(conversation, 'write', { path, content: 'example' })
    const successfulShell = (conversation: typeof root, command: string) =>
      skillHints(skills).bash(
        command,
        {
          conversationId: conversation.id,
          env,
          commit: harness.commit.bind(harness),
          snapshot: harness.snapshot.bind(harness),
        },
        context,
      )

    await successfulShell(root, 'false && cat skills/solid-ui/SKILL.md; true')
    expect(await write(root, 'first.solid.tsx')).toContain(
      `Before going on, read ${skillPath('solid-ui')}:`,
    )
    expect(await write(root, 'second.solid.tsx')).not.toContain('Before going on')
    expect(await run(reader, 'read', { path: 'skills/solid-ui/SKILL.md' })).toContain(
      'Read the rules.',
    )
    expect(await write(reader, 'already-read.solid.tsx')).not.toContain('Before going on')
    expect(
      await run(root, 'edit', {
        path: 'extensions/existing/server.ts',
        edits: [{ oldText: 'original', newText: 'edited' }],
      }),
    ).not.toContain('Before going on')
    expect(await write(root, '.ultimate/extensions/new/server.ts')).toContain(
      `Before going on, read ${skillPath('write-extension')}:`,
    )
    await successfulShell(reader, "cd skills/write-extension && sed -n '1,2p' SKILL.md")
    expect(await write(reader, '.ultimate/extensions/another/server.ts')).not.toContain(
      'Before going on',
    )
  } finally {
    await harness.close(context)
  }
})
