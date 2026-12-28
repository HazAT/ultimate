import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { discoverClaudeModels, useSpawn } from '@earendil-works/pi-claude-code/src/claude-cli.ts'
import { modelFromDiscovery } from '@earendil-works/pi-claude-code/src/model-catalog.ts'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { removeTemp, temp, until } from '../../../test/helpers.ts'
import claudeCode from '../server.ts'

// Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/claude-cli.ts — childExit() settles for a child that already
// exited (f697510). Discovery reads stdout to its end before awaiting the exit; when 'exit' came first (about 1 in 100
// launches through the process helper) it hung. Drop with the matching pnpm patch when upstream fixes this.
type Spawn = Parameters<typeof useSpawn>[0]

function claudeChild() {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const child = Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    stderr: new PassThrough(),
    // Never a real number: the provider ends a process with process.kill(-pid), and -1 is every process of the user
    // (it ended a desktop session from the neighbouring test, #562356).
    pid: undefined,
    exitCode: null as number | null,
    signalCode: null,
  })
  return { stdin, stdout, child }
}

function fakeClaude() {
  const { stdin, stdout, child } = claudeChild()
  const spawned: { env?: NodeJS.ProcessEnv }[] = []
  useSpawn(((_command: string, _args: string[], options: { env?: NodeJS.ProcessEnv }) => {
    spawned.push(options)
    return child
  }) as unknown as Spawn)
  return { stdin, stdout, child, spawned }
}

const env = {
  // Any executable passes the lookup; the injected spawn never starts it. Blank auth overrides a shell may set,
  // which discovery refuses.
  PI_CLAUDE_CODE_COMMAND: process.execPath,
  ANTHROPIC_API_KEY: '',
  ANTHROPIC_AUTH_TOKEN: '',
  ANTHROPIC_BASE_URL: '',
}

// #542940: with either switch, Claude Code 2.1.321 answered from its built-in list (Fable 5.1) instead of the
// account's catalog (Fable 5.2), so the picker never offered the new model.
it('asks Claude Code for the account catalog, not its built-in list', async () => {
  const { stdin, stdout, child, spawned } = fakeClaude()
  const discovery = discoverClaudeModels({
    ...env,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
  })
  await until(() => stdin.readableLength > 0)
  expect(spawned[0].env).not.toHaveProperty('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC')
  expect(spawned[0].env).not.toHaveProperty('DISABLE_TELEMETRY')
  // Exit without a catalog so discovery settles and never signals the fake pid.
  child.exitCode = 0
  child.emit('exit', 0, null)
  stdout.end()
  await expect(discovery).rejects.toThrow(/no selectable models/)
})

// #544597: Fable 5.2, newer than Pi's built-in list, fell back to 200k / 64k; Claude Code reports 1M / 128k for it.
it('gives a model newer than the built-in list its family limits', () => {
  const fable = modelFromDiscovery({
    value: 'fable',
    resolvedModel: 'claude-fable-5-2',
    displayName: 'Fable 5.2',
    description: 'For your toughest challenges',
  })
  expect([fable.contextWindow, fable.maxTokens]).toEqual([1_000_000, 128_000])
})

it('settles model discovery when Claude Code exits before its output ends', async () => {
  const { stdin, stdout, child } = fakeClaude()
  let settled = false
  const discovery = discoverClaudeModels(env).finally(() => (settled = true))
  await until(() => stdin.readableLength > 0)
  const [initialize] = String(stdin.read()).split('\n')
  const requestId = JSON.parse(initialize).request_id as string

  child.exitCode = 0
  child.emit('exit', 0, null)
  stdout.end(
    `${JSON.stringify({
      type: 'control_response',
      response: {
        request_id: requestId,
        subtype: 'success',
        response: { models: [{ value: 'default', displayName: 'Default', description: 'd' }] },
      },
    })}\n`,
  )

  await until(() => settled, 2000)
  await expect(discovery).resolves.toEqual([
    { value: 'default', displayName: 'Default', description: 'd' },
  ])
})

it('lists the upgraded CLI catalog on the next availability check', async () => {
  const home = await temp()
  const command = join(home, 'claude')
  const install = async (version: string) => {
    const replacement = join(home, version)
    await writeFile(replacement, version, { mode: 0o755 })
    await rename(replacement, command)
  }
  const opened = new AsyncDisposableStack()
  try {
    for (const [name, value] of Object.entries({ ...env, PI_CLAUDE_CODE_COMMAND: command }))
      vi.stubEnv(name, value)
    await install('2.1.337')
    const runtime = await ModelRuntime.create({
      authPath: join(home, 'auth.json'),
      modelsPath: null,
      refreshOnCreate: false,
    })
    let open: (() => Promise<void>) | undefined
    claudeCode({
      resource: (_key, create) => create(),
      onOpen: (callback) => (open = () => callback(opened)),
      onClose: () => {},
      want: () => undefined,
      notice: (message) => {
        throw new Error(message)
      },
      modelRuntime: runtime,
    } as Pick<
      ExtensionHost,
      'resource' | 'onOpen' | 'onClose' | 'want' | 'notice' | 'modelRuntime'
    > as ExtensionHost)
    const probes: string[] = []
    useSpawn(((file: string, args: string[]) => {
      const { stdin, stdout, child } = claudeChild()
      const finish = (payload: unknown) => {
        stdout.once('end', () => {
          child.exitCode = 0
          child.emit('exit', 0, null)
        })
        child.stderr.end()
        stdout.end(`${JSON.stringify(payload)}\n`)
      }
      if (args[0] === 'auth') finish({ loggedIn: true, subscriptionType: 'max' })
      else {
        const version = readFileSync(file, 'utf8')
        probes.push(version)
        const id = version === '2.1.337' ? 'claude-opus-5-5' : 'claude-opus-5-6'
        stdin.once('data', (chunk: Buffer) => {
          const { request_id } = JSON.parse(chunk.toString()) as { request_id: string }
          finish({
            type: 'control_response',
            response: {
              request_id,
              subtype: 'success',
              response: {
                models: [{ value: 'opus', resolvedModel: id, displayName: id, description: '' }],
              },
            },
          })
        })
      }
      return child
    }) as unknown as Spawn)
    await open?.()
    const available = async () =>
      (await runtime.getAvailable())
        .filter((model) => model.provider === 'claude-code')
        .map((model) => model.id)
    await until(() => probes.length > 0)
    expect(await available()).toEqual(['claude-opus-5-5'])
    await install('2.1.354')
    expect(await available()).toEqual(['claude-opus-5-6'])
    expect(await available()).toEqual(['claude-opus-5-6'])
    expect(probes).toEqual(['2.1.337', '2.1.354'])
  } finally {
    await opened.disposeAsync()
    vi.unstubAllEnvs()
    await removeTemp(home)
  }
})
