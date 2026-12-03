import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { configure, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { context } from '../server/harness.ts'
import { Metadata } from '../server/metadata.ts'
import { Messages } from '../extensions/messages/api.ts'
import { Branch, Roots } from '../extensions/lineage/api.ts'
import { rootOf } from '../extensions/lineage/server.ts'
import { Standing } from '../extensions/subagents/api.ts'
import { Family } from '../extensions/models/api.ts'
import { parseDefinition } from '../lib/agents.ts'
import { fauxServer, seedTally, sourceCopy, temp, removeTemp, until, post } from './helpers.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
const servers: Server[] = []
const homes: string[] = []
// Run the file's tests sequentially: five fixture boots on one worker delayed each other by 7-22 s under bounded load;
// sequential boots took 2-7 s. Close each test's servers and remove its home when it ends: one afterAll closing all ten
// and removing ten source copies took over 5 s under load, as each synchronous SQLite close blocks the event loop.
afterEach(async () => {
  const closing = servers.splice(0)
  const taken = homes.splice(0)
  await Promise.all(closing.map((server) => server.close()))
  await Promise.all(taken.map(removeTemp))
})
function textOf(content: unknown): string {
  return typeof content === 'string'
    ? content
    : ((content as { type: string; text?: string }[]) ?? [])
        .flatMap((p) => (p.type === 'text' ? [p.text!] : []))
        .join('')
}
async function fixture(onRequest?: (text: string, home: string) => Promise<void>) {
  const home = await temp('ultimate-agent-')
  homes.push(home)
  const root = await sourceCopy(home)
  // The repository's overlays append its own rules (and the coordinator's pins a Claude Code model no test can run); tests write their own.
  await rm(join(root, '.ultimate/agents/coordinator.md'))
  await rm(join(root, '.ultimate/agents/ultimate.md'))
  await mkdir(join(home, '.ultimate/agents'), { recursive: true })
  await writeFile(
    join(home, '.ultimate/agents/dice.md'),
    '---\nname: dice\ndescription: Dice\nresident: true\ntools: [message]\n---\nAnswer concisely.',
  )
  await writeFile(
    join(root, '.ultimate/settings.json'),
    JSON.stringify({ summaryModel: 'unavailable/test' }),
  )
  // @ultimate's definition names web_search and web_fetch, which come with the default-off parallel.
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['parallel'] } }),
  )
  const requests: string[] = []
  const open = async () => {
    const server = await fauxServer({
      ultimateRoot: root,
      home: join(home, 'state'),
      userHome: home,
      // The first model is the default; the second reasons, so a definition can pin a thinking level.
      faux: fauxProvider({ models: [{ id: 'faux-1' }, { id: 'faux-think', reasoning: true }] }),
    })
    servers.push(server)
    const route: FauxResponseFactory = async (transcript) => {
      server.host.faux!.appendResponses([route])
      const last = transcript.messages.findLast((message) => message.role !== 'system')!
      const text = textOf(last.content)
      requests.push(text)
      await onRequest?.(text, home)
      // A command is any input since the last answer, not only the last one: a late message from an earlier branch
      // can join the same request after it, and the command would never run.
      const command =
        transcript.messages
          .slice(transcript.messages.findLastIndex((message) => message.role === 'assistant') + 1)
          .filter((message) => message.role === 'user')
          .map((message) => textOf(message.content))
          .find((input) => /^(BRANCH|CODE|SEND) /.test(input)) ?? ''
      if (command.startsWith('BRANCH '))
        return fauxAssistantMessage([fauxToolCall('branch', JSON.parse(command.slice(7)))], {
          stopReason: 'toolUse',
        })
      if (command.startsWith('CODE '))
        return fauxAssistantMessage([fauxToolCall('codemode', { code: command.slice(5) })], {
          stopReason: 'toolUse',
        })
      if (command.startsWith('SEND '))
        return fauxAssistantMessage([fauxToolCall('message', JSON.parse(command.slice(5)))], {
          stopReason: 'toolUse',
        })
      return fauxAssistantMessage(
        last.role === 'toolResult' ? `Tool result: ${text}` : `Answer: ${text}`,
      )
    }
    server.host.faux!.setResponses([route])
    return server
  }
  const server = await open()
  const subagents = {
    standing: async (name: string, _ctx: typeof context) => {
      const response = await post(server, '/api/extensions/subagents/actions/standing', {
        args: { name },
      })
      expect(response.status).toBe(200)
      return response.data.result as ConversationId
    },
  }
  return { home, root, server, subagents, requests, open }
}
/** A model Pi knows, on a provider with no login in tests. */
const dead = 'anthropic/claude-opus-5.5'
async function entries(server: Server, id: ConversationId) {
  return server.harness.commit(
    async (tx) => (await tx.scanEntries({ conversationId: id }, 1000)).items,
    context,
  )
}
async function log(server: Server) {
  return (await server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context))?.messages ?? []
}
async function ask(server: Server, id: ConversationId, text: string) {
  const conversation = (await server.harness.conversation(id, context))!
  await (await conversation.submit({ type: 'input', content: text }, context)).wait(context)
}

it('ships a resident Ultimate definition with valid tools; standing addresses create recipients and name both sides', async () => {
  const f = await fixture()
  const definition = parseDefinition(
    await readFile(resolve('agents/ultimate.md'), 'utf8'),
    'ultimate',
  )
  expect(definition.resident).toBe(true)
  const ultimate = await f.subagents.standing('ultimate', context)
  const agent = await (await f.server.harness.conversation(ultimate, context))!.agent(context)
  // mcp exists only while mcpServers names a server; the fixture configures none.
  expect(agent.tools.map((tool) => tool.name).toSorted()).toEqual(
    definition.tools!.filter((name) => name !== 'mcp').toSorted(),
  )
  // debug is deferred: @ultimate names it, the root agent does not get it.
  expect(definition.tools).toContain('debug')
  const rootTools = (await f.server.root.agent(context)).tools.map((tool) => tool.name)
  expect(rootTools).not.toContain('branch')
  expect(rootTools).not.toContain('debug')
  // A resident definition has its conversation from the open, before anything addresses it.
  const opened = (await f.server.harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.dice
  expect(opened).toEqual(expect.any(Number))
  await ask(f.server, ultimate, 'SEND ' + JSON.stringify({ to: '@dice', text: 'Roll' }))
  await until(() =>
    f.requests.some((text) => text.startsWith(`Message from #${ultimate} (@ultimate):`)),
  )
  const dice = (await f.server.harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))!.dice
  expect(dice).toBe(opened)
  expect((await entries(f.server, dice)).some((entry) => entry.kind === 'board.message')).toBe(true)
  await f.server.harness.waitForIdle(context)
  expect((await entries(f.server, ultimate)).some((entry) => entry.kind === 'board.reply')).toBe(
    false,
  )
  expect(
    (await (await f.server.harness.conversation(dice, context))!.agent(context)).tools.map(
      (tool) => tool.name,
    ),
  ).not.toContain('branch')
})

// Regression: a branch @ultimate started through codemode's lineage action got a plain prompt, so its answer never
// reached @ultimate. The action is gone; agents start branches with the `branch` tool.
it('has no lineage action that starts a branch without routing its answer', async () => {
  const f = await fixture()
  await seedTally(f.server.harness)
  const ultimate = await f.subagents.standing('ultimate', context)
  await ask(
    f.server,
    ultimate,
    `CODE return await tools.action({extension: 'lineage', action: 'branch', args: { from: 1, prompt: 'Via action', isolated: false }})`,
  )
  const result = (await entries(f.server, ultimate)).findLast(
    (entry) => entry.kind === 'pi.tool-result',
  )!
  expect(JSON.stringify(result.model)).toContain('Unknown action lineage/branch')
  expect(
    (await entries(f.server, ROOT_CONVERSATION_ID)).some((entry) =>
      JSON.stringify(entry).includes('Via action'),
    ),
  ).toBe(false)
})

it('starts a lineage branch with a message input and caller attribution, returns its answer, and selects roots', async () => {
  const f = await fixture()
  await seedTally(f.server.harness)
  const ultimate = await f.subagents.standing('ultimate', context)
  // A project overlay pins the coordinator's model; `max` exceeds what the model supports and clamps to `high`. Its
  // `addTools` loads the deferred `debug`, though the coordinator has no tool list.
  const overlay = join(f.root, '.ultimate/agents/coordinator.md')
  await writeFile(
    overlay,
    '---\nname: coordinator\nmodel: faux/faux-think\nthinking: max\naddTools: [debug]\n---\n',
  )
  await ask(
    f.server,
    ultimate,
    'BRANCH ' + JSON.stringify({ prompt: 'Explore the task', isolated: false }),
  )
  await until(async () =>
    (await log(f.server)).some((m) => m.from === ultimate && m.text === 'Explore the task'),
  )
  const message = (await log(f.server)).find((m) => m.text === 'Explore the task')!
  const branch = message.to as ConversationId
  await until(async () =>
    (await log(f.server)).some((m) => m.from === branch && m.to === ultimate && m.report === true),
  )
  expect(await f.server.harness.snapshot(Branch, branch, context)).toMatchObject({
    branch: { from: 1, intent: 'Explore the task' },
  })
  expect(
    (await entries(f.server, branch)).filter((entry) => entry.kind === 'board.message'),
  ).toMatchObject([{ data: { from: ultimate, text: 'Explore the task', reply: false } }])
  expect(await f.server.harness.snapshot(Metadata, branch, context)).toMatchObject({
    title: 'Explore the task',
    label: 'coordinator',
  })
  expect(
    (await entries(f.server, ROOT_CONVERSATION_ID)).some((entry) =>
      JSON.stringify(entry).includes(`started by #${ultimate} (@ultimate)`),
    ),
  ).toBe(true)
  const other = await f.server.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  await seedTally(f.server.harness, other.id)
  await f.server.harness.commit(async (tx) => {
    ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots.push(other.id)
  }, context)
  await ask(
    f.server,
    ultimate,
    'BRANCH ' + JSON.stringify({ prompt: 'Ambiguous', isolated: false }),
  )
  expect(f.requests.some((text) => text.includes(`Choose a root. Roots: #1, #${other.id}`))).toBe(
    true,
  )
  await ask(
    f.server,
    ultimate,
    'BRANCH ' + JSON.stringify({ prompt: 'Invalid', root: 999, isolated: false }),
  )
  expect((await log(f.server)).some((m) => m.text === 'Invalid')).toBe(false)
  await ask(
    f.server,
    ultimate,
    'BRANCH ' + JSON.stringify({ prompt: 'Explicit root', root: other.id, isolated: false }),
  )
  await until(async () => (await log(f.server)).some((m) => m.text === 'Explicit root'))
  expect(await rootOf({ harness: () => f.server.harness }, branch, context)).toBe(1)
  // A branch caller's tree wins over an ambiguous project root list.
  const branchConversation = (await f.server.harness.conversation(branch, context))!
  const configured = await branchConversation.agent(context)
  const coordinator = parseDefinition(
    await readFile(resolve('agents/coordinator.md'), 'utf8'),
    'coordinator',
  )
  expect(coordinator.resident).not.toBe(true)
  expect(coordinator.tools).toBeUndefined()
  expect(coordinator.model).toBeUndefined()
  expect(configured.instructions).toBe(coordinator.instructions)
  expect(configured.model).toEqual({ provider: 'faux', modelId: 'faux-think' })
  expect(configured.thinkingLevel).toBe('high')
  expect(configured.tools.map((tool) => tool.name)).toContain('debug')
  expect(configured.tools.map((tool) => tool.name)).not.toContain('branch')
  const agentBranch = (await f.server.root.agent(context)).deferred.find(
    (tool) => tool.name === 'branch',
  )!
  await f.server.harness.commit(
    (tx) => configure(tx, branch, { modelTools: { add: [agentBranch] } }),
    context,
  )
  // A user definition without a pin: the branch starts on the default model, never on a root model that lost its
  // login (rog, 2026-10-25: branches inherited the root's OpenRouter model after its login was removed).
  await f.server.harness.commit(
    (tx) =>
      configure(tx, ROOT_CONVERSATION_ID, { model: { provider: 'openrouter', modelId: dead } }),
    context,
  )
  await rm(overlay)
  await writeFile(
    join(f.home, '.ultimate/agents/coordinator.md'),
    '---\nname: coordinator\ndescription: Custom coordinator\n---\nUse the project procedure.',
  )
  await ask(f.server, branch, 'BRANCH ' + JSON.stringify({ prompt: 'Same tree', isolated: false }))
  await until(async () => (await log(f.server)).some((m) => m.text === 'Same tree'))
  const sameTree = (await log(f.server)).find((m) => m.text === 'Same tree')!
  expect(
    await f.server.harness.snapshot(Branch, sameTree.to as ConversationId, context),
  ).toMatchObject({ branch: { from: 1 } })
  const overridden = await (await f.server.harness.conversation(
    sameTree.to as ConversationId,
    context,
  ))!.agent(context)
  expect(overridden.instructions).toBe('Use the project procedure.')
  const rootAgent = await f.server.root.agent(context)
  expect(overridden.model).toEqual({ provider: 'faux', modelId: 'faux-1' })
  expect(overridden.thinkingLevel).toBe(rootAgent.thinkingLevel)
  expect(overridden.tools.map((tool) => tool.name)).toEqual(
    configured.tools.map((tool) => tool.name).filter((name) => name !== 'debug'),
  )
  // The branch's later run (woken by its child's reply) routes its answer to its starter as a note.
  await until(async () =>
    (await log(f.server)).some(
      (m) =>
        m.from === branch &&
        m.to === ultimate &&
        m.text ===
          `Tool result: Branch #${sameTree.to} · Same tree started; message ${sameTree.id} sent.`,
    ),
  )
  await until(async () =>
    (await entries(f.server, ultimate)).some((entry) =>
      JSON.stringify(entry).includes(`Branch #${sameTree.to} · Same tree started`),
    ),
  )
  await f.server.harness.commit(async (tx) => {
    ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots = []
  }, context)
  await ask(f.server, ultimate, 'BRANCH ' + JSON.stringify({ prompt: 'No roots', isolated: false }))
  // The refusal is a tool result in @ultimate's transcript; a note may join the same request after it.
  await until(async () =>
    (await entries(f.server, ultimate)).some((entry) =>
      JSON.stringify(entry).includes('Choose a root. Roots: (none)'),
    ),
  )
})

it('refreshes standing definitions for numeric-address deliveries', async () => {
  const f = await fixture()
  const dice = await f.subagents.standing('dice', context)
  await writeFile(
    join(f.home, '.ultimate/agents/dice.md'),
    '---\nname: dice\ndescription: Dice\nresident: true\ntools: [message]\n---\nEdited numeric recipient.',
  )
  await ask(
    f.server,
    f.server.root.id,
    'SEND ' + JSON.stringify({ to: `#${dice}`, text: 'Fresh delivery' }),
  )
  await until(async () =>
    (await log(f.server)).some(
      (m) => m.to === dice && m.text === 'Fresh delivery' && m.state === 'delivered',
    ),
  )
  expect(await (await f.server.harness.conversation(dice, context))!.agent(context)).toMatchObject({
    instructions: 'Edited numeric recipient.',
  })
  await f.server.harness.waitForIdle(context)
})

it('keeps Ultimate answers to messages replies out of the log, including after reopen', async () => {
  const f = await fixture()
  const ultimate = await f.subagents.standing('ultimate', context)
  const resident = (await f.server.harness.conversation(ultimate, context))!
  const before = await log(f.server)
  const receipt = await resident.submit(
    {
      type: 'input',
      requestId: 'board-reply:quiet',
      content: 'Branch result',
      entry: {
        kind: 'board.reply',
        data: { id: 100, re: 99, from: 1, text: 'Branch result', failed: false },
      },
    },
    context,
  )
  expect(await receipt.wait(context)).toMatchObject({ status: 'done' })
  expect(
    (await entries(f.server, ultimate)).some((entry) =>
      JSON.stringify(entry).includes('Answer: Branch result'),
    ),
  ).toBe(true)
  expect(await log(f.server)).toEqual(before)
  await f.server.close()
  servers.splice(servers.indexOf(f.server), 1)
  const reopened = await f.open()
  expect(await log(reopened)).toEqual(before)
})

it('notes an @ultimate overlay as changed instructions and applies its additions', async () => {
  const f = await fixture()
  const ultimate = await f.subagents.standing('ultimate', context)
  await ask(f.server, ultimate, 'first')
  const overlay = join(f.home, '.ultimate/agents/ultimate.md')
  await writeFile(overlay, '---\nname: ultimate\naddTools: [write]\n---\n\nWrite notes freely.\n')
  await ask(f.server, ultimate, 'second')
  const agent = await (await f.server.harness.conversation(ultimate, context))!.agent(context)
  expect(agent.instructions).toMatch(
    /^You are Ultimate[\s\S]*\n\n## User additions\n\nWrite notes freely\.$/,
  )
  // A Messages refresh applies the definition's tools, the overlay's included.
  await f.subagents.standing('ultimate', context)
  const refreshed = await (await f.server.harness.conversation(ultimate, context))!.agent(context)
  expect(refreshed.tools.map((tool) => tool.name)).toContain('write')
  const [note] = (await entries(f.server, ultimate)).filter(
    (entry) => entry.kind === 'prompt.build',
  )
  expect(note.data).toEqual({ instructions: ['~/.ultimate/agents/ultimate.md'] })
  // Removing the overlay drops its additions and is named as an instruction change.
  await rm(overlay)
  await ask(f.server, ultimate, 'third')
  expect(await agentInstructions(f, ultimate)).not.toContain('## User additions')
  const [latest] = (await entries(f.server, ultimate)).filter(
    (entry) => entry.kind === 'prompt.build',
  )
  expect(latest.data).toEqual({ instructions: ['~/.ultimate/agents/ultimate.md (removed)'] })
})

async function agentInstructions(f: Awaited<ReturnType<typeof fixture>>, id: ConversationId) {
  return (await (await f.server.harness.conversation(id, context))!.agent(context)).instructions
}

it('re-applies an updated @ultimate definition on a typed input and notes changed instructions once', async () => {
  const f = await fixture()
  const ultimate = await f.subagents.standing('ultimate', context)
  const notes = async () =>
    (await entries(f.server, ultimate)).filter((entry) => entry.kind === 'prompt.build')
  const instructions = async () =>
    (await (await f.server.harness.conversation(ultimate, context))!.agent(context)).instructions
  // The first run records what it saw silently.
  await ask(f.server, ultimate, 'first')
  expect(await notes()).toEqual([])
  const path = join(f.root, 'agents/ultimate.md')
  await writeFile(path, (await readFile(path, 'utf8')) + '\nNew rule: delegate extensions.\n')
  await writeFile(join(f.root, 'docs/subagents.md'), 'Changed docs.\n')
  // A typed input, not a Messages delivery, picks up the new definition.
  await ask(f.server, ultimate, 'second')
  expect(await instructions()).toContain('New rule: delegate extensions.')
  const [note] = await notes()
  expect(note.data).toEqual({ instructions: ['agents/ultimate.md'], docs: ['docs/subagents.md'] })
  expect(note.model?.[0]?.content).toContain('Instructions changed: agents/ultimate.md')
  // The note comes once per change.
  await ask(f.server, ultimate, 'third')
  expect(await notes()).toHaveLength(1)
  // A definition a Messages delivery already applied, and a removed doc, are still named.
  await writeFile(path, (await readFile(path, 'utf8')) + '\nMessages rule.\n')
  await rm(join(f.root, 'docs/worktrees.md'))
  await f.subagents.standing('ultimate', context)
  expect(await instructions()).toContain('Messages rule.')
  await ask(f.server, ultimate, 'fourth')
  // Entries come newest first.
  expect((await notes())[0].data).toEqual({
    instructions: ['agents/ultimate.md'],
    docs: ['docs/worktrees.md (removed)'],
  })
  // Other conversations never get it.
  await writeFile(path, (await readFile(path, 'utf8')) + '\nAnother rule.\n')
  await ask(f.server, ROOT_CONVERSATION_ID, 'root')
  expect(
    (await entries(f.server, ROOT_CONVERSATION_ID)).some(
      (entry) =>
        entry.kind === 'prompt.build' && JSON.stringify(entry.data).includes('instructions'),
    ),
  ).toBe(false)
})

it('switches a conversation whose pinned model lost its login to its definition pin at the next input, with a notice', async () => {
  const f = await fixture()
  await writeFile(
    join(f.home, '.ultimate/agents/dice.md'),
    '---\nname: dice\ndescription: Dice\nresident: true\nmodel: faux/faux-think\ntools: [message]\n---\nAnswer concisely.',
  )
  const dice = await f.subagents.standing('dice', context)
  // The model it ran on lost its login (rog, 2026-10-25: conversations stuck on OpenRouter after its logout).
  await f.server.harness.commit(
    (tx) => configure(tx, dice, { model: { provider: 'openrouter', modelId: dead } }),
    context,
  )
  await ask(f.server, dice, 'roll')
  const agent = await (await f.server.harness.conversation(dice, context))!.agent(context)
  expect(agent.model).toEqual({ provider: 'faux', modelId: 'faux-think' })
  const fallbacks = (await entries(f.server, dice)).filter((e) => e.kind === 'models.fallback')
  expect(fallbacks.map((e) => e.data)).toEqual([
    { from: `openrouter/${dead}`, to: 'faux/faux-think', reason: 'pin' },
  ])
  // The run answered on the switched model, and a model with a login is left alone.
  expect(f.requests).toContain('roll')
  await ask(f.server, dice, 'again')
  expect((await entries(f.server, dice)).filter((e) => e.kind === 'models.fallback')).toHaveLength(
    1,
  )
})

it('moves a conversation whose model was renamed away to its family model, with a notice', async () => {
  const f = await fixture()
  await writeFile(
    join(f.home, '.ultimate/settings.json'),
    JSON.stringify({
      extensions: { enable: ['parallel'] },
      modelFamilies: { families: { fast: { model: 'faux/faux-think' } } },
    }),
  )
  const created = await post(f.server, '/api/conversations', {})
  const id = created.data.id as ConversationId
  // ultimate-v2, 2026-12-03: the gateway renamed gw/claude-code/opus to gw/claude-opus-5-5; its provider and login
  // stayed, the families moved, and branches still holding the old id failed every run.
  const renamedAway = async () =>
    f.server.harness.commit(async (tx) => {
      await configure(tx, id, { model: { provider: 'faux', modelId: 'renamed-away' } })
      ;(await tx.doc(Family, id)).name = 'fast'
    }, context)
  const model = async () =>
    (await (await f.server.harness.conversation(id, context))!.agent(context)).model
  const fallbacks = async () =>
    (await entries(f.server, id)).filter((e) => e.kind === 'models.fallback')
  const runtime = f.server.host.modelRuntime
  const getModel = runtime.getModel.bind(runtime)
  const loaded = runtime.getAvailableSnapshot()
  const catalog = vi.spyOn(runtime, 'getModel')
  const snapshot = vi.spyOn(runtime, 'getAvailableSnapshot')
  // Mid-refresh, a gateway's catalog can miss a model its family still names (a static sibling restored before the
  // dynamic list): the family has not moved on, so the conversation keeps its model and nothing is written.
  await f.server.harness.commit(async (tx) => {
    await configure(tx, id, { model: { provider: 'faux', modelId: 'faux-think' } })
    ;(await tx.doc(Family, id)).name = 'fast'
  }, context)
  catalog.mockImplementation((provider, modelId) =>
    modelId === 'faux-think' ? undefined : getModel(provider, modelId),
  )
  snapshot.mockReturnValue(loaded.filter((listed) => listed.id !== 'faux-think'))
  await ask(f.server, id, 'during refresh')
  catalog.mockRestore()
  expect(await model()).toEqual({ provider: 'faux', modelId: 'faux-think' })
  expect(await fallbacks()).toEqual([])
  // Its family names another model: it follows the family, ahead of the same id on another login.
  await renamedAway()
  snapshot.mockReturnValue([...loaded, { ...loaded[0], provider: 'other', id: 'renamed-away' }])
  await ask(f.server, id, 'roll')
  snapshot.mockRestore()
  expect(await model()).toEqual({ provider: 'faux', modelId: 'faux-think' })
  expect(f.requests).toContain('roll')
  expect((await fallbacks()).map((e) => e.data)).toEqual([
    { from: 'faux/renamed-away', to: 'faux/faux-think', reason: 'family', gone: true },
  ])
  expect((await fallbacks())[0].model?.[0]?.content).toContain('no longer exists here')
  expect((await f.server.harness.snapshot(Family, id, context))?.name).toBe('fast')
})

it('keeps a model whose login check is pending or failed, and never trades a subscription for a pay-per-token login', async () => {
  const f = await fixture()
  const dice = await f.subagents.standing('dice', context)
  const fallbacks = async () =>
    (await entries(f.server, dice)).filter((e) => e.kind === 'models.fallback')
  const model = async () =>
    (await (await f.server.harness.conversation(dice, context))!.agent(context)).model
  const runtime = f.server.host.modelRuntime
  // omarchy-config, 2026-10-26: a Claude Code login the snapshot briefly lost switched @ultimate to a paid API key.
  // A fresh check that still finds the login, or that fails, is no evidence: the model stays and nothing is said.
  await f.server.harness.commit(
    (tx) => configure(tx, dice, { model: { provider: 'openrouter', modelId: dead } }),
    context,
  )
  const check = vi
    .spyOn(runtime, 'checkAuth')
    .mockRejectedValue(new Error('claude auth status timed out'))
  await ask(f.server, dice, 'failed')
  // Checked once, off the commit line; the placement keeps the model without checking again.
  expect(check).toHaveBeenCalledTimes(1)
  // A failed check is inconclusive and kept only for that input: the next input checks again.
  check.mockClear()
  check.mockResolvedValue({ type: 'api_key' })
  await ask(f.server, dice, 'pending')
  expect(check).toHaveBeenCalledTimes(1)
  expect(await model()).toEqual({ provider: 'openrouter', modelId: dead })
  expect(await fallbacks()).toEqual([])
  check.mockRestore()
  // #534457/543286: with the claude-code provider not loaded during an outage, its login type was unknown, so the
  // subscription rule did not apply and a conversation moved to a pay-per-token provider. A provider that is not
  // registered is no evidence of a missing login: the model stays and nothing is said.
  const unloaded = { provider: 'not-loaded', modelId: 'faux-1' }
  await f.server.harness.commit((tx) => configure(tx, dice, { model: unloaded }), context)
  await ask(f.server, dice, 'unloaded')
  expect(await model()).toEqual(unloaded)
  expect(await fallbacks()).toEqual([])
  // A subscription whose login is really gone takes neither the pay-per-token default nor any first model in the
  // list: it keeps its model and asks once.
  const subscription = { provider: 'openai-codex', modelId: 'gpt-6.1-sol' }
  await f.server.harness.commit((tx) => configure(tx, dice, { model: subscription }), context)
  await ask(f.server, dice, 'subscription')
  await ask(f.server, dice, 'again')
  expect(await model()).toEqual(subscription)
  expect((await fallbacks()).map((e) => e.data)).toEqual([
    { from: 'openai-codex/gpt-6.1-sol', reason: 'none' },
  ])
})
