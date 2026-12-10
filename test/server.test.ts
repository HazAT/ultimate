import { request } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve as resolvePath } from 'node:path'
import { applyImmutable } from '@earendil-works/chord/delta'
import type { Op } from '@earendil-works/chord/delta'
import type { ConversationId, ConversationView } from '@earendil-works/pi-durable'
import { InboxDoc, LiveDoc } from '@earendil-works/pi-durable'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import { describe, expect, it, vi } from 'vitest'
import {
  fauxServer as createServer,
  prepareFauxServer as prepareServer,
  until,
  post,
  attach,
  held,
} from './helpers.ts'
import { context } from '../server/harness.ts'
import { UiState } from '../shared/ui-state.ts'
import { Metadata } from '../server/metadata.ts'
import type { ServerEvents } from '../shared/protocol.ts'
import { Logins } from '../extensions/models/server.ts'
import { fixture, orderedSource, servers } from './server-fixture.ts'
import { eventHost, notices } from './helpers.ts'
import { writeSecret } from '../extensions/secrets/store.ts'
import { UserInputEvent } from '../shared/events.ts'

describe('server', () => {
  it('tells each page whose view it shows, and tells open pages again when the extension naming viewers goes', async () => {
    const { server } = await fixture(false, {
      viewers: `import { defineExtension } from '@earendil-works/pi-durable'

let remove
export default host => {
  remove = host.viewers.identify((device) => device.device.replace(' ', '-'))
  return defineExtension({ name: 'viewers' })
}
export const actions = { stop: async () => { remove(); return true } }`,
    })
    const stream = await attach(server, { view: false })
    try {
      const viewers = () =>
        stream.events.filter((event) => event.name === 'viewer').map((event) => event.data)
      await until(() => viewers().length === 1)
      expect(stream.events.map((event) => event.name).slice(0, 4)).toEqual([
        'stream',
        'viewer',
        'pages',
        'system',
      ])
      expect(viewers()).toEqual([{ viewer: 'desktop-other' }])
      await post(server, '/api/extensions/viewers/actions/stop', { args: null })
      await until(() => viewers().length === 2)
      expect(viewers()[1]).toEqual({})
    } finally {
      await stream.close()
    }
  })
  it('lists the pages people announced, with whose view each shows, until their stream closes', async () => {
    const { server } = await fixture(false, {
      viewers: `import { defineExtension } from '@earendil-works/pi-durable'
export default host => {
  host.viewers.identify(() => 'guest')
  return defineExtension({ name: 'viewers' })
}`,
    })
    const watcher = await attach(server, { view: false })
    const guest = await attach(server, { view: false })
    try {
      const pages = () =>
        watcher.events.findLast((event) => event.name === 'pages')?.data as ServerEvents['pages']
      const announce = async (page: typeof guest, visible: boolean) => {
        const { id } = page.events.find((event) => event.name === 'stream')!.data as { id: string }
        const response = await post(server, `/api/events/${id}/presence`, { visible })
        expect(response).toEqual({ status: 200, data: { ok: true } })
      }
      await until(() => pages() !== undefined)
      expect(pages()).toEqual([])
      await announce(guest, true)
      await until(() => pages().length === 1)
      expect(pages()).toEqual([{ viewer: 'guest', device: 'desktop other', visible: true }])
      await announce(guest, false)
      await until(() => !pages()[0]?.visible)
      await guest.close()
      await until(() => pages().length === 0)
    } finally {
      await Promise.all([watcher.close(), guest.close()])
    }
  })
  it('admits registered identities for API, SSE, actions and assets, then revokes on disposal and unload', async () => {
    const origin = 'https://rog.example.ts.net:5799'
    const { server, options } = await fixture(false, {
      access: `import { defineExtension } from '@earendil-works/pi-durable'

let remove
export default host => {
  remove = host.access.allow({ origin: '${origin}', verify: async ({ headers }) => headers['tailscale-user-login'] === 'owner' ? { login: 'owner' } : undefined })
  return defineExtension({ name: 'access' })
}
export const actions = { ping: async () => 'pong', revoke: async () => { remove(); return true } }`,
    })
    const wire = (
      path: string,
      login: string | null = 'owner',
      extra: Record<string, string> = {},
      method = 'GET',
    ) =>
      new Promise<number>((resolve, reject) => {
        const req = request(
          server.url + path,
          {
            method,
            headers: {
              host: new URL(origin).host,
              origin,
              ...(login ? { 'tailscale-user-login': login } : {}),
              ...extra,
            },
          },
          (response) => {
            resolve(response.statusCode!)
            response.destroy()
          },
        )
        req.on('error', reject)
        req.end(method === 'POST' ? '{"args":null}' : undefined)
      })
    for (const path of ['/', '/api/models', '/api/events', '/api/extensions/access/actions/ping']) {
      const method = path.includes('actions') ? 'POST' : 'GET'
      expect(await wire(path, 'owner', {}, method)).toBe(200)
      expect(await wire(path, 'other', {}, method)).toBe(403)
      expect(await wire(path, null, {}, method)).toBe(403)
    }
    expect(await wire('/api/models', 'owner', { host: 'unknown.example:5799' })).toBe(403)
    expect(await wire('/api/models', 'owner', { origin: 'https://evil.example' })).toBe(403)
    const policy = async () => {
      const response = await fetch(server.url)
      expect(response.status).toBe(200)
      await response.text()
      return response.headers.get('Content-Security-Policy')
    }
    const loopback =
      "frame-ancestors 'self' http://127.0.0.1:* http://localhost:* http://*.localhost:*"
    expect(await policy()).toBe(`${loopback} https://rog.example.ts.net:*`)
    expect(
      await wire(
        '/api/extensions/access/actions/ping',
        'owner',
        { origin: '', 'sec-fetch-site': 'cross-site' },
        'POST',
      ),
    ).toBe(403)
    expect(
      await wire(
        '/api/extensions/access/actions/ping',
        'owner',
        { origin: '', 'sec-fetch-site': 'same-origin' },
        'POST',
      ),
    ).toBe(200)
    // An action call without `args` runs with empty args.
    expect(
      await (
        await fetch(server.url + '/api/extensions/access/actions/ping', {
          method: 'POST',
          headers: { origin: server.url },
          body: '{}',
        })
      ).json(),
    ).toEqual({ result: 'pong', rev: expect.any(Number) })
    for (const forwarded of ['x-forwarded-for', 'x-forwarded-host', 'forwarded']) {
      for (const login of [null, 'other', 'owner']) {
        for (const originHeader of ['', server.url]) {
          const headers = { host: new URL(server.url).host, origin: originHeader, [forwarded]: '' }
          for (const path of ['/api/models', '/', '/api/extensions/access/actions/ping'])
            expect(
              await wire(path, login, headers, path.includes('actions') ? 'POST' : 'GET'),
            ).toBe(403)
        }
      }
    }
    for (const site of ['cross-site', 'same-site']) {
      const navigation = {
        origin: '',
        'sec-fetch-site': site,
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      }
      // A link may open only the UI root, with or without a query or exact Origin.
      expect(await wire('/', 'owner', navigation)).toBe(200)
      expect(await wire('/?conversation=1', 'owner', { ...navigation, origin })).toBe(200)
      expect(await wire('/', 'other', navigation)).toBe(403)
      expect(await wire('/', 'owner', { ...navigation, origin: 'https://evil.example' })).toBe(403)
      expect(await wire('/', 'owner', navigation, 'POST')).toBe(403)
      expect(await wire('/', 'owner', { origin: '', 'sec-fetch-site': site })).toBe(403)
      // Navigation metadata cannot turn API, SSE, assets or other paths into documents.
      for (const path of ['/api/models', '/api/events', '/assets/index.js', '/other'])
        expect(await wire(path, 'owner', navigation)).toBe(403)
      expect(await wire('/api/extensions/access/actions/ping', 'owner', navigation, 'POST')).toBe(
        403,
      )
    }
    expect(await wire('/api/models', 'owner', { 'sec-fetch-site': 'none' })).toBe(200)
    await until(() => server.system.current().access.origins.includes(origin))
    expect(await wire('/api/extensions/access/actions/revoke', 'owner', {}, 'POST')).toBe(200)
    expect(await policy()).toBe(loopback)
    expect(await wire('/api/models')).toBe(403)
    for (const site of ['cross-site', 'same-site'])
      expect(
        await wire('/?conversation=1', 'owner', {
          'sec-fetch-site': site,
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
        }),
      ).toBe(403)
    // Reload the facet to create a new registration, then disable it.
    await writeFile(
      join(options.ultimateRoot, 'extensions/access/server.ts'),
      (await readFile(join(options.ultimateRoot, 'extensions/access/server.ts'), 'utf8')) + '\n',
    )
    await until(async () => (await wire('/api/models')) === 200)
    await writeFile(
      join(options.ultimateRoot, '.ultimate/settings.json'),
      '{"extensions":{"disable":["access"]}}',
    )
    await until(async () => (await wire('/api/models')) === 403)
  })
  it('revokes a deferred verifier in flight', async () => {
    const { server } = await fixture(false, {
      deferred: `import { defineExtension } from '@earendil-works/pi-durable'

let host, remove, resolve
export default h => { host=h; return defineExtension({ name: 'deferred' }) }
export const actions = {
arm: async () => { resolve=undefined; remove=host.access.allow({ origin:'https://remote.example:5799', verify: () => new Promise(r => { resolve=r }) }); return true },
waiting: async () => Boolean(resolve),
finish: async () => { remove(); resolve({login:'owner'}); return true }
}`,
    })
    await post(server, '/api/extensions/deferred/actions/arm', { args: null })
    const pending = new Promise<number>((resolve, reject) => {
      const req = request(
        server.url + '/api/models',
        { headers: { host: 'remote.example:5799' } },
        (res) => {
          resolve(res.statusCode!)
          res.destroy()
        },
      )
      req.on('error', reject)
      req.end()
    })
    await until(
      async () =>
        (await post(server, '/api/extensions/deferred/actions/waiting', { args: null })).data
          .result === true,
    )
    await post(server, '/api/extensions/deferred/actions/finish', { args: null })
    expect(await pending).toBe(403)
  })

  it('cleans up facet lifecycles on reload but retains reload-stable resource lifecycles until shutdown', async () => {
    const source = `import { defineExtension } from '@earendil-works/pi-durable'

import { writeFile } from 'node:fs/promises'
export let state
export default host => {
  state = host.resource('lifecycle.state', () => {
    const value = { opens: 0, closes: 0, facetsClosed: 0 }
    host.onOpen(async () => { value.opens++ })
    host.onClose(async () => { value.closes++; await writeFile(host.userHome + '/closed.json', JSON.stringify(value)) })
    return value
  })
  host.onClose(async () => { state.facetsClosed++ })
  return defineExtension({ name: 'lifecycle' })
}
export const actions = { state: async () => state }`
    const { server, options } = await fixture(false, { lifecycle: source })
    const path = join(options.ultimateRoot, 'extensions/lifecycle/server.ts')
    const initial = server.extensions.info().find((entry) => entry.name === 'lifecycle')!
      .server!.loadedAt
    await writeFile(path, source + '\n')
    await until(
      () =>
        server.extensions.info().find((entry) => entry.name === 'lifecycle')!.server!.loadedAt !==
        initial,
    )
    expect(
      (await post(server, '/api/extensions/lifecycle/actions/state', { args: null })).data.result,
    ).toEqual({ opens: 1, closes: 0, facetsClosed: 1 })
    servers.splice(servers.indexOf(server), 1)
    await server.close()
    expect(JSON.parse(await readFile(join(options.userHome, 'closed.json'), 'utf8'))).toEqual({
      opens: 1,
      closes: 1,
      facetsClosed: 2,
    })
  })

  it('ignores late notices from disposed facets without losing the replacement’s notices', async () => {
    const source = `import { defineExtension } from '@earendil-works/pi-durable'
export default host => {
  globalThis.lateNoticeRaise = message => host.notice(message)
  return defineExtension({ name: 'late-notice' })
}`
    const raised = () =>
      (globalThis as { lateNoticeRaise?: (message: string) => void }).lateNoticeRaise!
    const { server, options } = await fixture(false, { 'late-notice': source })
    const path = join(options.ultimateRoot, 'extensions/late-notice/server.ts')
    const previous = raised()
    await writeFile(path, source + '\n')
    await until(() => raised() !== previous)
    expect(() => previous('retired notice')).not.toThrow()
    const current = raised()
    current('current notice')
    expect(await server.extensions.info.diagnostics()).toContain('current notice')
    expect(await server.extensions.info.diagnostics()).not.toContain('retired notice')
    servers.splice(servers.indexOf(server), 1)
    await server.close()
    expect(() => current('shutdown notice')).not.toThrow()
  })

  it('clears a missing-secret notice from the diagnostics once the secret is saved', async () => {
    const { server, options } = await fixture(false, {
      'needs-key': `import { defineExtension } from '@earendil-works/pi-durable'
export default host => {
  host.notice('Missing MY_KEY', { untilSecretSet: 'MY_KEY' })
  return defineExtension({ name: 'needs-key' })
}`,
    })
    await until(() => server.system.current().extensionDiagnostics.includes('Missing MY_KEY'))
    expect(await server.extensions.info.diagnostics()).toContain('Missing MY_KEY')
    await writeSecret(options.userHome, 'MY_KEY', 'value')
    server.vite.watcher.emit('all', 'change', join(options.userHome, '.ultimate/secrets.json'))
    await until(() => !server.system.current().extensionDiagnostics.includes('Missing MY_KEY'))
    expect(await server.extensions.info.diagnostics()).not.toContain('Missing MY_KEY')
  })

  it('runs late facet openers immediately and continues after throwing cleanups', async () => {
    const { server } = await fixture(false, {
      cleanup: `import { defineExtension } from '@earendil-works/pi-durable'

import { writeFile } from 'node:fs/promises'
let host, opened=false
export default h => { host=h; h.onClose(async()=>{throw new Error('cleanup test failure')}); h.onClose(async()=>{await writeFile(h.userHome+'/cleanup-ok','yes')}); return defineExtension({name:'cleanup'}) }
export const actions={ late: async()=>{host.onOpen(async()=>{opened=true}); return true}, opened:async()=>opened }`,
    })
    const stream = await attach(server)
    await post(server, '/api/extensions/cleanup/actions/late', { args: null })
    await until(
      async () =>
        (await post(server, '/api/extensions/cleanup/actions/opened', { args: null })).data
          .result === true,
    )
    await server.extensions.close()
    expect(await readFile(join(server.host.userHome, 'cleanup-ok'), 'utf8')).toBe('yes')
    await until(async () =>
      (await notices(server)).some((notice) => notice.message.includes('cleanup test failure')),
    )
    expect(stream.events.some((event) => event.name === 'notice')).toBe(false)
    await stream.close()
  })

  it('commits release work, then closes the harness before extensions, so a task running at shutdown resumes instead of faulting', async () => {
    const { server, options } = await fixture(false, {
      teardown: `import { defineDoc, defineExtension, defineTask, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { awaitWithContext, BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { existsSync, writeFileSync } from 'node:fs'
import { defineApi } from '../../shared/extension-api.ts'
const Probe = defineApi()('probe')
let host, started = false
const gate = Promise.withResolvers()
const Task = defineTask({ name: 'teardown.task', version: 1, initial: () => ({ phase: 'run' }), phases: {
  run: async (_task, runtime, ctx) => {
    started = true
    if (!existsSync(host.userHome + '/closed')) await awaitWithContext(gate.promise, ctx)
    host.need(Probe).ping()
    await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'completed', result: null } }), ctx)
  } },
  abort: (_task, runtime, ctx) => runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx) })
const Released = defineDoc({ kind: 'teardown.released', checkpointWhen: () => false, version: 1, scope: 'conversation', history: 'latest', fork: 'initial', initial: () => ({ at: 0 }) })
export const docs = [Released]
export default h => { host = h; h.implement(Probe, { ping: () => true }); h.onOpen(async (opened) => { opened.defer(() => h.harness().commit(async tx => { (await tx.doc(Released, ROOT_CONVERSATION_ID)).at = 1 }, BACKGROUND_CONTEXT)) }); h.onClose(async () => { writeFileSync(h.userHome + '/closed', ''); gate.resolve(); await new Promise(r => setImmediate(r)) }); return defineExtension({ name: 'teardown', tasks: [Task] }) }
export const actions = {
  start: async () => { await host.harness().commit(tx => tx.createTask(Task, null, { conversationId: ROOT_CONVERSATION_ID, ownership: { kind: 'conversation' }, background: true }), BACKGROUND_CONTEXT); return true },
  started: async () => started,
  released: async () => (await host.harness().snapshot(Released, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT))?.at }`,
    })
    await post(server, '/api/extensions/teardown/actions/start', { args: null })
    await until(
      async () =>
        (await post(server, '/api/extensions/teardown/actions/started', { args: null })).data
          .result === true,
    )
    servers.splice(servers.indexOf(server), 1)
    await server.close()
    const reopened = await createServer(options)
    servers.push(reopened)
    const task = async () =>
      (await reopened.harness.commit((tx) => tx.scanTasks({ kind: 'teardown.task' }, 10), context))
        .items[0]
    await until(async () => (await task()).state.status === 'terminal')
    expect((await task()).state).toMatchObject({ outcome: { status: 'completed' } })
    expect(
      (await post(reopened, '/api/extensions/teardown/actions/released', { args: null })).data
        .result,
    ).toBe(1)
  })

  it('settles failing process resource cleanups and still closes the server', async () => {
    const { server } = await fixture(false, {
      resourcecleanup: `import { defineExtension } from '@earendil-works/pi-durable'

import { writeFile } from 'node:fs/promises'
export default host => { host.resource('cleanup.process',()=>{
  host.onClose(()=>{throw new Error('sync process failure')})
  host.onClose(async()=>{throw new Error('async process failure')})
  host.onClose(async()=>{await writeFile(host.userHome+'/process-cleanup-ok','yes')})
  return {}
}); return defineExtension({name:'resourcecleanup'}) }`,
    })
    await expect(server.close()).resolves.toBeUndefined()
    servers.splice(servers.indexOf(server), 1)
    expect(server.http.listening).toBe(false)
    expect(await readFile(join(server.host.userHome, 'process-cleanup-ok'), 'utf8')).toBe('yes')
  })

  it('serves and completes a faux submit with an empty extensions directory', async () => {
    const { server } = await fixture(false, undefined, true)
    expect((await fetch(server.url)).status).toBe(200)
    expect(server.extensions.info()).toEqual([])
    server.host.faux!.setResponses([fauxAssistantMessage('Core-only response')])
    const submitted = await server.root.submit({ type: 'input', content: 'hello' }, context)
    await submitted.wait(context)
    await server.harness.waitForIdle(context)
    const view = await server.root.context(context)
    const messages = view.entries.flatMap((entry) => entry.model ?? [])
    expect(
      messages.some((message) => message.role === 'assistant' && message.stopReason === 'stop'),
    ).toBe(true)
    expect(messages.some((message) => message.role === 'toolResult')).toBe(false)
  })
  it('scans committed submissions newest first, filtered and paged', async () => {
    const { server } = await fixture(false, undefined, true)
    server.host.faux!.setResponses([fauxAssistantMessage('One'), fauxAssistantMessage('Two')])
    const ids = []
    for (const content of ['one', 'two']) {
      const submitted = await server.root.submit({ type: 'input', content }, context)
      await submitted.wait(context)
      ids.push(submitted.id)
    }
    const query = { conversationId: server.root.id, status: 'done', order: 'descending' } as const
    const first = await server.host.scanSubmissions(query, 1, undefined, context)
    expect(first.items.map((item) => item.id)).toEqual([ids[1]])
    const second = await server.host.scanSubmissions(query, 1, first.next, context)
    expect(second.items.map((item) => item.id)).toEqual([ids[0]])
    expect(second.next).toBeUndefined()
    expect(
      (await server.host.scanSubmissions({ ...query, status: 'queued' }, 10, undefined, context))
        .items,
    ).toEqual([])
    servers.splice(servers.indexOf(server), 1)
    await server.vite.watcher.close()
    await server.close()
    expect(() => server.host.scanSubmissions(query, 1, undefined, context)).toThrow(
      'Harness is not open',
    )
  })
  it('does not inherit the supervisor public URL in an embedded server', async () => {
    vi.stubEnv('ULTIMATE_PUBLIC_URL', 'http://127.0.0.1:1')
    try {
      const { server } = await fixture()
      expect(server.url).toBe(`http://127.0.0.1:${server.port}`)
      expect((await fetch(server.url)).status).toBe(200)
      expect(
        (await post(server, '/api/ui', { ops: [{ key: 'test.isolated', value: true }] })).status,
      ).toBe(200)
      expect(await server.host.uiState(context)).toEqual({ 'test.isolated': true, 'ui.rev': 1 })
      await (
        await server.root.submit({ type: 'input', content: 'self URL' }, context)
      ).wait(context)
      const view = await server.root.context(context)
      const system = view.entries.find((entry) => entry.kind === 'pi.system')?.model?.[0]
      expect(system?.role === 'system' ? system.sections?.environment : undefined).toContain(
        `UI: ${server.url}`,
      )
      await server.root.abort(context)
    } finally {
      vi.unstubAllEnvs()
    }
  })
  it('withdraws one queued input without aborting the current run or another conversation', async () => {
    const { server } = await fixture()
    server.host.faux!.setResponses([held, fauxAssistantMessage('Complete')])
    await post(server, '/api/conversations/1/submit', { text: 'start' })
    const run = (await server.harness.snapshot(LiveDoc, server.root.id, context))?.run?.taskId
    expect(run).toBeDefined()
    const queued = await post(server, '/api/conversations/1/submit', {
      text: 'queued input',
      whenBusy: 'followUp',
    })
    const submissionId = queued.data.submissionId
    if (typeof submissionId !== 'number') throw new Error('Expected submission id')
    const path = `/api/conversations/1/inbox/${submissionId}/cancel`
    expect((await post(server, `/api/conversations/999/inbox/${submissionId}/cancel`)).status).toBe(
      404,
    )
    expect((await post(server, path)).status).toBe(200)
    expect((await post(server, path)).status).toBe(200)
    expect((await server.harness.snapshot(InboxDoc, server.root.id, context))?.items).toEqual([])
    expect((await server.harness.snapshot(LiveDoc, server.root.id, context))?.run?.taskId).toBe(run)
    await server.root.abort(context)
    const completed = await server.root.submit({ type: 'input', content: 'complete' }, context)
    await completed.wait(context)
    expect((await post(server, `/api/conversations/1/inbox/${completed.id}/cancel`)).status).toBe(
      409,
    )
  })
  it('stops the run but keeps queued follow-ups, delivering them before the next input', async () => {
    const { server } = await fixture()
    server.host.faux!.setResponses([held, held])
    await post(server, '/api/conversations/1/submit', { text: 'start' })
    const run = (await server.harness.snapshot(LiveDoc, server.root.id, context))?.run?.taskId
    expect(run).toBeDefined()
    await post(server, '/api/conversations/1/submit', { text: 'queued', whenBusy: 'followUp' })
    expect((await post(server, '/api/conversations/1/abort')).status).toBe(200)
    expect((await server.harness.getTask(run!, context))?.state.status).toBe('terminal')
    expect((await server.harness.snapshot(LiveDoc, server.root.id, context))?.run).toBeUndefined()
    expect(
      (await server.harness.snapshot(InboxDoc, server.root.id, context))?.items.map(
        (item) => item.mode !== 'write' && item.content,
      ),
    ).toEqual(['queued'])
    await post(server, '/api/conversations/1/submit', { text: 'next' })
    expect((await server.harness.snapshot(InboxDoc, server.root.id, context))?.items).toEqual([])
    const view = await server.root.context(context)
    const users = view.entries.flatMap((entry) =>
      entry.model?.[0]?.role === 'user' ? [JSON.stringify(entry.model[0].content)] : [],
    )
    expect(users.slice(-3).map((text) => /start|queued|next/.exec(text)?.[0])).toEqual([
      'start',
      'queued',
      'next',
    ])
    await server.root.abort(context)
  })
  it('records each typed input as one user.input event with its device and never its text', async () => {
    const { server } = await fixture()
    server.host.faux!.setResponses([held])
    const submit = (text: string, whenBusy?: string) =>
      fetch(server.url + '/api/conversations/1/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: server.url,
          'User-Agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
        },
        body: JSON.stringify({ text, whenBusy }),
      }).then((response) => response.json() as Promise<{ submissionId: number }>)
    const first = await submit('a secret plan')
    const queued = await submit('later', 'followUp')
    const events = await eventHost(() => server.harness, 'test').eventLog.recent({
      events: [UserInputEvent],
      order: 'ascending',
    })
    const placed = (await server.harness.submission(first.submissionId as never, context))!
    expect(events.map((event) => event.data)).toEqual([
      {
        conversation: 1,
        kind: 'prompt',
        entry: (await placed.status(context)).entry,
        length: 13,
        device: 'phone safari on ios',
      },
      {
        conversation: 1,
        kind: 'follow-up',
        submission: queued.submissionId,
        length: 5,
        device: 'phone safari on ios',
      },
    ])
    expect(JSON.stringify(events)).not.toContain('secret')
    await server.root.abort(context)
  })
  it('passes the login a request-security rule vouched for to actions, and nothing it did not', async () => {
    const origin = 'https://cockpit.example.com'
    const { server } = await fixture(false, {
      access: `import { defineExtension } from '@earendil-works/pi-durable'
export default host => {
  host.access.allow({ origin: '${origin}', verify: ({ headers }) => headers['x-proof'] === 'good' ? { login: 'sam' } : undefined })
  return defineExtension({ name: 'access' })
}
export const actions = { who: async (_args, ctx) => ({ device: ctx.device?.login ?? null, writer: ctx.writer?.login ?? null }) }`,
    })
    const who = (headers: Record<string, string>) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = request(
          server.url + '/api/extensions/access/actions/who',
          { method: 'POST', headers: { 'content-type': 'application/json', ...headers } },
          (response) => {
            let body = ''
            response.setEncoding('utf8')
            response.on('data', (chunk: string) => (body += chunk))
            response.on('end', () => resolve({ status: response.statusCode!, body }))
          },
        )
        req.on('error', reject)
        req.end('{"args":null}')
      })
    const site = { host: new URL(origin).host, origin, 'x-forwarded-for': '203.0.113.5' }
    const result = async (headers: Record<string, string>) => {
      const { status, body } = await who(headers)
      expect(status).toBe(200)
      return JSON.parse(body).result
    }
    expect(await result({ ...site, 'x-proof': 'good' })).toEqual({ device: 'sam', writer: 'sam' })
    expect(await result({ ...site, 'x-proof': 'good', 'x-ultimate-source': 'agent' })).toEqual({
      device: null,
      writer: null,
    })
    expect(
      await result({ ...site, 'x-proof': 'good', 'tailscale-user-login': 'mallory@example.com' }),
    ).toEqual({ device: null, writer: null })
    expect((await who({ ...site, 'x-proof': 'bad' })).status).toBe(403)
    // Loopback is admitted without the rule, so a claimed login carries nothing.
    expect(
      await result({ origin: server.url, 'x-proof': 'good', 'tailscale-user-login': 'sam' }),
    ).toEqual({ device: null, writer: null })
  })
  it('places each typed input with the login of the person who typed it, queued or not', async () => {
    const origin = 'https://rog.example.ts.net:5799'
    const { server, options } = await fixture(false, {
      access: `import { defineExtension } from '@earendil-works/pi-durable'
export default host => {
  host.access.allow({ origin: '${origin}', verify: async ({ headers }) => ({ login: headers['tailscale-user-login'] }) })
  return defineExtension({ name: 'access' })
}`,
    })
    await mkdir(join(options.ultimateRoot, 'skills', 'ship'), { recursive: true })
    await writeFile(
      join(options.ultimateRoot, 'skills', 'ship', 'SKILL.md'),
      '---\nname: ship\ndescription: Ship it.\n---\n\nShip the build.',
    )
    server.host.faux!.setResponses([held, fauxAssistantMessage('Answered')])
    const submit = (text: string, login?: string, whenBusy?: string, source?: string) =>
      new Promise<number>((resolve, reject) => {
        const req = request(
          server.url + '/api/conversations/1/submit',
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(login
                ? {
                    host: new URL(origin).host,
                    origin,
                    'x-forwarded-for': '100.64.0.2',
                    'tailscale-user-login': login,
                  }
                : { origin: server.url }),
              ...(source ? { 'x-ultimate-source': source } : {}),
            },
          },
          (response) => {
            resolve(response.statusCode!)
            response.resume()
          },
        )
        req.on('error', reject)
        req.end(JSON.stringify({ text, whenBusy }))
      })
    expect(await submit('from alice', 'alice@example.com')).toBe(202)
    expect(await submit('steer from bob', 'bob@example.com', 'steer')).toBe(202)
    expect(await submit('follow-up from loopback', undefined, 'followUp')).toBe(202)
    expect(await submit('follow-up from alice', 'alice@example.com', 'followUp')).toBe(202)
    // A page's agent bridge typing in Alice's browser is not Alice.
    expect(await submit('follow-up by an agent', 'alice@example.com', 'followUp', 'agent')).toBe(
      202,
    )
    expect((await post(server, '/api/conversations/1/abort')).status).toBe(200)
    expect(await submit('next')).toBe(202)
    expect(await submit('/skill:ship to staging', undefined, 'followUp')).toBe(202)
    await until(
      async () =>
        (await server.harness.snapshot(LiveDoc, server.root.id, context))?.run === undefined,
    )
    // The page learns its own login from the stream's handshake, so it recalls only that writer's queued input.
    const handshake = await new Promise<string>((resolve, reject) => {
      const req = request(
        server.url + '/api/events',
        {
          headers: {
            host: new URL(origin).host,
            origin,
            'x-forwarded-for': '100.64.0.2',
            'tailscale-user-login': 'alice@example.com',
          },
        },
        (response) => {
          response.setEncoding('utf8')
          let received = ''
          response.on('data', (chunk: string) => {
            received += chunk
            if (!/event: stream\ndata: .*\n/.test(received)) return
            resolve(received)
            response.destroy()
          })
        },
      )
      req.on('error', reject)
      req.end()
    })
    expect(handshake).toContain('"login":"alice@example.com"')
    const inputs = (await server.root.context(context)).entries.flatMap((entry) =>
      entry.kind === 'pi.user' && entry.model?.[0]?.role === 'user'
        ? [[entry.model[0].content, entry.data]]
        : [],
    )
    const desktop = { device: 'desktop other' }
    expect(inputs).toEqual([
      ['from alice', { ...desktop, login: 'alice@example.com' }],
      ['steer from bob', { ...desktop, login: 'bob@example.com' }],
      ['follow-up from loopback', desktop],
      ['follow-up from alice', { ...desktop, login: 'alice@example.com' }],
      ['follow-up by an agent', undefined],
      ['next', desktop],
      [
        expect.stringMatching(
          /^<skill name="ship"[\s\S]*Ship the build\.\n<\/skill>\n\nto staging$/,
        ),
        { ...desktop, typed: '/skill:ship to staging' },
      ],
    ])
  })
  it('sends only a live-added section and tool, and nothing after reopen', async () => {
    const { server, options } = await fixture(false, {
      a: orderedSource('a'),
      prompt: orderedSource('prompt', -100),
    })
    // This demo finishes without requiring the fixture to expose coding tools.
    await post(server, '/api/conversations/1/submit', { text: 'Return the word DONE.' })
    await server.harness.waitForIdle(context)
    const folder = join(options.ultimateRoot, 'extensions/0-new')
    await mkdir(folder)
    await writeFile(join(folder, 'server.ts'), orderedSource('0-new'))
    await until(() => !!server.extensions.info().find((item) => item.name === '0-new')?.server)
    expect(
      server.extensions.info().find((item) => item.name === '0-new')?.server?.error,
    ).toBeUndefined()
    await post(server, '/api/conversations/1/submit', { text: 'Return the word DONE.' })
    await server.harness.waitForIdle(context)
    const view = await server.root.context(context)
    const systems = view.entries.filter((entry) => entry.kind === 'pi.system')
    const message = systems.at(-1)!.model![0]
    expect(message.role).toBe('system')
    if (message.role !== 'system') throw new Error('Expected system message')
    expect(Object.keys(message.sections!)).toEqual(['new'])
    expect(message.toolsAdded!.map((tool) => tool.name)).toEqual(['new'])
    const lastId = systems.at(-1)!.id
    await server.vite.watcher.close()
    await server.close()
    servers.splice(servers.indexOf(server), 1)
    const reopened = await createServer(options)
    servers.push(reopened)
    await post(reopened, '/api/conversations/1/submit', { text: 'Return the word DONE.' })
    await reopened.harness.waitForIdle(context)
    const next = await reopened.root.context(context)
    expect(next.entries.filter((entry) => entry.kind === 'pi.system' && entry.id > lastId)).toEqual(
      [],
    )
  })

  it('shares root UI snapshots and set/delete deltas across conversations and reopen', async () => {
    const { server, options } = await fixture()
    const created = await post(server, '/api/conversations')
    const first = await attach(server)
    const second = await attach(server, { conversation: created.data.id as number })
    expect(
      await post(server, '/api/ui', {
        ops: [
          { key: 'shell.panel', value: 'tasks' },
          { key: 'app.count', value: 2 },
        ],
      }),
    ).toEqual({ status: 200, data: { ok: true, rev: 1 } })
    // The revision is the server's: a client cannot set or delete it.
    expect((await post(server, '/api/ui', { ops: [{ key: 'ui.rev', value: 9 }] })).status).toBe(400)
    expect((await post(server, '/api/ui', { ops: [{ key: 'ui.rev' }] })).status).toBe(400)
    await until(() => second.events.some((event) => event.name === 'uiOps'))
    let value = (second.events.find((event) => event.name === 'ui')!.data as ServerEvents['ui'])
      .value
    for (const event of second.events.filter((item) => item.name === 'uiOps'))
      value = applyImmutable(value, (event.data as ServerEvents['uiOps']).ops)
    expect(value).toEqual({ 'shell.panel': 'tasks', 'app.count': 2, 'ui.rev': 1 })
    const count = second.events.filter((event) => event.name === 'uiOps').length
    await post(server, '/api/ui', { ops: [{ key: 'app.count' }] })
    await until(() => second.events.filter((event) => event.name === 'uiOps').length > count)
    const deletion = second.events.filter((event) => event.name === 'uiOps').at(-1)!
    expect(applyImmutable(value, (deletion.data as ServerEvents['uiOps']).ops)).toEqual({
      'shell.panel': 'tasks',
      'ui.rev': 2,
    })
    await until(() => first.events.filter((event) => event.name === 'uiOps').length === 2)
    expect(await server.host.uiState(context)).toEqual({ 'shell.panel': 'tasks', 'ui.rev': 2 })
    const entry = await server.root.commit(
      async (tx) => tx.appendEntry(server.root.id, { kind: 'test.marker' }),
      context,
    )
    await post(server, '/api/ui', { ops: [{ key: 'shell.panel', value: 'settings' }] })
    const fork = await server.root.fork(entry.id, { ownership: { kind: 'ownerless' } }, context)
    expect(await server.harness.snapshot(UiState, fork.id, context)).toBeUndefined()
    expect(await server.host.uiState(context)).toEqual({ 'shell.panel': 'settings', 'ui.rev': 3 })
    await post(server, '/api/ui', { ops: [{ key: 'shell.panel', value: 'tasks' }] })
    await first.close()
    await second.close()
    await server.vite.watcher.close()
    await server.close()
    servers.splice(servers.indexOf(server), 1)
    const reopened = await createServer(options)
    servers.push(reopened)
    const stream = await attach(reopened)
    expect(stream.events.find((event) => event.name === 'ui')!.data).toEqual({
      value: { 'shell.panel': 'tasks', 'ui.rev': 4 },
    })
    await stream.close()
  })

  it('validates UI keys and the merged document size atomically', async () => {
    const { server } = await fixture()
    for (const key of ['', 'bad key', 'x'.repeat(201)])
      expect((await post(server, '/api/ui', { ops: [{ key, value: true }] })).status).toBe(400)
    expect((await post(server, '/api/ui', { ops: [{ key: 4 }] })).status).toBe(400)
    expect((await post(server, '/api/ui', { ops: {} })).status).toBe(400)
    await post(server, '/api/ui', { ops: [{ key: 'large', value: 'x'.repeat(200000) }] })
    expect(
      (await post(server, '/api/ui', { ops: [{ key: 'extra', value: 'é'.repeat(40000) }] })).status,
    ).toBe(413)
    expect(await server.host.uiState(context)).toEqual({ large: 'x'.repeat(200000), 'ui.rev': 1 })
    await post(server, '/api/ui', {
      ops: [JSON.parse('{"key":"__proto__","value":{"safe":true}}'), { key: 'large' }],
    })
    expect(await server.host.uiState(context)).toEqual(
      JSON.parse('{"__proto__":{"safe":true},"ui.rev":2}'),
    )
  })

  it('prepares the core and listener without opening SQLite until go', async () => {
    const { options } = await fixture()
    const prepared = await prepareServer({ ...options, home: join(options.home, 'candidate') })
    try {
      expect((await fetch(prepared.url)).status).toBe(503)
      await expect(readFile(prepared.host.database)).rejects.toMatchObject({ code: 'ENOENT' })
      const opened = await prepared.go()
      expect(opened.root.id).toBe(1)
      expect((await readFile(prepared.host.database)).length).toBeGreaterThan(0)
    } finally {
      await prepared.close()
    }
  })
  it('streams a SQLite tool turn as ops that exactly replicate the committed view', async () => {
    const { server } = await fixture()
    const stream = await attach(server)
    expect(stream.events.slice(0, 8).map((event) => event.name)).toEqual([
      'stream',
      'viewer',
      'pages',
      'system',
      'conversations',
      'ui',
      'tasks',
      'view',
    ])
    expect(await (await fetch(server.url)).text()).toContain('Ultimate server is running')
    const file = join(server.host.home, 'scratch.txt')
    server.host.faux!.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: `printf 'before\\n' > '${file}'` })], {
        stopReason: 'toolUse',
      }),
      fauxAssistantMessage(
        [fauxToolCall('edit', { path: file, edits: [{ oldText: 'before', newText: 'after' }] })],
        { stopReason: 'toolUse' },
      ),
      fauxAssistantMessage('## Complete'),
    ])
    const result = await post(server, '/api/conversations/1/submit', { text: 'edit the file' })
    expect(result.status).toBe(202)
    await server.harness.waitForIdle(context)
    const state = await server.root.watch(context)
    let replica!: ConversationView
    await until(() => {
      replica = stream.events.find((event) => event.name === 'view')!.data as ConversationView
      for (const event of stream.events)
        if (event.name === 'ops') replica = applyImmutable(replica, event.data as Op[])
      return JSON.stringify(replica) === JSON.stringify(state.value)
    })
    expect(replica).toEqual(state.value)
    await state.stop()
    expect(replica.entries.filter((entry) => entry.kind === 'pi.tool-result')).toHaveLength(2)
    expect(await readFile(file, 'utf8')).toBe('after\n')
    await stream.close()
  })
  it('persists image-only and mixed inputs and validates image requests', async () => {
    const { server, options } = await fixture()
    const image = { data: 'aGVsbG8=', mimeType: 'image/png' }
    server.host.faux!.setResponses([fauxAssistantMessage('Seen.')])
    expect(
      (await post(server, '/api/conversations/1/submit', { text: '', images: [image] })).status,
    ).toBe(202)
    await server.harness.waitForIdle(context)
    const entries = (await server.root.entries({}, 100, undefined, context)).items
    expect(entries.find((entry) => entry.kind === 'pi.user')?.model?.[0]).toMatchObject({
      content: [{ type: 'image', ...image }],
    })
    for (const images of [
      null,
      {},
      [{ ...image, mimeType: 'image/svg+xml' }],
      [{ ...image, data: 'not base64' }],
    ]) {
      expect((await post(server, '/api/conversations/1/submit', { text: '', images })).status).toBe(
        400,
      )
    }
    expect(
      (
        await post(server, '/api/conversations/1/submit', {
          text: '',
          images: Array.from({ length: 5 }, () => ({ ...image })),
        })
      ).status,
    ).toBe(413)
    expect(
      (
        await post(server, '/api/conversations/1/submit', {
          text: '',
          images: [{ ...image, data: Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64') }],
        })
      ).status,
    ).toBe(413)
    expect(
      (await post(server, '/api/conversations/1/submit', { text: '', images: [] })).status,
    ).toBe(400)
    server.host.faux!.setResponses([fauxAssistantMessage('Seen again.')])
    expect(
      (await post(server, '/api/conversations/1/submit', { text: 'Look', images: [image] })).status,
    ).toBe(202)
    await server.harness.waitForIdle(context)
    expect(
      (await server.root.entries({}, 100, undefined, context)).items
        .filter((entry) => entry.kind === 'pi.user')
        .at(0)?.model?.[0],
    ).toMatchObject({
      content: [
        { type: 'text', text: 'Look' },
        { type: 'image', ...image },
      ],
    })
    await server.close()
    servers.splice(servers.indexOf(server), 1)
    const reopened = await createServer(options)
    servers.push(reopened)
    expect(
      (await reopened.root.entries({}, 100, undefined, context)).items.filter(
        (entry) => entry.kind === 'pi.user',
      ),
    ).toHaveLength(2)
    expect(
      (await reopened.root.entries({}, 100, undefined, context)).items.find(
        (entry) => entry.kind === 'pi.user',
      )?.model?.[0],
    ).toMatchObject({
      content: [
        { type: 'text', text: 'Look' },
        { type: 'image', ...image },
      ],
    })
  })
  it('queues images as steer and follow-up content while busy', async () => {
    const { server } = await fixture()
    const image = { data: 'aGVsbG8=', mimeType: 'image/png' }
    server.host.faux!.setResponses([held])
    await post(server, '/api/conversations/1/submit', { text: 'start' })
    expect((await server.harness.snapshot(LiveDoc, server.root.id, context))?.run).toBeDefined()
    for (const whenBusy of ['steer', 'followUp']) {
      expect(
        (
          await post(server, '/api/conversations/1/submit', {
            text: 'Look',
            images: [image],
            whenBusy,
          })
        ).status,
      ).toBe(202)
      const items = (await server.harness.snapshot(InboxDoc, server.root.id, context))?.items ?? []
      expect(items).toContainEqual(
        expect.objectContaining({
          mode: whenBusy,
          content: [
            { type: 'text', text: 'Look' },
            { type: 'image', ...image },
          ],
        }),
      )
    }
    await server.root.abort(context)
  })
  it('accepts configure, submit, steering, follow-up and abort; validates errors and creates conversations', async () => {
    const { server } = await fixture()
    // Pi's levels for this model: off, low, high.
    Object.assign(server.host.faux!.models[0], {
      reasoning: true,
      thinkingLevelMap: { minimal: null, medium: null },
    })
    const configure = async (data: Record<string, unknown>) => {
      const { status } = await post(server, '/api/conversations/1/configure', data)
      return { status, thinkingLevel: (await server.root.agent(context)).thinkingLevel }
    }
    expect(
      await configure({ model: { provider: 'faux', modelId: 'faux-1' }, thinkingLevel: 'high' }),
    ).toEqual({ status: 200, thinkingLevel: 'high' })
    for (const thinkingLevel of ['medium', 'max', 'bogus', 7])
      expect(await configure({ thinkingLevel })).toEqual({ status: 400, thinkingLevel: 'high' })
    // A new model keeps a supported level and clamps another as Pi does: medium becomes high, not low.
    await server.root.configure({ thinkingLevel: 'medium' }, context)
    expect(await configure({ model: { provider: 'faux', modelId: 'faux-1' } })).toEqual({
      status: 200,
      thinkingLevel: 'high',
    })
    expect(await configure({ thinkingLevel: 'low' })).toEqual({ status: 200, thinkingLevel: 'low' })
    expect((await post(server, '/api/conversations/1/submit', { text: 'start' })).status).toBe(202)
    expect(
      (await post(server, '/api/conversations/1/submit', { text: 'steer', whenBusy: 'steer' }))
        .status,
    ).toBe(202)
    expect(
      (
        await post(server, '/api/conversations/1/submit', {
          text: 'follow up',
          whenBusy: 'followUp',
        })
      ).status,
    ).toBe(202)
    expect((await post(server, '/api/conversations/1/abort')).status).toBe(200)
    await server.harness.waitForIdle(context)
    expect((await post(server, '/api/conversations/1/submit', { text: 7 })).status).toBe(400)
    expect((await post(server, '/api/conversations/999/abort')).status).toBe(404)
    const created = await post(server, '/api/conversations', {
      title: 'Another',
      cwd: server.host.projectRoot,
    })
    expect(created.status).toBe(201)
    const stream = await attach(server, { conversation: created.data.id as number })
    const summaries = stream.events.find((event) => event.name === 'conversations')!.data
    expect(summaries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: created.data.id, title: 'Another', busy: false }),
      ]),
    )
    await stream.close()
  })
  it('sends conversations and tasks once whole, then as ops that rebuild what a fresh stream gets', async () => {
    const { server } = await fixture()
    const stream = await attach(server)
    const created = (await post(server, '/api/conversations', { title: 'Another' })).data
      .id as ConversationId
    server.host.faux!.setResponses([held])
    await post(server, `/api/conversations/${created}/submit`, { text: 'work' })
    const busy = () => stream.conversations().find((item) => item.id === created)?.busy
    const running = () =>
      Object.values(stream.tasks().tasks).some((task) => task.conversationId === created)
    const sameAsFresh = async () => {
      const fresh = await attach(server)
      try {
        await until(
          () =>
            JSON.stringify(stream.conversations()) === JSON.stringify(fresh.conversations()) &&
            JSON.stringify(stream.tasks()) === JSON.stringify(fresh.tasks()),
        )
      } finally {
        await fresh.close()
      }
    }
    // While the turn runs: the task and the busy flag arrived as ops on the first stream.
    await until(() => busy() === true && running())
    await sameAsFresh()
    await post(server, `/api/conversations/${created}/abort`)
    await server.harness.waitForIdle(context)
    await until(() => busy() === false && !running())
    await sameAsFresh()
    const sent = (name: string) => stream.events.filter((event) => event.name === name).length
    expect([sent('conversations'), sent('tasks')]).toEqual([1, 1])
    expect(sent('conversationsOps')).toBeGreaterThan(0)
    expect(sent('tasksOps')).toBeGreaterThan(0)
    expect(stream.conversations()).toEqual(server.api.conversations())
    await stream.close()
  })
  it('keeps the published busy flag idle when a turn with a metadata change aborts between graph batches', async () => {
    const { server } = await fixture()
    const stream = await attach(server)
    const root = 1 as ConversationId
    const summary = () => server.api.conversations().find((item) => item.id === root)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const started = Promise.withResolvers<void>()
      server.host.faux!.setResponses([
        (...args) => {
          started.resolve()
          return held(...args)
        },
      ])
      await post(server, '/api/conversations/1/submit', { text: 'work briefly' })
      await started.promise
      await server.harness.commit(async (tx) => {
        ;(await tx.doc(Metadata, root)).title = 'Changed during the turn'
      }, context)
      await until(() => summary()?.title === 'Changed during the turn')
      await post(server, '/api/conversations/1/abort')
      await server.harness.waitForIdle(context)
      await vi.advanceTimersByTimeAsync(100)
      await until(() =>
        stream.conversations().some((item) => item.title === 'Changed during the turn'),
      )
      expect(Object.values(stream.tasks().tasks).some((task) => task.conversationId === root)).toBe(
        false,
      )
      expect(summary()?.busy).toBe(false)
      expect(stream.conversations().find((item) => item.id === root)?.busy).toBe(false)
    } finally {
      vi.useRealTimers()
      await stream.close()
    }
  })
  it('refuses only the subscription whose document fails to open, and opens its siblings', async () => {
    const { server } = await fixture(true)
    const stream = await attach(server, { view: false })
    const { id } = stream.events.find((event) => event.name === 'stream')!.data as { id: string }
    const doc = server.extensions.doc.bind(server.extensions)
    vi.spyOn(server.extensions, 'doc').mockImplementation((kind) => {
      if (kind === 'test.counter') throw new Error('broken')
      return doc(kind)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await fetch(`${server.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: server.url },
      body: JSON.stringify({
        subscribe: [
          { sub: 5, docs: ['test.counter'], view: false },
          { sub: 6, docs: [], view: true },
        ],
        unsubscribe: [],
      }),
    })
    expect({ status: response.status, data: await response.json() }).toEqual({
      status: 200,
      data: { ok: true, refused: { 5: 500 } },
    })
    await until(() => stream.events.some((event) => event.name === 'view' && event.sub === 6))

    // An invalid conversation or document list refuses only its own open.
    const mixed = await fetch(`${server.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: server.url },
      body: JSON.stringify({
        subscribe: [
          { sub: 10, conversation: 0, docs: [], view: true },
          { sub: 11, docs: [42], view: false },
          { sub: 12, docs: [], view: true },
        ],
        unsubscribe: [],
      }),
    })
    expect(await mixed.json()).toEqual({ ok: true, refused: { 10: 400, 11: 400 } })
    await until(() => stream.events.some((event) => event.name === 'view' && event.sub === 12))

    // A watch that fails to start is refused and stopped, so the same id can open later.
    const harness = server.harness
    const watchDoc = harness.watchDoc.bind(harness)
    const stopped = vi.fn<() => void>()
    const spy = vi.spyOn(harness, 'watchDoc').mockImplementationOnce(async (...args) => {
      const watch = (await watchDoc(...args))!
      const stop = watch.stop.bind(watch)
      return Object.assign(watch, {
        start: () => {
          throw new Error('cannot start')
        },
        stop: () => {
          stopped()
          return stop()
        },
      })
    })
    const open = () =>
      fetch(`${server.url}/api/events/${id}`, {
        method: 'POST',
        headers: { Origin: server.url },
        body: JSON.stringify({
          subscribe: [{ sub: 7, docs: ['pi.live'], view: false }],
          unsubscribe: [],
        }),
      }).then((answer) => answer.json())
    expect(await open()).toEqual({ ok: true, refused: { 7: 500 } })
    expect(stopped).toHaveBeenCalledOnce()
    spy.mockRestore()
    expect(await open()).toEqual({ ok: true, refused: {} })
    await until(() => stream.events.some((event) => event.name === 'doc' && event.sub === 7))
    await stream.close()
  })
  it('runs a subscribed read once for every page, pushes only changed answers, and stops with its last page', async () => {
    const { server } = await fixture(false, {
      probe: `import { defineExtension } from '@earendil-works/pi-durable'

let runs = 0
let ticks = 0
let value = 'one'
export default defineExtension({ name: 'probe' })
export const actions = {
  value: async (args) => {
    if (args?.fail) throw new Error('probe failed')
    runs++
    return value
  },
  tick: async () => ++ticks,
  set: async (args) => { value = args.value; return value },
  runs: async () => runs,
}`,
    })
    const first = await attach(server, { view: false })
    const second = await attach(server, { view: false })
    const streamId = (stream: typeof first) =>
      (stream.events.find((event) => event.name === 'stream')!.data as { id: string }).id
    await until(() => first.events.some((e) => e.name === 'stream'))
    await until(() => second.events.some((e) => e.name === 'stream'))
    const subscribe = (
      stream: typeof first,
      body: object,
      headers: object = { Origin: server.url },
    ) =>
      fetch(`${server.url}/api/events/${streamId(stream)}`, {
        method: 'POST',
        headers: headers as Record<string, string>,
        body: JSON.stringify({ subscribe: [], unsubscribe: [], ...body }),
      }).then((answer) => answer.json())
    const read = { extension: 'probe', action: 'value', args: null }
    const answers = (stream: typeof first, sub: number) =>
      stream.events.filter((event) => event.name === 'read' && event.sub === sub).map((e) => e.data)
    const runs = async () =>
      (await post(server, '/api/extensions/probe/actions/runs', { args: null })).data
        .result as number

    expect(await subscribe(first, { subscribe: [{ sub: 1, read, every: 250 }] })).toEqual({
      ok: true,
      refused: {},
    })
    await until(() => answers(first, 1).length === 1)
    expect(await subscribe(second, { subscribe: [{ sub: 1, read, every: 250 }] })).toEqual({
      ok: true,
      refused: {},
    })
    await until(() => answers(second, 1).length === 1)
    expect(server.api.reads()).toBe(1)
    expect(answers(first, 1)).toEqual([{ result: 'one', rev: expect.any(Number) }])
    expect(answers(second, 1)).toEqual(answers(first, 1))

    await post(server, '/api/extensions/probe/actions/set', { args: { value: 'two' } })
    await until(() => answers(first, 1).length === 2 && answers(second, 1).length === 2)
    expect(answers(first, 1).at(-1)).toEqual({ result: 'two', rev: expect.any(Number) })

    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(
      await subscribe(first, {
        subscribe: [
          { sub: 2, read: { ...read, args: { fail: true } } },
          { sub: 3, read: { extension: 'probe', action: 'missing', args: null } },
        ],
      }),
    ).toEqual({ ok: true, refused: {} })
    await until(() => answers(first, 2).length === 1 && answers(first, 3).length === 1)
    expect(answers(first, 2)).toEqual([
      { error: 'probe failed', status: 500, rev: expect.any(Number) },
    ])
    expect(answers(first, 3)).toEqual([
      {
        error: 'Unknown action probe/missing (available: runs, set, tick, value)',
        status: 404,
        rev: expect.any(Number),
      },
    ])
    const failed = await post(server, '/api/extensions/probe/actions/value', {
      args: { fail: true },
    })
    expect(failed).toEqual({
      status: 500,
      data: { error: 'probe failed', rev: expect.any(Number) },
    })
    await until(() => answers(first, 2).length === 2)
    expect(answers(first, 2).at(-1)).toEqual({ ...failed.data, status: failed.status })

    expect(await subscribe(second, { subscribe: [{ sub: 5, read }] }, {})).toEqual({
      ok: true,
      refused: {},
    })
    await until(() => answers(second, 5).length === 1)
    expect(answers(second, 5)).toEqual([
      {
        error: 'Extension actions require a browser request',
        status: 403,
        rev: expect.any(Number),
      },
    ])

    expect(server.api.reads()).toBe(3)
    await subscribe(first, { unsubscribe: [2, 3] })
    expect(server.api.reads()).toBe(1)
    await subscribe(second, { unsubscribe: [1, 5] })
    await second.close()
    expect(server.api.reads()).toBe(1)
    await first.close()
    await until(() => server.api.reads() === 0)
    const stopped = await runs()
    const third = await attach(server, { view: false })
    await until(() => third.events.some((e) => e.name === 'stream'))
    const tick = { extension: 'probe', action: 'tick', args: null }
    await subscribe(third, { subscribe: [{ sub: 6, read: tick, every: 250 }] })
    await until(() => answers(third, 6).length >= 3)
    expect(await runs()).toBe(stopped)
    await third.close()
  })
  it('serves published titles and activity to clients and server facets without deriving entries', async () => {
    const { server } = await fixture(false, {
      summaries: `import { defineExtension } from '@earendil-works/pi-durable'

export default defineExtension({ name: 'summaries' })
export const actions = { list: async (_args, ctx) => ctx.host.conversations() }`,
    })
    const created = (await post(server, '/api/conversations')).data.id as ConversationId
    const summary = () => server.api.conversations().find((item) => item.id === created)
    const stream = await attach(server)
    await post(server, `/api/conversations/${created}/submit`, { text: 'Not a core-derived title' })
    await server.harness.waitForIdle(context)
    expect(summary()).not.toHaveProperty('inputAt')
    expect(summary()).not.toHaveProperty('answerAt')
    expect(summary()).not.toHaveProperty('title')
    await server.harness.commit(async (tx) => {
      Object.assign(await tx.doc(Metadata, created), {
        inputTitle: 'Published input title',
        inputAt: 1000,
        answerAt: 2000,
      })
    }, context)
    await until(() => summary()?.answerAt === 2000)
    expect(summary()).toMatchObject({
      title: 'Published input title',
      inputAt: 1000,
      answerAt: 2000,
    })
    await until(() =>
      stream.conversations().some((item) => item.id === created && item.answerAt === 2000),
    )
    expect(
      (await post(server, '/api/extensions/summaries/actions/list', { args: null })).data.result,
    ).toEqual(server.api.conversations())
    await server.harness.commit(async (tx) => {
      ;(await tx.doc(Metadata, created)).title = 'Explicit title'
    }, context)
    await until(() => summary()?.title === 'Explicit title')
    const conversation = (await server.harness.conversation(created, context))!
    await conversation.reset(undefined, context)
    await server.harness.waitForIdle(context)
    expect(summary()).toMatchObject({ title: 'Explicit title', inputAt: 1000, answerAt: 2000 })
    await stream.close()
  })
  it('streams an absent document as its initial value without creating it, then its creation and deltas', async () => {
    const { server } = await fixture(true)
    const counter = server.extensions.doc('test.counter')!
    const stream = await attach(server, { docs: ['test.counter', 'missing'] })
    await until(() => stream.events.some((event) => event.name === 'doc'))
    expect(stream.events.find((event) => event.name === 'doc')!.data).toEqual({
      kind: 'test.counter',
      value: { count: 0 },
    })
    expect(stream.events.find((event) => event.name === 'notice')!.data).toEqual(
      expect.objectContaining({ message: 'Unknown extension document: missing' }),
    )
    expect(await server.harness.snapshot(counter, server.root.id, context)).toBeUndefined()
    const streamed = () => {
      let value: unknown
      for (const event of stream.events) {
        const data = event.data as { kind: string; value?: unknown; ops?: Op[] }
        if (event.name === 'doc') value = data.value
        if (event.name === 'docOps') value = applyImmutable(value as object, data.ops!)
      }
      return value
    }
    const increment = async () => {
      server.host.faux!.setResponses([
        fauxAssistantMessage([fauxToolCall('increment', {})], { stopReason: 'toolUse' }),
        fauxAssistantMessage('Incremented'),
      ])
      await post(server, '/api/conversations/1/submit', { text: 'increment' })
      await server.harness.waitForIdle(context)
    }
    await increment()
    await until(() => (streamed() as { count: number }).count === 1)
    await increment()
    await until(() => (streamed() as { count: number }).count === 2)
    await stream.close()
  })
  it('watches an existing document without committing to its conversation again', async () => {
    const { server } = await fixture(true)
    const stream = await attach(server, { docs: ['test.counter'], view: false })
    await until(() => stream.events.some((event) => event.name === 'doc' && event.sub === 0))
    const { id } = stream.events.find((event) => event.name === 'stream')!.data as { id: string }
    const conversation = (await server.harness.conversation(1 as ConversationId, context))!
    const commit = vi.spyOn(conversation, 'commit')
    vi.spyOn(server.harness, 'conversation').mockResolvedValueOnce(conversation)
    expect(
      await post(server, `/api/events/${id}`, {
        subscribe: [{ sub: 1, docs: ['test.counter'], view: false }],
      }),
    ).toEqual({ status: 200, data: { ok: true, refused: {} } })
    await until(() => stream.events.some((event) => event.name === 'doc' && event.sub === 1))
    expect(commit).not.toHaveBeenCalled()
    await stream.close()
  })
  it("streams a conversation's pi.live alone, without its view", async () => {
    const { server } = await fixture(true)
    const stream = await attach(server, { docs: ['pi.live'], view: false })
    await until(() => stream.events.some((event) => event.name === 'doc'))
    expect(stream.events.some((event) => event.name === 'view')).toBe(false)
    expect(stream.events.some((event) => event.name === 'notice')).toBe(false)
    server.host.faux!.setResponses([
      fauxAssistantMessage([fauxToolCall('increment', {})], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Incremented'),
    ])
    await post(server, '/api/conversations/1/submit', { text: 'increment' })
    await server.harness.waitForIdle(context)
    // The run started and ended in pi.live.
    await until(() => stream.events.filter((event) => event.name === 'docOps').length > 1)
    expect(stream.events.some((event) => event.name === 'view')).toBe(false)
    await stream.close()
  })
  it('carries subscriptions opened and closed on one stream in batches, each event tagged with its id', async () => {
    const { server } = await fixture(true)
    await server.root.commit(async (tx) => {
      await tx.doc(server.extensions.doc('test.counter')!, server.root.id)
    }, context)
    const stream = await attach(server, { docs: ['test.counter'] })
    const { id } = stream.events.find((event) => event.name === 'stream')!.data as { id: string }
    const batch = (
      subscribe: { sub: number; conversation?: number; docs?: string[]; view?: boolean }[],
      unsubscribe: number[] = [],
      streamId = id,
    ) =>
      fetch(`${server.url}/api/events/${streamId}`, {
        method: 'POST',
        headers: { Origin: server.url },
        body: JSON.stringify({ subscribe, unsubscribe }),
      }).then(async (response) => ({ status: response.status, data: await response.json() }))
    const docs = { docs: ['test.counter'], view: false }
    // One request opens several; a refused one fails alone.
    expect(
      await batch([
        { sub: 5, ...docs },
        { sub: 6, ...docs },
        { sub: 8, conversation: 999 },
      ]),
    ).toEqual({ status: 200, data: { ok: true, refused: { 8: 404 } } })
    expect((await batch([], [6])).status).toBe(200)
    // An unknown close does not affect later opens; repeating a close is harmless.
    expect((await batch([], [7])).status).toBe(200)
    expect((await batch([{ sub: 7, ...docs }])).status).toBe(200)
    expect((await batch([], [6, 7])).status).toBe(200)
    expect((await batch([{ sub: 9, ...docs }], [9])).status).toBe(200)
    const invalid = await fetch(`${server.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: server.url },
      body: JSON.stringify({ subscribe: [null], unsubscribe: [] }),
    })
    expect(invalid.status).toBe(400)
    expect((await batch([], [1], crypto.randomUUID())).status).toBe(410)
    const of = (name: string) =>
      stream.events.filter((event) => event.name === name).map((event) => event.sub)
    await until(() => of('doc').length === 4)
    expect(of('doc')).toEqual([0, 5, 6, 7])
    expect(of('view')).toEqual([0])
    server.host.faux!.setResponses([
      fauxAssistantMessage([fauxToolCall('increment', {})], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Incremented'),
    ])
    await post(server, '/api/conversations/1/submit', { text: 'increment' })
    await server.harness.waitForIdle(context)
    await until(() => of('docOps').length === 2)
    expect(of('docOps')).toEqual([0, 5])
    // Closing the stream ends it with all its subscriptions.
    await stream.close()
    await until(async () => (await batch([], [5])).status === 410)
  })
  it('treats any number of unknown or repeated closes as idempotent without ending the stream', async () => {
    const { server } = await fixture(true)
    const stream = await attach(server, { view: false })
    const { id } = stream.events.find((event) => event.name === 'stream')!.data as { id: string }
    const close = (subs: number[]) =>
      fetch(`${server.url}/api/events/${id}`, {
        method: 'POST',
        headers: { Origin: server.url },
        body: JSON.stringify({ subscribe: [], unsubscribe: subs }),
      }).then((response) => response.status)
    const range = (from: number) => Array.from({ length: 500 }, (_, index) => from + index)
    expect(await close(range(100))).toBe(200)
    expect(await close(range(600))).toBe(200)
    expect(await close(range(1100))).toBe(200)
    expect(await close(range(100))).toBe(200)
    expect(stream.connections()).toBe(1)
    await stream.close()
  })
  it('serializes subscription batches per stream so a cleanup close after a rejected pending open does not orphan a watch', async () => {
    const { server } = await fixture(true)
    const stream = await attach(server, { view: false })
    const { id } = stream.events.find((event) => event.name === 'stream')!.data as { id: string }
    const gate = Promise.withResolvers<void>()
    const watchStarted = Promise.withResolvers<void>()
    const stopped = vi.fn<() => void>()
    const watchDoc = server.harness.watchDoc.bind(server.harness)
    vi.spyOn(server.harness, 'watchDoc').mockImplementationOnce(async (...args) => {
      watchStarted.resolve()
      await gate.promise
      const watch = (await watchDoc(...args))!
      const stop = watch.stop.bind(watch)
      return Object.assign(watch, {
        stop: () => {
          stopped()
          return stop()
        },
      })
    })
    const openAbort = new AbortController()
    const rejectedOpen = fetch(`${server.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: server.url },
      signal: openAbort.signal,
      body: JSON.stringify({
        subscribe: [{ sub: 42, docs: ['pi.live'], view: false }],
        unsubscribe: [],
      }),
    }).catch(() => 'aborted')
    await watchStarted.promise
    openAbort.abort()
    expect(await rejectedOpen).toBe('aborted')
    const cleanup = fetch(`${server.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: server.url },
      body: JSON.stringify({ subscribe: [], unsubscribe: [42] }),
    })
    gate.resolve()
    expect((await cleanup).status).toBe(200)
    expect(stopped).toHaveBeenCalledOnce()
    await stream.close()
  })
  it('stops established watches immediately on stream close even while another open is stalled', async () => {
    const { server } = await fixture(true)
    const stream = await attach(server, { view: false })
    const { id } = stream.events.find((event) => event.name === 'stream')!.data as { id: string }
    const establishedStopped = vi.fn<() => void>()
    const stalledStopped = vi.fn<() => void>()
    const watchStarted = Promise.withResolvers<void>()
    const gate = Promise.withResolvers<void>()
    const watchDoc = server.harness.watchDoc.bind(server.harness)
    vi.spyOn(server.harness, 'watchDoc')
      .mockImplementationOnce(async (...args) => {
        const watch = (await watchDoc(...args))!
        const stop = watch.stop.bind(watch)
        return Object.assign(watch, {
          stop: () => {
            establishedStopped()
            return stop()
          },
        })
      })
      .mockImplementationOnce(async (...args) => {
        watchStarted.resolve()
        await gate.promise
        const watch = (await watchDoc(...args))!
        const stop = watch.stop.bind(watch)
        return Object.assign(watch, {
          stop: () => {
            stalledStopped()
            return stop()
          },
        })
      })
    expect(
      (
        await fetch(`${server.url}/api/events/${id}`, {
          method: 'POST',
          headers: { Origin: server.url },
          body: JSON.stringify({
            subscribe: [{ sub: 1, docs: ['pi.live'], view: false }],
            unsubscribe: [],
          }),
        })
      ).status,
    ).toBe(200)
    const stalled = fetch(`${server.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: server.url },
      body: JSON.stringify({
        subscribe: [{ sub: 2, docs: ['pi.live'], view: false }],
        unsubscribe: [],
      }),
    })
    await watchStarted.promise
    await server.api.close()
    expect(establishedStopped).toHaveBeenCalledOnce()
    expect(stalledStopped).not.toHaveBeenCalled()
    gate.resolve()
    await stalled.catch(() => {})
    await until(() => stalledStopped.mock.calls.length === 1)
    await stream.close()
  })
  it('marks superseded HTTP results and failures (including HTTP started before watch), recovers after HTTP 404, and stamps AbortError 500s', async () => {
    const { server } = await fixture(false, {
      race: `import { defineExtension } from '@earendil-works/pi-durable'

let releaseStale
let httpStalled = false
let failStale = false
let pollsAfterStall = 0
export default defineExtension({ name: 'race' })
export const actions = {
  mode: async (args) => {
    failStale = Boolean(args?.fail)
    httpStalled = false
    pollsAfterStall = 0
    return true
  },
  value: async (_args, ctx) => {
    if (ctx.device !== undefined) {
      httpStalled = true
      await new Promise((resolve) => { releaseStale = resolve })
      if (failStale) throw new Error('stale-failure')
      return 'stale-http'
    }
    if (httpStalled) pollsAfterStall++
    return 'A'
  },
  status: async () => ({ httpStalled, pollsAfterStall }),
  release: async () => {
    releaseStale?.()
    return true
  },
  abortError: async () => {
    const error = new Error('action aborted')
    error.name = 'AbortError'
    throw error
  },
}`,
    })
    const stream = await attach(server, { view: false })
    await until(() => stream.events.some((event) => event.name === 'stream'))
    const { id } = stream.events.find((event) => event.name === 'stream')!.data as { id: string }
    const read = { extension: 'race', action: 'value', args: null }
    const answers = () =>
      stream.events
        .filter((event) => event.name === 'read' && event.sub === 1)
        .map(
          (event) =>
            event.data as { result?: unknown; error?: string; status?: number; rev: number },
        )

    // 1. HTTP starts BEFORE watch opens; watch opens and publishes 'A'; late HTTP failure is marked superseded.
    await post(server, '/api/extensions/race/actions/mode', { args: { fail: true } })
    const earlyFail = post(server, '/api/extensions/race/actions/value', { args: null })
    await until(
      async () =>
        (
          (await post(server, '/api/extensions/race/actions/status', { args: null })).data
            .result as {
            httpStalled: boolean
          }
        ).httpStalled,
    )
    await fetch(`${server.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: server.url },
      body: JSON.stringify({ subscribe: [{ sub: 1, read, every: 250 }], unsubscribe: [] }),
    })
    await until(() => answers().length === 1)
    expect(answers()[0]).toEqual({ result: 'A', rev: expect.any(Number) })
    await post(server, '/api/extensions/race/actions/release', { args: null })
    const earlyReply = await earlyFail
    expect(earlyReply).toEqual({
      status: 500,
      data: { error: 'stale-failure', rev: expect.any(Number), superseded: true },
    })
    expect(answers()).toHaveLength(1)

    // 2. Stale HTTP 200 and stale HTTP 500 superseded by unchanged polls while watch is open.
    for (const { fail, expected } of [
      {
        fail: false,
        expected: {
          status: 200,
          data: { result: 'stale-http', rev: expect.any(Number), superseded: true },
        },
      },
      {
        fail: true,
        expected: {
          status: 500,
          data: { error: 'stale-failure', rev: expect.any(Number), superseded: true },
        },
      },
    ]) {
      await post(server, '/api/extensions/race/actions/mode', { args: { fail } })
      const stale = post(server, '/api/extensions/race/actions/value', { args: null })
      await until(async () => {
        const state = (await post(server, '/api/extensions/race/actions/status', { args: null }))
          .data.result as { httpStalled: boolean; pollsAfterStall: number }
        return state.httpStalled && state.pollsAfterStall >= 1
      })
      await post(server, '/api/extensions/race/actions/release', { args: null })
      expect(await stale).toEqual(expected)
      expect(answers()).toHaveLength(1)
    }

    // 3. Stamped HTTP 404 updates the shared read entry so recovery to the same value 'A' broadcasts over SSE.
    const lookup = server.extensions.action.bind(server.extensions)
    const spy = vi
      .spyOn(server.extensions, 'action')
      .mockImplementation((ext, key) =>
        ext === 'race' && key === 'value' ? undefined : lookup(ext, key),
      )
    const missing = await post(server, '/api/extensions/race/actions/value', { args: null })
    expect(missing).toEqual({
      status: 404,
      data: {
        error: 'Unknown action race/value (available: abortError, mode, release, status, value)',
        rev: expect.any(Number),
      },
    })
    await until(() => answers().length === 2)
    expect(answers()[1]).toEqual({
      error: 'Unknown action race/value (available: abortError, mode, release, status, value)',
      status: 404,
      rev: missing.data.rev,
    })
    spy.mockRestore()
    await until(() => answers().length === 3)
    expect(answers()[2].result).toBe('A')
    expect(answers()[2].rev).toBeGreaterThan(missing.data.rev as number)

    const aborted = await post(server, '/api/extensions/race/actions/abortError', { args: null })
    expect(aborted).toEqual({
      status: 500,
      data: { error: 'action aborted', rev: expect.any(Number) },
    })
    await stream.close()
  })
  it('delivers a readable 413 on an oversized subscription batch and keeps the stream usable for smaller follow-up batches', async () => {
    const { server } = await fixture(false, {
      probe: `import { defineExtension } from '@earendil-works/pi-durable'
export default defineExtension({ name: 'probe' })
export const actions = { value: async () => 'ok' }`,
    })
    const stream = await attach(server, { view: false })
    await until(() => stream.events.some((event) => event.name === 'stream'))
    const { id } = stream.events.find((event) => event.name === 'stream')!.data as { id: string }
    const oversized = await fetch(`${server.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: server.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscribe: [
          { sub: 1, read: { extension: 'probe', action: 'value', args: null } },
          { sub: 2, read: { extension: 'probe', action: 'value', args: 'x'.repeat(1_200_000) } },
        ],
        unsubscribe: [],
      }),
    })
    expect(oversized.status).toBe(413)
    expect(await oversized.json()).toEqual({ error: 'Request too large' })

    const small = await fetch(`${server.url}/api/events/${id}`, {
      method: 'POST',
      headers: { Origin: server.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscribe: [{ sub: 3, read: { extension: 'probe', action: 'value', args: null } }],
        unsubscribe: [],
      }),
    })
    expect(small.status).toBe(200)
    await until(() => stream.events.some((event) => event.name === 'read' && event.sub === 3))
    expect(stream.events.find((event) => event.name === 'read' && event.sub === 3)!.data).toEqual({
      result: 'ok',
      rev: expect.any(Number),
    })
    await stream.close()
  })
  it('runs logins in the models extension: prompt, answer, cancel, no credential leak, dead flows cancelled', async () => {
    const { server, options } = await fixture(false, {
      models: `export { default, actions, docs, userActions, traceSealed } from ${JSON.stringify(resolvePath('extensions/models/server.ts'))}`,
    })
    vi.spyOn(server.host.modelRuntime, 'getProvider').mockReturnValue({
      id: 'stub',
      auth: {
        apiKey: { name: 'Stub', login: async () => ({ key: '' }), resolve: async () => undefined },
      },
    } as unknown as ReturnType<typeof server.host.modelRuntime.getProvider>)
    let answered = ''
    vi.spyOn(server.host.modelRuntime, 'login').mockImplementation(
      async (_provider, _type, interaction) => {
        interaction.notify({ type: 'info', message: 'Stub login' })
        answered = await interaction.prompt({ type: 'secret', message: 'Enter key' })
        return { type: 'api_key', key: answered }
      },
    )
    const stream = await attach(server, { docs: ['models.login'] })
    const action = (name: string, args: unknown, conversationId = 1) =>
      post(server, `/api/extensions/models/actions/${name}`, { args, conversationId })
    const flows = async () =>
      (await server.harness.snapshot(Logins, 1 as ConversationId, context))?.flows ?? {}
    const login = async (conversationId = 1) => {
      const response = await action('login', { provider: 'stub', type: 'api_key' }, conversationId)
      expect(response.status).toBe(200)
      const flowId = String(response.data.result.flowId)
      await until(async () => (await flows())[flowId]?.prompt?.type === 'secret')
      return flowId
    }
    const first = await login()
    expect((await action('answer', { flowId: first, value: 'not-a-real-credential' })).status).toBe(
      200,
    )
    await until(async () => (await flows())[first].status === 'complete')
    expect(answered).toBe('not-a-real-credential')
    expect((await flows())[first]).toEqual({
      provider: 'stub',
      type: 'api_key',
      status: 'complete',
      events: [{ type: 'info', message: 'Stub login' }],
    })
    const blank = await login()
    expect((await action('answer', { flowId: blank, value: '' })).status).toBe(200)
    await until(async () => (await flows())[blank].status === 'complete')
    expect(answered).toBe('')
    // Logins are machine-wide: a flow started from any conversation lives on the root.
    const other = Number((await post(server, '/api/conversations', {})).data.id)
    const second = await login(other)
    expect((await action('cancel', { flowId: second })).status).toBe(200)
    await until(async () => (await flows())[second].status === 'cancel')
    expect((await flows())[second].prompt).toBeUndefined()
    expect((await action('answer', { flowId: second, value: 'late-credential' })).data).toEqual({
      error: 'Unknown login flow',
      rev: expect.any(Number),
    })
    // The call trace records answers, accepted or rejected, without their credentials.
    const answers = server.extensions.trace
      .query({ limit: 1000 })
      .filter((row) => row.name === 'models/answer')
    expect(answers.map(({ ok, args, result, error }) => ({ ok, args, result, error }))).toEqual([
      { ok: true, args: undefined, result: undefined, error: undefined },
      { ok: true, args: undefined, result: undefined, error: undefined },
      { ok: false, args: undefined, result: undefined, error: 'Error' },
    ])
    const trace = JSON.stringify(server.extensions.trace.query({ limit: 1000 }))
    expect(trace).not.toContain('not-a-real-credential')
    expect(trace).not.toContain('late-credential')
    expect(
      stream.events.some(
        (event) =>
          event.name === 'docOps' && (event.data as ServerEvents['docOps']).kind === 'models.login',
      ),
    ).toBe(true)
    expect(JSON.stringify(stream.events)).not.toContain('not-a-real-credential')
    expect(JSON.stringify(await flows())).not.toContain('not-a-real-credential')
    await stream.close()
    // A flow that dies with its process reads cancelled on the next start.
    await server.harness.commit(async (tx) => {
      ;(await tx.doc(Logins, 1 as ConversationId)).flows.dead = {
        provider: 'stub',
        type: 'api_key',
        status: 'running',
        prompt: { type: 'secret', message: 'Enter key' },
        events: [],
      }
    }, context)
    await server.vite.watcher.close()
    await server.close()
    servers.splice(servers.indexOf(server), 1)
    const reopened = await createServer(options)
    servers.push(reopened)
    expect(
      (await reopened.harness.snapshot(Logins, 1 as ConversationId, context))?.flows.dead,
    ).toEqual({ provider: 'stub', type: 'api_key', status: 'cancel', events: [] })
  })

  it('returns distinct actionable errors for unknown, disabled, failed, web-only and misspelled extension actions', async () => {
    const { server, options } = await fixture(true, {
      good: `import { defineExtension } from '@earendil-works/pi-durable'
export default defineExtension({ name: 'good' })
export const actions = { status: () => 'ok', ping: () => 'pong' }`,
      empty: `import { defineExtension } from '@earendil-works/pi-durable'
export default defineExtension({ name: 'empty' })`,
      broken: `throw new Error('boom during load')`,
      off: `import { defineExtension } from '@earendil-works/pi-durable'
export default defineExtension({ name: 'off' })
export const actions = { run: () => 'ok' }`,
      waiting: `import { defineExtension } from '@earendil-works/pi-durable'
export default defineExtension({ name: 'waiting' })
export const actions = { run: () => 'ok' }`,
    })
    const waitingApi = join(options.projectRoot, 'extensions/waiting/api.ts')
    await writeFile(waitingApi, "export const requires = ['off']\n")
    server.vite.watcher.emit('add', waitingApi)
    const settings = join(options.projectRoot, '.ultimate/settings.json')
    await writeFile(
      settings,
      JSON.stringify({
        extensions: { enable: ['good', 'empty', 'broken', 'waiting'], disable: ['off'] },
      }),
    )
    server.vite.watcher.emit('change', settings)
    await until(() => {
      const info = (name: string) => server.extensions.info().find((entry) => entry.name === name)
      return !server.extensions.action('off', 'run') && Boolean(info('waiting')?.offForMissing)
    })

    const cases: [string, string, string][] = [
      ['ghost', 'run', 'Unknown extension: ghost (cannot call ghost/run)'],
      ['off', 'run', 'Extension off is disabled: cannot call off/run'],
      ['waiting', 'run', 'Extension waiting is disabled (requires off): cannot call waiting/run'],
      ['broken', 'run', 'Extension broken failed to load: Error: boom during load'],
      ['web-only', 'run', 'Extension web-only has no server facet (cannot call web-only/run)'],
      ['good', 'typo', 'Unknown action good/typo (available: ping, status)'],
      ['empty', 'run', 'Unknown action empty/run (extension defines no actions)'],
    ]
    const signal = new AbortController().signal
    for (const [ext, action, expected] of cases) {
      const response = await post(server, `/api/extensions/${ext}/actions/${action}`, {
        args: null,
      })
      expect(response.status).toBe(404)
      expect(response.data.error).toContain(expected)
      await expect(server.extensions.invoke(ext, action, null, signal)).rejects.toThrow(expected)
    }
  })
})
