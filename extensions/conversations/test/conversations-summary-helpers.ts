import type { EntryId, Harness } from '@earendil-works/pi-durable'
import {
  fauxServer,
  post,
  prepareFauxServer,
  sourceCopy,
  temp,
  until,
} from '../../../test/helpers.ts'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import { defineExtension } from '@earendil-works/pi-durable'
import { afterEach, beforeAll, expect, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { generateSummary, Summaries, summaryBehavior, requestSummary } from '../summary.ts'
import { TitleChanged } from '../entries.shared.ts'

export const luna = { provider: 'openai-codex', id: 'gpt-6-luna', thinking: 'medium' } as const
const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
// Each test's servers close when it ends: closing every test's servers at once overruns the hook timeout under load.
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})
// One read-only copy of the source for every server here, instead of a copy per launch.
let ultimateRoot: string
beforeAll(async () => {
  ultimateRoot = await sourceCopy(await temp('ultimate-summary-source-'))
})
/** Waits for the test's gate, or gives up when the summary task is aborted, as when a failed test closes its server. */
export const held = (gate: Promise<void>, signal: AbortSignal) =>
  Promise.race([
    gate,
    new Promise<never>((_done, fail) =>
      signal.addEventListener('abort', () => fail(new Error('Closed')), { once: true }),
    ),
  ])
export const work = async (harness: Harness) =>
  (await harness.inspect(context)).tasks.filter(
    (task) => task.record.kind !== 'ultimate.automation-scheduler',
  )

export async function launch(subagents = false, initialIntent = false) {
  const home = await temp('ultimate-summary-')
  const projectRoot = join(home, 'project')
  await mkdir(join(projectRoot, '.ultimate/agents'), { recursive: true })
  // Only the extensions under test: each other one adds to every boot and reopen.
  const tested = ['conversations', ...(subagents ? ['subagents'] : [])]
  await writeFile(
    join(projectRoot, '.ultimate/settings.json'),
    JSON.stringify({
      extensions: {
        disable: (await readdir(join(ultimateRoot, 'extensions'), { withFileTypes: true }))
          .filter((entry) => entry.isDirectory() && !tested.includes(entry.name))
          .map((entry) => entry.name),
      },
    }),
  )
  if (subagents) {
    await writeFile(
      join(projectRoot, '.ultimate/agents/summary-child.md'),
      '---\nname: summary-child\ndescription: Summary test child\ntools: [summary_hold]\n---\nWait for release.\n',
    )
  }
  const options = {
    ultimateRoot,
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
  }
  let server = await fauxServer(options)
  servers.push(server)
  if (!initialIntent)
    await server.harness.commit(
      (tx) =>
        tx.appendEntry(server.root.id, {
          kind: 'pi.user',
          model: [{ role: 'user', content: 'Established context', timestamp: 1 }],
        }),
      context,
    )
  const generated = vi.fn<typeof generateSummary>(async () => ({
    activity: 'Added concise summaries to the sidebar.',
    title: 'Improve the conversation sidebar',
    summary: 'Added concise summaries to the sidebar.',
  }))
  const install = (registry = server.host.registry) => {
    vi.spyOn(server.host.modelRuntime, 'getAvailableSnapshot').mockImplementation(() => [
      server.host.faux!.getModel(),
      ...server.host.modelRuntime
        .getModels()
        .filter((model) => model.provider === 'openai-codex' && model.id === 'gpt-6-luna'),
    ])
    const existing = registry.snapshot().extension('conversations')!
    registry.install(
      defineExtension({
        ...existing,
        ...summaryBehavior(
          {
            harness: () => server.harness,
            metadata: Metadata,
            userHome: server.host.userHome,
            projectSettings: async () => ({}),
            notice: () => {},
            modelRuntime: {
              getAvailableSnapshot: () =>
                server.host.modelRuntime
                  .getModels()
                  .filter(
                    (model) => model.provider === 'openai-codex' && model.id === 'gpt-6-luna',
                  ),
            },
          },
          generated,
        ),
      }),
    )
  }
  install()
  const read = () => server.harness.snapshot(Summaries, server.root.id, context)
  const exchange = async () => {
    const before = (await read())?.lastAnswer
    server.host.faux!.setResponses([fauxAssistantMessage('A finished answer.')])
    const submission = await server.root.submit(
      { type: 'input', content: 'Improve this conversation.' },
      context,
    )
    expect((await submission.wait(context)).status).toBe('done')
    await until(async () => (await read())?.lastAnswer !== before && !(await read())?.pending)
  }
  return {
    get server() {
      return server
    },
    generated,
    spawn: (answer: EntryId) =>
      server.harness.commit(
        (tx) =>
          requestSummary(
            tx,
            {
              harness: () => server.harness,
              metadata: Metadata,
              userHome: server.host.userHome,
              projectSettings: async () => ({}),
              notice: () => {},
              modelRuntime: server.host.modelRuntime,
            },
            server.root.id,
            { reason: 'spawn', answer, agent: 'scout', task: 'Continue the plan.' },
            luna,
          ),
        context,
      ),
    entries: async (id = server.root.id) =>
      (await server.harness.commit((tx) => tx.scanEntries({ conversationId: id }, 200), context))
        .items,
    titleChanges: async (id = server.root.id) =>
      (
        await server.harness.commit((tx) => tx.scanEntries({ conversationId: id }, 100), context)
      ).items.filter((entry) => TitleChanged.is(entry)),
    install,
    read,
    exchange,
    action: (name: string, title?: string) =>
      post(server, `/api/extensions/conversations/actions/${name}`, {
        args: { id: server.root.id, ...(title !== undefined && { title }) },
      }),
    reopen: async () => {
      await server.close()
      servers.splice(servers.indexOf(server), 1)
      const prepared = await prepareFauxServer(options)
      install(prepared.host.registry)
      // go() returns the opened harness, whose close() would replace the server's and leave Vite running.
      server = { ...prepared, ...(await prepared.go()), close: () => prepared.close() }
      servers.push(server)
    },
  }
}
