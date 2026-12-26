import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { ConversationId } from '@earendil-works/pi-durable'
import { InboxDoc, LiveDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ToolExecutionApi } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import type { createBashTool } from '@earendil-works/pi-durable/tools'
import codingTools from '../../server.ts'
import { sweepEarlierProcesses } from '../../background.ts'
import { BackgroundGroups } from '../../api.ts'
import { BackgroundEndedEntry } from '../../refs.ts'
import { Subagents } from '../../../subagents/api.ts'
import { context } from '../../../../server/harness.ts'
import { groupAlive, groupTarget, spawnGroup, stopGroup } from '../../../../lib/process-group.ts'
import { fauxServer, post, removeTemp, temp, until } from '../../../../test/helpers.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
let directory: string
const servers: Server[] = []
const started: number[] = []

beforeEach(async () => {
  directory = await temp('ultimate-background-')
})
afterEach(async () => {
  const [closing, home, groups] = [servers.splice(0), directory, started.splice(0)]
  for (const server of closing) await server.close()
  await sweepEarlierProcesses(join(home, 'home'), () => false)
  await until(() => groups.every((pgid) => !groupAlive(pgid)))
  await removeTemp(home)
})

/** Boot this test's server in its body: a boot slowed by other files' boots counts against the test, not a hook. */
async function boot() {
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    home: join(directory, 'home'),
    userHome: directory,
  })
  servers.push(server)
  return server
}

async function background(server: Server, conversation: ConversationId, command: string) {
  server.host.faux!.setResponses([
    fauxAssistantMessage([fauxToolCall('bash', { command, background: true })], {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('Started'),
  ])
  const handle = (await server.harness.conversation(conversation, context))!
  await (await handle.submit({ type: 'input', content: 'Start it' }, context)).wait(context)
  const view = await handle.context(context)
  const text = JSON.stringify(
    view.entries.filter((entry: { kind: string }) => entry.kind === 'pi.tool-result').at(-1)?.model,
  )
  const pgid = Number(/process group (\d+)/.exec(text)![1])
  started.push(pgid)
  return { pgid, log: /Output: ([^\\]+)/.exec(text)![1] }
}

const create = async (server: Server) =>
  (await post(server, '/api/conversations', {})).data.id as ConversationId
const conversationAction = (server: Server, name: string, ids: number[]) =>
  post(server, `/api/extensions/conversations/actions/${name}`, { args: { ids } })
const record = (server: Server, id: ConversationId, name: string) =>
  server.harness.commit(async (tx) => {
    const groups = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
    groups.started[id] = [name]
  }, context)
const groupsOf = async (server: Server, id: number) =>
  readdir(join(server.host.home, 'background', String(id))).catch(() => [])

it('starts a command in its own group, logs its output and stops by the returned group', async () => {
  const server = await boot()
  const id = await create(server)
  const { pgid, log } = await background(server, id, 'echo ready; echo oops >&2; exec sleep 300')
  expect(log.startsWith(join(server.host.home, 'background', String(id)))).toBe(true)
  await until(async () => (await readFile(log, 'utf8')) === 'ready\noops\n')
  expect(groupAlive(pgid)).toBe(true)
  process.kill(groupTarget(pgid), 'SIGTERM')
  await until(() => !groupAlive(pgid))
  await until(async () => !(await groupsOf(server, id)).some((file) => file.endsWith('.pid')))
})

it('wakes the idle conversation once, with its exit code and log tail, when a background command ends', async () => {
  const server = await boot()
  const id = await create(server)
  const go = join(directory, 'go')
  await background(
    server,
    id,
    `until [ -e '${go}' ]; do sleep 0.05; done; seq 1 30; echo failing >&2; exit 3`,
  )
  server.host.faux!.setResponses([fauxAssistantMessage('Saw it fail')])
  await writeFile(go, '')
  const handle = (await server.harness.conversation(id, context))!
  const ended = async () =>
    (await handle.context(context)).entries.filter(
      (entry: { kind: string }) => entry.kind === 'coding-tools.background-ended',
    )
  await until(async () => (await ended()).length === 1)
  const [entry] = await ended()
  if (!BackgroundEndedEntry.is(entry)) throw new Error('Not a background-ended entry')
  expect(entry.data).toMatchObject({ exitCode: 3, signal: null })
  expect(entry.data.tail.split('\n')).toEqual([
    ...Array.from({ length: 19 }, (_, i) => String(i + 12)),
    'failing',
  ])
  expect(JSON.stringify(entry.model)).toContain('exited with code 3')
  await until(async () =>
    JSON.stringify((await handle.context(context)).entries.at(-1)?.model).includes('Saw it fail'),
  )
  await until(async () => !(await groupsOf(server, id)).some((file) => file.endsWith('.pid')))
  expect(await ended()).toHaveLength(1)
})

it('concluding stops the groups started before it, and a resumed conversation keeps its new ones', async () => {
  const server = await boot()
  const [concluded, other] = [await create(server), await create(server)]
  const before = await background(server, concluded, 'exec sleep 300')
  const untouched = await background(server, other, 'exec sleep 300')
  expect((await conversationAction(server, 'conclude', [concluded])).status).toBe(200)
  await until(() => !groupAlive(before.pgid))
  await until(async () => (await groupsOf(server, concluded)).length === 0)
  expect((await conversationAction(server, 'resume', [concluded])).status).toBe(200)
  const after = await background(server, concluded, 'exec sleep 300')
  expect((await conversationAction(server, 'conclude', [other])).status).toBe(200)
  await until(() => !groupAlive(untouched.pgid))
  expect(groupAlive(after.pgid)).toBe(true)
})

it('stops the new group when the commit that records it fails', async () => {
  const home = join(directory, 'direct')
  const bash = codingTools({
    home,
    userHome: directory,
    harness: undefined as never,
    images: undefined as never,
    implement: () => {},
    need: (() => ({ concludedIn: async () => new Set() })) as never,
    notice: () => {},
    skills: () => [],
    emit: (async () => undefined) as never,
    onOpen: () => {},
    react: () => {},
  }).tools!.find((tool) => tool.name === 'bash') as ReturnType<typeof createBashTool>
  const spawned: number[] = []
  const api = {
    conversationId: 7,
    env: new NodeExecutionEnv({ cwd: directory }),
    commit: async () => {
      const groups = join(home, 'background', '7')
      const pidFile = (await readdir(groups)).find((file) => file.endsWith('.pid'))!
      spawned.push(Number(await readFile(join(groups, pidFile), 'utf8')))
      started.push(...spawned)
      expect(groupAlive(spawned[0])).toBe(true)
      throw new Error('aborted by the conclusion')
    },
  } as unknown as ToolExecutionApi
  await expect(
    bash.execute({ command: 'exec sleep 300', background: true } as never, api, context),
  ).rejects.toThrow('aborted by the conclusion')
  expect(spawned).toHaveLength(1)
  expect(groupAlive(spawned[0])).toBe(false)
  expect(
    (await readdir(join(home, 'background', '7'))).every((file) => !file.endsWith('.pid')),
  ).toBe(true)
})

it('stops on open what an earlier process recorded and keeps its own', async () => {
  const server = await boot()
  const id = await create(server)
  const own = await background(server, id, 'exec sleep 300')
  const earlier = join(server.host.home, 'background', '999')
  await mkdir(earlier, { recursive: true })
  const leftover = spawnGroup('sleep', ['300'], { pidFile: join(earlier, '1234567-x.pid') })
  const leftoverPid = leftover.child.pid!
  try {
    await sweepEarlierProcesses(server.host.home)
    expect(groupAlive(leftoverPid)).toBe(false)
    expect(groupAlive(own.pgid)).toBe(true)
  } finally {
    await stopGroup(leftoverPid, { leader: leftover })
  }
})

it('tells the owner on open that a restart stopped its background group, once', async () => {
  const server = await boot()
  const id = await create(server)
  const earlier = join(server.host.home, 'background', String(id))
  await mkdir(earlier, { recursive: true })
  const name = '1234567-left'
  await writeFile(join(earlier, `${name}.cmd`), 'pnpm dev')
  await writeFile(join(earlier, `${name}.log`), 'listening\n')
  const leftover = spawnGroup('sleep', ['300'], { pidFile: join(earlier, `${name}.pid`) })
  const pgid = leftover.child.pid!
  started.push(pgid)
  try {
    await record(server, id, name)
    await server.close()
    servers.splice(0)
    const reopened = await boot()
    reopened.host.faux!.setResponses([fauxAssistantMessage('Rerunning it')])
    const again = (await reopened.harness.conversation(id, context))!
    const ended = async () =>
      (await again.context(context)).entries.filter((entry) => BackgroundEndedEntry.is(entry))
    await until(async () => (await ended()).length === 1)
    expect(groupAlive(pgid)).toBe(false)
    const [notice] = await ended()
    if (!BackgroundEndedEntry.is(notice)) throw new Error('Not a background-ended entry')
    expect(notice.data).toMatchObject({
      pgid,
      command: 'pnpm dev',
      signal: 'restart',
      tail: 'listening',
    })
    expect(JSON.stringify(notice.model)).toContain(
      `Background process group ${pgid} was stopped when Ultimate restarted: pnpm dev.`,
    )
    await again.waitForIdle(context)
    expect(await ended()).toHaveLength(1)
    expect(await groupsOf(reopened, id)).toEqual([`${name}.log`])

    await writeFile(join(earlier, '7654321-gone.cmd'), 'pnpm watch')
    await record(reopened, id, '7654321-gone')
    await reopened.close()
    servers.splice(0)
    const third = await boot()
    third.host.faux!.setResponses([fauxAssistantMessage('Noted')])
    const last = (await third.harness.conversation(id, context))!
    const stoppedAgain = async () =>
      (await last.context(context)).entries.filter((entry) => BackgroundEndedEntry.is(entry))
    await until(async () => (await stoppedAgain()).length === 2)
    await last.waitForIdle(context)
    const notices = await stoppedAgain()
    expect(notices.map((entry) => (entry.data as { command: string }).command)).toEqual([
      'pnpm dev',
      'pnpm watch',
    ])
    expect(JSON.stringify(notices[1].model)).toContain(
      'Background process group was stopped when Ultimate restarted: pnpm watch.',
    )
    expect(await groupsOf(third, id)).toEqual([])
  } finally {
    await stopGroup(pgid, { leader: leftover })
  }
})

async function installRunnerAgent() {
  const agents = join(directory, '.ultimate', 'agents')
  await mkdir(agents, { recursive: true })
  await writeFile(
    join(agents, 'runner.md'),
    `---\nname: runner\ndescription: Test runner with bash and subagent\ntools: [bash, subagent]\nisolate: none\nsummaries: false\n---\nRun commands as instructed.\n`,
  )
}

function scriptedRoute(server: Server) {
  const messageText = (content: unknown): string =>
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content
            .map((part) => (part && typeof part === 'object' && 'text' in part ? part.text : ''))
            .join('')
        : ''
  const route = (ctx: { messages: { role: string; content: unknown }[] }) => {
    server.host.faux!.appendResponses([route])
    const last = ctx.messages.at(-1)!
    const text = messageText(last.content)
    if (last.role === 'user') {
      const subagentMatch = /(?:^|\n)SUBAGENT (.+)$/m.exec(text)
      if (subagentMatch)
        return fauxAssistantMessage([fauxToolCall('subagent', JSON.parse(subagentMatch[1]))], {
          stopReason: 'toolUse',
        })
      const bgMatch = /(?:^|\n)BG (.+)$/m.exec(text)
      if (bgMatch)
        return fauxAssistantMessage(
          [fauxToolCall('bash', { command: bgMatch[1], background: true })],
          { stopReason: 'toolUse' },
        )
      const fgMatch = /(?:^|\n)FG (.+)$/m.exec(text)
      if (fgMatch)
        return fauxAssistantMessage([fauxToolCall('bash', { command: fgMatch[1] })], {
          stopReason: 'toolUse',
        })
      if (text.startsWith('Background process group '))
        return fauxAssistantMessage('Background finished')
      return fauxAssistantMessage(`Ack: ${text}`)
    }
    return fauxAssistantMessage(`Done: ${text}`)
  }
  server.host.faux!.setResponses([route])
}

async function pgidsOf(server: Server, conversation: ConversationId) {
  const handle = (await server.harness.conversation(conversation, context))!
  const view = await handle.context(context)
  const found: number[] = []
  for (const entry of view.entries) {
    if (entry.kind !== 'pi.tool-result') continue
    const result = entry.model?.[0] as { toolName?: string } | undefined
    if (result?.toolName !== 'bash') continue
    const match = /process group (\d+)/.exec(JSON.stringify(entry.model))
    if (match) found.push(Number(match[1]))
  }
  return found
}

async function lastToolResult(server: Server, conversation: ConversationId) {
  const handle = (await server.harness.conversation(conversation, context))!
  const view = await handle.context(context)
  return view.entries.findLast((entry) => entry.kind === 'pi.tool-result')?.model?.[0] as
    | { isError?: boolean; content?: { type: string; text?: string }[] }
    | undefined
}

async function backgroundEndedCount(server: Server, conversation: ConversationId) {
  const handle = (await server.harness.conversation(conversation, context))!
  const view = await handle.context(context)
  return view.entries.filter((entry) => BackgroundEndedEntry.is(entry)).length
}

it("stopping a subagent stops its background groups without waking it, keeps its own subagent's, and a later message works again", async () => {
  await installRunnerAgent()
  const server = await boot()
  scriptedRoute(server)
  const parentId = await create(server)
  const parent = (await server.harness.conversation(parentId, context))!
  const grandchildGo = join(directory, 'grandchild-go')

  await (
    await parent.submit(
      {
        type: 'input',
        content: `SUBAGENT ${JSON.stringify({ action: 'start', agent: 'runner', task: 'BG exec sleep 300' })}`,
      },
      context,
    )
  ).wait(context)
  const firstChildren = Object.values(
    (await server.harness.snapshot(Subagents, parentId, context))!.agents,
  )
  const childId = firstChildren[0].conversationId

  await (
    await parent.submit(
      {
        type: 'input',
        content: `SUBAGENT ${JSON.stringify({ action: 'start', agent: 'runner', task: 'BG exec sleep 300' })}`,
      },
      context,
    )
  ).wait(context)
  const siblingId = Object.values(
    (await server.harness.snapshot(Subagents, parentId, context))!.agents,
  ).find((agent) => agent.conversationId !== childId)!.conversationId

  await (
    await parent.submit(
      {
        type: 'input',
        content: `SUBAGENT ${JSON.stringify({
          action: 'message',
          id: childId,
          text: `SUBAGENT ${JSON.stringify({ action: 'start', agent: 'runner', task: `BG until [ -e '${grandchildGo}' ]; do sleep 0.02; done; echo grandchild-ok` })}`,
        })}`,
      },
      context,
    )
  ).wait(context)
  const grandchildId = Object.values(
    (await server.harness.snapshot(Subagents, childId, context))!.agents,
  )[0].conversationId

  const [childPgid] = await pgidsOf(server, childId)
  const [grandchildPgid] = await pgidsOf(server, grandchildId)
  const [siblingPgid] = await pgidsOf(server, siblingId)
  started.push(childPgid, grandchildPgid, siblingPgid)
  expect(groupAlive(childPgid)).toBe(true)
  expect(groupAlive(grandchildPgid)).toBe(true)
  expect(groupAlive(siblingPgid)).toBe(true)

  await (
    await parent.submit(
      {
        type: 'input',
        content: `SUBAGENT ${JSON.stringify({ action: 'stop', id: childId })}`,
      },
      context,
    )
  ).wait(context)
  expect(await lastToolResult(server, parentId)).toMatchObject({
    isError: false,
    content: [{ type: 'text', text: `Stopped ${childId}.` }],
  })

  expect(groupAlive(childPgid)).toBe(false)
  expect(groupAlive(grandchildPgid)).toBe(true)
  expect(groupAlive(siblingPgid)).toBe(true)
  await until(async () => (await groupsOf(server, childId)).length === 0)
  const childHandle = (await server.harness.conversation(childId, context))!
  const grandchildHandle = (await server.harness.conversation(grandchildId, context))!
  await childHandle.waitForIdle(context)
  expect(await backgroundEndedCount(server, childId)).toBe(0)
  await writeFile(grandchildGo, '')
  await until(async () => (await backgroundEndedCount(server, grandchildId)) === 1)
  await grandchildHandle.waitForIdle(context)
  expect(JSON.stringify((await grandchildHandle.context(context)).entries.at(-1)?.model)).toContain(
    'Background finished',
  )

  const go = join(directory, 'after-stop')
  await (
    await parent.submit(
      {
        type: 'input',
        content: `SUBAGENT ${JSON.stringify({
          action: 'message',
          id: childId,
          text: `BG until [ -e '${go}' ]; do sleep 0.02; done; echo resumed-ok; exit 0`,
        })}`,
      },
      context,
    )
  ).wait(context)
  const nextPgids = await pgidsOf(server, childId)
  expect(nextPgids).toHaveLength(2)
  started.push(nextPgids[1])
  await writeFile(go, '')
  await until(async () => (await backgroundEndedCount(server, childId)) === 1)
  await until(async () =>
    JSON.stringify((await childHandle.context(context)).entries.at(-1)?.model).includes(
      'Background finished',
    ),
  )
  const childView = await childHandle.context(context)
  const ended = childView.entries.find((entry) => BackgroundEndedEntry.is(entry))!
  expect(ended.data).toMatchObject({ exitCode: 0, tail: 'resumed-ok' })
})

it('a background command exiting right as its subagent is stopped does not wake or keep the subagent running', async () => {
  await installRunnerAgent()
  const server = await boot()
  scriptedRoute(server)
  const parentId = await create(server)
  const parent = (await server.harness.conversation(parentId, context))!
  const go = join(directory, 'race-go')

  await (
    await parent.submit(
      {
        type: 'input',
        content: `SUBAGENT ${JSON.stringify({
          action: 'start',
          agent: 'runner',
          task: `BG until [ -e '${go}' ]; do sleep 0.02; done; exit 0`,
        })}`,
      },
      context,
    )
  ).wait(context)
  const childId = Object.values(
    (await server.harness.snapshot(Subagents, parentId, context))!.agents,
  )[0].conversationId
  const [pgid] = await pgidsOf(server, childId)
  started.push(pgid)

  await (
    await parent.submit(
      {
        type: 'input',
        content: `SUBAGENT ${JSON.stringify({
          action: 'message',
          id: childId,
          text: 'FG sleep 30',
          background: true,
        })}`,
      },
      context,
    )
  ).wait(context)
  await until(
    async () => (await server.harness.snapshot(LiveDoc, childId, context))?.run !== undefined,
  )

  await writeFile(go, '')
  await until(async () =>
    ((await server.harness.snapshot(InboxDoc, childId, context))?.items ?? []).some(
      (item) => item.mode !== 'write' && item.entry?.kind === BackgroundEndedEntry.kind,
    ),
  )

  await (
    await parent.submit(
      {
        type: 'input',
        content: `SUBAGENT ${JSON.stringify({ action: 'stop', id: childId })}`,
      },
      context,
    )
  ).wait(context)
  expect(await lastToolResult(server, parentId)).toMatchObject({
    isError: false,
    content: [{ type: 'text', text: `Stopped ${childId}.` }],
  })

  expect((await server.harness.snapshot(LiveDoc, childId, context))?.run).toBeUndefined()
  expect((await server.harness.snapshot(InboxDoc, childId, context))?.items ?? []).toEqual([])
  await (await server.harness.conversation(childId, context))!.waitForIdle(context)
  expect(await backgroundEndedCount(server, childId)).toBe(0)
})

it('a restart before a stopped group is gone does not wake the conversation it was stopped in', async () => {
  const server = await boot()
  const [stopped, running] = [await create(server), await create(server)]
  for (const id of [stopped, running]) {
    await mkdir(join(server.host.home, 'background', String(id)), { recursive: true })
    await writeFile(
      join(server.host.home, 'background', String(id), `1234567-${id}.cmd`),
      'pnpm dev',
    )
  }
  await record(server, running, `1234567-${running}`)
  await server.close()
  servers.splice(0)
  const reopened = await boot()
  reopened.host.faux!.setResponses([fauxAssistantMessage('Rerunning it')])
  await until(async () => (await backgroundEndedCount(reopened, running)) === 1)
  await until(async () => (await groupsOf(reopened, stopped)).length === 0)
  expect(await backgroundEndedCount(reopened, stopped)).toBe(0)
})
