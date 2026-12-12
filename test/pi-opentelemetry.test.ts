// Pi upstream: @earendil-works/pi-coding-agent@1.10.0 dist/core/model-runtime.js — the patched ModelRuntime observes requests, so pi.ai.request spans reach the harness telemetry. Drop with the patch when upstream observes them.
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { getAgentDir } from '@earendil-works/pi-coding-agent'
import { join, resolve } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import { afterAll, expect, it } from 'vitest'
import { context } from '../server/harness.ts'
import { startPiOpenTelemetry } from '../server/pi-opentelemetry.ts'
import { fauxServer, linkDependencies, temp } from './helpers.ts'

type Recorded = {
  service: { name: string }
  spans: { name: string; parent?: string; attributes: Record<string, unknown> }[]
  closed: boolean
}
const recorded = () => (globalThis as { piOpenTelemetry?: Recorded }).piOpenTelemetry

const fakePiOpenTelemetry = `
export async function startHostTelemetry(service) {
  const state = (globalThis.piOpenTelemetry = { service, spans: [], closed: false })
  const run = (parent, options, callback) => {
    const record = { name: options.name, parent, attributes: { ...options.attributes } }
    state.spans.push(record)
    const span = {
      startSpan: (child, cb) => run(options.name, child, cb),
      setAttributes: (attrs) => Object.assign(record.attributes, attrs),
      addEvent() {},
      addLink() {},
      setStatus() {},
    }
    return Promise.resolve().then(() => callback(span))
  }
  return {
    context: { startSpan: (options, callback) => run(undefined, options, callback) },
    close: async () => {
      state.closed = true
    },
  }
}
`

const settingsFile = join(process.env.PI_CODING_AGENT_DIR!, 'settings.json')
const piUserScopeGitClone = join(getAgentDir(), 'git/github.com/akshatagarwl/pi-opentelemetry')
const gitSource = 'git:github.com/akshatagarwl/pi-opentelemetry'
afterAll(async () => {
  await writeFile(settingsFile, '{}\n')
  await rm(piUserScopeGitClone, { recursive: true, force: true })
})

const fakePackage = async (root: string, exports: Record<string, string>) => {
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'pi-opentelemetry', exports }))
  await writeFile(join(root, 'host.js'), fakePiOpenTelemetry)
}

const configured = async (packages: string[]) => {
  await writeFile(settingsFile, JSON.stringify({ packages }))
  return temp()
}

it('is off without a configured pi-opentelemetry', async () => {
  expect(await startPiOpenTelemetry(await configured([]))).toBeUndefined()
})

it('ignores a pi-opentelemetry configured by the project', async () => {
  const pkg = await temp('ultimate-pi-opentelemetry-')
  await fakePackage(pkg, { './host': './host.js' })
  const cwd = await configured([])
  await mkdir(join(cwd, '.pi'))
  await writeFile(join(cwd, '.pi/settings.json'), JSON.stringify({ packages: [pkg] }))
  expect(await startPiOpenTelemetry(cwd)).toBeUndefined()
})

it('reports a configured npm pi-opentelemetry that is not installed', async () => {
  await expect(
    startPiOpenTelemetry(await configured(['npm:pi-opentelemetry@1.0.0'])),
  ).rejects.toThrow('run pi install npm:pi-opentelemetry@1.0.0')
})

it('reports a pi-opentelemetry without a ./host export', async () => {
  const pkg = await temp('ultimate-pi-opentelemetry-')
  await fakePackage(pkg, { './adapter': './host.js' })
  await expect(startPiOpenTelemetry(await configured([pkg]))).rejects.toThrow(/host/)
})

it("exports Pi Durable and Pi AI spans through a git-installed pi-opentelemetry's host entry", async () => {
  await fakePackage(piUserScopeGitClone, { './host': './host.js' })
  await writeFile(settingsFile, JSON.stringify({ packages: [gitSource] }))

  const root = await temp('ultimate-otel-root-')
  await linkDependencies(root)
  await mkdir(join(root, 'web'))
  await writeFile(
    join(root, 'vite.config.ts'),
    "export default { root: 'web', optimizeDeps: { noDiscovery: true }, server: { watch: { useFsEvents: false, usePolling: false } } }",
  )
  await mkdir(join(root, 'extensions'))
  await symlink(resolve('extensions/secrets'), join(root, 'extensions/secrets'))
  const home = await temp()
  const server = await fauxServer({ ultimateRoot: root, home, userHome: home })
  server.host.faux!.setResponses([fauxAssistantMessage('done')])
  await server.root.submit({ type: 'input', content: 'hello' }, context)
  await server.harness.waitForIdle(context)
  await server.close()

  const state = recorded()!
  expect(state.service.name).toBe('ultimate')
  const names = state.spans.map((span) => span.name)
  expect(names).toContain('pi.durable.submit')
  const request = state.spans.find((span) => span.name === 'pi.ai.request')
  expect(request?.attributes).toMatchObject({ provider: 'faux', stop: 'stop' })
  expect(request?.parent).toBeDefined()
  expect(state.closed).toBe(true)
})
