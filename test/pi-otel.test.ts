// Pi upstream: @earendil-works/pi-coding-agent@1.7.0 dist/core/model-runtime.js — the patched ModelRuntime observes requests, so pi.ai.request spans reach the harness telemetry. Drop with the patch when upstream observes them.
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import { afterAll, expect, it } from 'vitest'
import { context } from '../server/harness.ts'
import { fauxServer, linkDependencies, temp } from './helpers.ts'

type Recorded = {
  service: { name: string }
  spans: { name: string; parent?: string; attributes: Record<string, unknown> }[]
  closed: boolean
}
const recorded = () => (globalThis as { piOtel?: Recorded }).piOtel

const fakePiOtel = `
export async function startHostTelemetry(service) {
  const state = (globalThis.piOtel = { service, spans: [], closed: false })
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
afterAll(() => writeFile(settingsFile, '{}\n'))

it("exports Pi Durable and Pi AI spans through the configured pi-otel package's host entry", async () => {
  const pkg = await temp('ultimate-pi-otel-')
  await writeFile(
    join(pkg, 'package.json'),
    JSON.stringify({ name: 'pi-otel', exports: { './host': './src/host.ts' } }),
  )
  await mkdir(join(pkg, 'src'))
  await writeFile(join(pkg, 'src/host.ts'), fakePiOtel)
  await writeFile(settingsFile, JSON.stringify({ packages: [pkg] }))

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
