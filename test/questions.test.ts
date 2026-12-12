import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { apis, eventHost, temp, until, createTestExtensionHost } from './helpers.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { configure, InboxDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { context, prepareHarness } from '../server/harness.ts'
import type { OpenHost } from '../server/harness.ts'
import type { ActionContext } from '../server/actions.ts'
import messagesExtension, { actions as messageActions } from '../extensions/messages/server.ts'
import { Started } from '../extensions/messages/addresses.ts'
import { Messages, MessagesApi } from '../extensions/messages/api.ts'
import { Concluded } from '../extensions/conversations/api.ts'
import { MessageEntry } from '../extensions/entries/api.ts'
import type { Message, Question } from '../extensions/messages/api.ts'
import { checkQuestions, openQuestionsNote } from '../extensions/messages/questions.ts'
import { answerText } from '../lib/question-answers.ts'
import { Standing } from '../extensions/subagents/api.ts'
import type { SubagentsService } from '../extensions/subagents/api.ts'
import { landingPending, Workspaces } from '../extensions/workspaces/workspaces.ts'

const hosts: OpenHost[] = []
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.close()
})

const decisions: Question[] = [
  {
    text: 'Scope',
    kind: 'choice',
    ref: '1',
    options: [
      { label: 'all of it', key: 'a', recommended: true },
      { label: 'the format only', key: 'b' },
    ],
  },
  {
    text: 'Suites',
    kind: 'multi',
    ref: '2',
    options: [
      { label: 'unit', key: 'a', recommended: true },
      { label: 'e2e', key: 'b' },
      { label: 'lint', key: 'c', recommended: true },
    ],
  },
  { text: 'Land it?', kind: 'confirm', ref: '3' },
  { text: 'How finished is it?', kind: 'scale', ref: '4', scale: { min: 1, max: 5 } },
  { text: 'Name', kind: 'text', ref: '5' },
]

async function fixture() {
  const home = await temp('ultimate-messages-questions-')
  const prepared = await prepareHarness({
    home,
    ultimateRoot: home,
    userHome: home,
    faux: fauxProvider(),
  })
  let opened: OpenHost
  const services = new Map<string, unknown>()
  const openers: (() => Promise<void>)[] = []
  const closers: (() => Promise<void>)[] = []
  const events = eventHost(() => opened.harness, 'messages')
  openers.push(async () => void (await events.start()))
  closers.push(async () => void (await events.stop()))
  const host = createTestExtensionHost({
    ...prepared,
    userHome: home,
    projectSettings: async () => ({}),
    harness: () => opened.harness,
    ...apis(services),
    doc: () => undefined,
    onOpen: (fn: () => Promise<void>) => openers.push(fn),
    onClose: (fn: () => Promise<void>) => closers.push(fn),
    emit: events.emit,
    react: events.react,
    notice: (message: string) => {
      throw new Error(message)
    },
  })
  // Messages’ core dependencies: no standing agents to list, no worktrees, no concluded conversations.
  services.set('subagents', { residents: async () => [] } satisfies Partial<SubagentsService>)
  services.set('workspaces', {
    doc: Workspaces,
    landingPending,
    settleLanded: async () => {},
    get: async () => undefined,
  })
  services.set('conversations', {
    concludedIn: async () => new Set(),
    concludedOnceIn: async () => new Set(),
    ownerIn: async (_tx: unknown, id: unknown) => id,
  })
  prepared.registry.install(messagesExtension(host))
  const observed: string[] = []
  /** Runs with each input the agent reads, as an agent's tool calls would during its turn. */
  let heard: ((text: string) => Promise<unknown>) | undefined
  const route: FauxResponseFactory = async (transcript) => {
    prepared.faux!.appendResponses([route])
    const last = transcript.messages.at(-1)!
    const text = typeof last.content === 'string' ? last.content : ''
    observed.push(text)
    await heard?.(text)
    if (last.role === 'user' && text.startsWith('SEND ')) {
      const { to, ...args } = JSON.parse(text.slice(5))
      return fauxAssistantMessage(
        [to === 'user' ? fauxToolCall('ask', args) : fauxToolCall('message', { to, ...args })],
        { stopReason: 'toolUse' },
      )
    }
    return fauxAssistantMessage([fauxText('Sent.')])
  }
  prepared.faux!.setResponses([route])
  opened = await prepared.open()
  hosts.push(opened)
  for (const fn of openers) await fn()
  const log = async () => (await opened.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context))!
  // Settled: every event reacted to and every task done, deliveries included.
  const settled = () =>
    until(
      async () =>
        (await events.settled()) &&
        (await opened.harness.commit(
          async (tx) =>
            (await tx.scanTasks({}, 1000)).items.every((task) => task.state.status === 'terminal'),
          context,
        )),
    )
  const entries = async (id: ConversationId) =>
    (
      await opened.harness.commit((tx) => tx.scanEntries({ conversationId: id }, 1000), context)
    ).items.toSorted((a, b) => a.id - b.id)
  /** A new conversation registered as the standing @ultimate. */
  const ultimate = async () => {
    const conversation = await opened.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    const agent = await opened.root.agent(context)
    await opened.harness.commit(async (tx) => {
      await configure(tx, conversation.id, { model: agent.model, tools: agent.tools })
      ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = conversation.id
    }, context)
    return conversation.id
  }
  const type = async (id: ConversationId, content: string) => {
    const conversation = (await opened.harness.conversation(id, context))!
    return (await conversation.submit({ type: 'input', content }, context)).wait(context)
  }
  /** @ultimate's `ask` call with `args`; the message it sent, or the tool's error. */
  const ask = async (id: ConversationId, args: Record<string, unknown>) => {
    await type(id, `SEND ${JSON.stringify({ to: 'user', ...args })}`)
    await settled()
    const call = (await entries(id)).findLast((entry) => entry.kind === 'pi.tool-result')
    const result = call?.model?.[0] as unknown as
      | { isError?: boolean; content: { text?: string }[] }
      | undefined
    return {
      error: result?.isError ? result.content.map((part) => part.text).join('') : undefined,
      message: (await log()).messages.findLast((m) => m.from === id && m.to === 'user'),
    }
  }
  const writer = { device: 'test browser', login: 'test user' }
  const action = (conversationId?: number) =>
    ({
      host,
      conversationId,
      device: writer,
      writer,
      signal: new AbortController().signal,
    }) as ActionContext
  const answer = (args: Parameters<typeof messageActions.answer>[0]) =>
    messageActions.answer(args, action())
  const dismiss = (messageId: number) => messageActions.dismiss({ messageId }, action())
  const settle = (by: number, args: { messageId: number; text: string; dismiss?: boolean }) =>
    messageActions.settle(args, action(by))
  /** An open card-less question, as one asked before ask required questions. */
  const plain = (from: ConversationId, text: string) =>
    opened.harness.commit(async (tx) => {
      const doc = await tx.doc(Messages, ROOT_CONVERSATION_ID)
      const message: Message = {
        id: doc.next++,
        from,
        to: 'user' as const,
        text,
        at: Date.now(),
        reply: true,
        state: 'delivered' as const,
      }
      doc.messages.push(message)
      return message
    }, context)
  /** A branch that @ultimate `by` started. */
  const branch = async (by: ConversationId) => {
    const conversation = await opened.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    const agent = await opened.root.agent(context)
    await opened.harness.commit(async (tx) => {
      await configure(tx, conversation.id, { model: agent.model, tools: agent.tools })
      ;(await tx.doc(Started, conversation.id)).by = by
    }, context)
    return conversation.id
  }
  return {
    opened,
    hear: (fn: typeof heard) => (heard = fn),
    ultimate,
    branch,
    type,
    ask,
    plain,
    answer,
    dismiss,
    settle,
    service: host.need(MessagesApi),
    delivered: async (id: ConversationId) =>
      (await entries(id)).findLast((entry) => MessageEntry.is(entry))?.data,
    conclude: (id: ConversationId) =>
      opened.harness.commit(async (tx) => {
        await events.emit(tx, Concluded, { conversations: [id], by: 'user' })
      }, context),
    writer,
    log,
    entries,
    observed,
    settled,
  }
}

describe('questions on a message', () => {
  it('are stored as the tool validated them, only on an ask', async () => {
    const f = await fixture()
    const id = await f.ultimate()
    const sent = await f.ask(id, { text: 'Decide these.', questions: decisions })
    expect(sent.error).toBeUndefined()
    expect(sent.message).toMatchObject({ state: 'delivered', reply: true, questions: decisions })
    const cardless = await f.ask(id, { text: 'FYI' })
    expect(cardless.error).toContain('questions')
    // To a conversation, never: questions are the user's card.
    const other = await f.opened.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    const toConversation = await f.ask(id, { to: `#${other.id}`, text: 'Hi', questions: decisions })
    expect(toConversation.error).toContain('questions')
    expect((await f.log()).messages.filter((m) => m.questions)).toHaveLength(1)
  })

  it('refuses questions the card could not answer, naming the question', async () => {
    const f = await fixture()
    const id = await f.ultimate()
    const refused = async (questions: unknown, reason: string) => {
      const { error } = await f.ask(id, { text: 'Decide.', questions })
      expect(error).toContain(reason)
    }
    await refused([], 'at least one question')
    await refused(
      [{ text: 'One?', kind: 'choice', options: [{ label: 'only' }] }],
      'question 1 needs at least two options',
    )
    await refused(
      [{ text: 'One?', kind: 'choice', ref: '3', options: [{ label: 'a' }, { label: ' a ' }] }],
      'question 3 repeats an option label',
    )
    await refused(
      [
        {
          text: 'One?',
          kind: 'choice',
          options: [
            { label: 'x', key: 'a' },
            { label: 'y', key: 'a' },
          ],
        },
      ],
      'repeats an option key',
    )
    await refused(
      [{ text: 'One?', kind: 'choice', options: [{ label: 'x' }, { label: 'Something else' }] }],
      'offers "Something else…" itself',
    )
    await refused([{ text: '  ', kind: 'confirm' }], 'question 1 has no text')
    await refused(
      [{ text: 'One?', kind: 'choice', options: [{ label: 'x' }, { label: ' ' }] }],
      'has an option without a label',
    )
    await refused([{ text: 'Rate', kind: 'scale' }], 'needs scale')
    await refused([{ text: 'Rate', kind: 'scale', scale: { min: 1, max: 20 } }], 'at most 10 steps')
    await refused(
      [
        { text: 'Same', kind: 'confirm', ref: '1' },
        { text: 'Same', kind: 'confirm', ref: '2' },
      ],
      "repeats another question's text",
    )
    await refused(
      [
        { text: 'A', kind: 'confirm', ref: '1' },
        { text: 'B', kind: 'confirm', ref: '1' },
      ],
      "repeats another question's ref",
    )
    // A schema miss is the tool's own error.
    await refused([{ text: 'One?', kind: 'ranking' }], 'kind')
    expect((await f.log()).messages.filter((m) => m.to === 'user')).toHaveLength(0)
  })

  it('answers in the message numbering for every kind, with a note after the answers', async () => {
    const f = await fixture()
    const id = await f.ultimate()
    const { message } = await f.ask(id, { text: 'Decide these.', questions: decisions })
    await expect(
      f.answer({ messageId: message!.id, answers: [{ question: 'Unknown', answer: 'Yes' }] }),
    ).rejects.toThrow('Unknown question')
    await expect(
      f.answer({
        messageId: message!.id,
        answers: [
          { question: 'Scope', answer: 'all of it' },
          { question: 'Scope', answer: 'the format only' },
        ],
      }),
    ).rejects.toThrow('Unknown question')
    await expect(f.answer({ messageId: message!.id, answers: [] })).rejects.toThrow(
      'Invalid answers',
    )
    const response = {
      answers: [
        { question: 'Scope', answer: 'the format only' },
        { question: 'Suites', answer: ['unit', 'lint'] },
        { question: 'Land it?', answer: 'Yes' },
        { question: 'How finished is it?', answer: '4' },
        { question: 'Name', answer: 'Questions' },
      ],
      note: 'Also rename the tab.',
    }
    const submit = {
      messageId: message!.id,
      answers: response.answers.map((answer) => ({ ...answer, extra: true })),
      note: ` ${response.note} `,
    }
    const raced = await Promise.allSettled([f.answer(submit), f.answer(submit)])
    expect(raced.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    await f.settled()
    const reply = (await f.log()).messages.find((m) => m.re === message!.id)!
    expect(reply.text).toBe(
      '1b. Scope: the format only\n\n2a,c. Suites: unit, lint\n\n3: Yes\n\n4: 4\n\n5: Questions\n\nNote: Also rename the tab.',
    )
    expect(reply.response).toEqual(response)
    const delivered = await f.delivered(id)
    expect(delivered).toMatchObject({ id: reply.id, text: reply.text, ...f.writer })
    expect(delivered?.response).toEqual(response)
    expect((await f.log()).messages.find((m) => m.id === message!.id)?.state).toBe('answered')
    expect(f.observed.some((text) => text.includes('2a,c. Suites: unit, lint'))).toBe(true)
    await expect(
      f.answer({ messageId: message!.id, answers: [{ question: 'Scope', answer: 'all of it' }] }),
    ).rejects.toThrow('These questions are no longer open')
  })

  it('sends a note on its own, and free text for a message without questions', async () => {
    const f = await fixture()
    const id = await f.ultimate()
    const { message } = await f.ask(id, { text: 'Decide these.', questions: decisions })
    await expect(f.answer({ messageId: message!.id, answers: [], note: '  ' })).rejects.toThrow(
      'Invalid answers',
    )
    const note = 'Later, after the demo.'
    await f.answer({ messageId: message!.id, note })
    await f.settled()
    const noteReply = { text: note, response: { answers: [], note } }
    expect((await f.log()).messages.find((m) => m.re === message!.id)).toMatchObject(noteReply)
    expect(await f.delivered(id)).toMatchObject(noteReply)
    const plain = await f.plain(id, 'What should the tab be called?')
    expect(plain.questions).toBeUndefined()
    await expect(f.answer({ messageId: plain.id, text: '  ' })).rejects.toThrow('Invalid answers')
    await expect(f.answer({ messageId: plain.id, text: 'x', note: 'y' })).rejects.toThrow(
      'Invalid answers',
    )
    const { id: reply } = await f.answer({ messageId: plain.id, text: ' Questions ' })
    const freeText = (await f.log()).messages.find((m) => m.id === reply)
    expect(freeText).toMatchObject({ from: 'user', re: plain.id, text: 'Questions' })
    expect(freeText).not.toHaveProperty('response')
    await f.settled()
    const delivered = await f.delivered(id)
    expect(delivered).toMatchObject({ id: reply, text: 'Questions' })
    expect(delivered).not.toHaveProperty('response')
    await expect(f.answer({ messageId: plain.id, text: 'Again' })).rejects.toThrow(
      'These questions are no longer open',
    )
  })

  it("keeps @ultimate's open message open until its card answers it, naming it by its questions", async () => {
    const f = await fixture()
    const id = await f.ultimate()
    const { message } = await f.ask(id, { text: 'Decide these.', questions: decisions })
    await f.type(
      f.opened.root.id,
      `SEND ${JSON.stringify({ to: `#${id}`, text: 'Unrelated update' })}`,
    )
    await f.settled()
    expect((await f.log()).messages.find((m) => m.id === message!.id)?.state).toBe('delivered')
    await f.type(id, 'Something else entirely')
    const typed = await f.entries(id)
    const note = typed.findLast((entry) => entry.kind === 'board.open')!
    expect(note.data).toEqual({ ids: [message!.id] })
    expect(note.model?.[0]?.content).toMatch(
      new RegExp(
        `^Open questions to the user.*\\n- message ${message!.id}: questions 1\\. Scope; 2\\. Suites; 3\\. Land it\\?; 4\\. How finished is it\\?; 5\\. Name \\(asked just now\\)\\n`,
        's',
      ),
    )
    expect(typed[typed.indexOf(note) + 1]).toMatchObject({ kind: 'board.message' })
    await f.answer({ messageId: message!.id, answers: [{ question: 'Land it?', answer: 'No' }] })
    expect((await f.log()).messages.find((m) => m.id === message!.id)?.state).toBe('answered')
    await f.settled()
    const count = (await f.entries(id)).filter((entry) => entry.kind === 'board.open').length
    await f.type(id, 'Thanks')
    expect((await f.entries(id)).filter((entry) => entry.kind === 'board.open')).toHaveLength(count)
  })

  it('adds the open questions note once until the open set changes', async () => {
    const f = await fixture()
    const id = await f.ultimate()
    const first = (await f.ask(id, { text: 'First?', questions: [decisions[2]] })).message!
    await f.type(id, 'One')
    await f.type(id, 'Two')
    const afterTwo = (await f.entries(id)).filter((entry) => entry.kind === 'board.open')
    expect(afterTwo).toHaveLength(1)
    expect(afterTwo[0].data).toEqual({ ids: [first.id] })
    expect(afterTwo[0].model?.[0]?.content).toContain(
      "\nThey wait in the user's Inbox; this list repeats when it changes, or once a day.",
    )
    const second = (await f.ask(id, { text: 'Second?', questions: [decisions[2]] })).message!
    expect((await f.entries(id)).filter((entry) => entry.kind === 'board.open')).toHaveLength(1)
    await f.type(id, 'Three')
    const afterSecondAsk = (await f.entries(id)).filter((entry) => entry.kind === 'board.open')
    expect(afterSecondAsk.map((entry) => entry.data)).toEqual([
      { ids: [first.id] },
      { ids: [first.id, second.id] },
    ])
  })

  it('repeats the unchanged open questions note after a queued compaction or a day', async () => {
    const f = await fixture()
    const id = await f.ultimate()
    await f.ask(id, { text: 'First?', questions: [decisions[2]] })
    await f.type(id, 'One')
    const now = Date.now()
    const note = (at: number, queuedCompaction = false) =>
      f.opened.harness.commit(async (tx) => {
        const inbox = await tx.doc(InboxDoc, id)
        if (queuedCompaction)
          inbox.items.push({
            id: 7,
            mode: 'write',
            entry: { kind: 'pi.compaction', head: 1 },
          } as never)
        const result = await openQuestionsNote(tx, id, at)
        if (queuedCompaction) inbox.items.pop()
        return result
      }, context)
    expect(await note(now)).toBeUndefined()
    expect(await note(now, true)).toBeDefined()
    expect(await note(now)).toBeUndefined()
    expect(await note(now + 24 * 60 * 60_000)).toBeDefined()
  })

  it('dismisses without waking the asker and only accepts an explicit reopen once', async () => {
    const f = await fixture()
    const watcher = await f.ultimate()
    const id = await f.branch(watcher)
    const first = (await f.ask(id, { text: 'Keep it running?', questions: [decisions[2]] }))
      .message!
    const second = (
      await f.ask(watcher, {
        text: 'Which layout?',
        questions: [{ text: 'Layout?', kind: 'text' }],
      })
    ).message!
    const before = (await f.entries(id)).filter((entry) => entry.kind === 'pi.assistant').length
    const { id: note } = await f.dismiss(first.id)
    await f.settled()
    const log = (await f.log()).messages
    expect(log.find((m) => m.id === first.id)?.state).toBe('dismissed')
    expect(log.find((m) => m.id === second.id)?.state).toBe('delivered')
    expect(log.find((m) => m.id === note)).toMatchObject({
      from: 'user',
      to: id,
      re: first.id,
      reply: false,
      state: 'delivered',
      dismissed: true,
      text: expect.stringContaining('(message ' + first.id + '): questions 3. Land it?'),
      ...f.writer,
    })
    expect(log.find((m) => m.id === note)?.text).toContain('Do not ask it again, in any words.')
    const after = await f.entries(id)
    expect(after.findLast((entry) => MessageEntry.is(entry))?.data).toMatchObject({
      id: note,
      delivery: 'note',
      dismissed: true,
      ...f.writer,
    })
    expect(after.filter((entry) => entry.kind === 'pi.assistant')).toHaveLength(before)
    const closed = 'These questions are no longer open'
    const answers = [{ question: 'Land it?', answer: 'Yes' }]
    const stale = { messageId: first.id, answers }
    await expect(f.dismiss(first.id)).rejects.toThrow(closed)
    await expect(f.answer(stale)).rejects.toThrow(closed)
    await expect(f.answer({ ...stale, reopen: 'true' })).rejects.toThrow(closed)
    await expect(f.settle(watcher, { messageId: first.id, text: 'Yes' })).rejects.toThrow(closed)
    await expect(f.service.answer(first.id, 'Yes', context)).rejects.toThrow(closed)

    const reopen = { ...stale, reopen: true }
    const raced = await Promise.allSettled([f.answer(reopen), f.answer(reopen)])
    expect(raced).toContainEqual({
      status: 'rejected',
      reason: expect.objectContaining({ message: closed }),
    })
    await f.settled()
    expect((await f.log()).messages.filter((m) => m.re === first.id)).toHaveLength(2)
    expect((await f.log()).messages.find((m) => m.id === first.id)?.state).toBe('answered')
    expect(await f.delivered(id)).toMatchObject({
      re: first.id,
      text: '3: Yes',
      delivery: 'steer',
      response: { answers },
      ...f.writer,
    })
    expect(f.observed).toContainEqual(
      expect.stringContaining(`Answer to message ${first.id}:\n3: Yes`),
    )
    expect(
      (await f.entries(watcher))
        .filter((entry) => entry.kind === 'board.answered')
        .map((entry) => entry.data),
    ).toEqual([
      { message: first.id, from: id, dismissed: true },
      { message: first.id, from: id, summary: '3' },
    ])
    await expect(f.answer(reopen)).rejects.toThrow(closed)
  })

  it('closes manually dismissed cards to further replies when the asker is concluded', async () => {
    const f = await fixture()
    const id = await f.ultimate()
    const { message } = await f.ask(id, { text: 'Ship it?', questions: [decisions[2]] })
    await f.dismiss(message!.id)
    await f.conclude(id)
    await f.settled()
    expect((await f.log()).messages.find((m) => m.id === message!.id)?.closed).toEqual({
      concluded: true,
    })
    await expect(f.answer({ messageId: message!.id, text: 'Yes', reopen: true })).rejects.toThrow(
      'These questions are no longer open',
    )
  })
})

describe('settling for the user', () => {
  it("lets @ultimate answer a branch's question from its chat, as the user's answer that names its source", async () => {
    const f = await fixture()
    const id = await f.ultimate()
    const asker = await f.branch(id)
    const { message } = await f.ask(asker, { text: 'Ship it?', questions: [decisions[2]] })
    // The refusal names the way, so a branch that tried asks @ultimate instead of trying again.
    await expect(f.settle(asker, { messageId: message!.id, text: 'Yes' })).rejects.toThrow(
      `Only @ultimate settles the user's questions; ask @ultimate to settle message ${message!.id} (message, reply: false)`,
    )
    // Its turn starts with the branch's question by id, and the action that settles it.
    f.hear(async (text) =>
      text === 'approved, ship it'
        ? f.settle(id, { messageId: message!.id, text: '3: Yes, ship it' })
        : undefined,
    )
    await f.type(id, 'approved, ship it')
    await f.settled()
    const said = (await f.entries(id)).find((e) => e.kind === 'pi.user')!
    const note = (await f.entries(id)).find((e) => e.kind === 'board.open')!
    expect(note.model?.[0]?.content).toContain(
      `- message ${message!.id} from #${asker}: questions 3. Land it?`,
    )
    expect(note.model?.[0]?.content).toContain(
      "tools.action({extension: 'messages', action: 'settle'",
    )
    const log = (await f.log()).messages
    expect(log.find((m) => m.id === message!.id)?.state).toBe('answered')
    expect(log.find((m) => m.re === message!.id)).toMatchObject({
      from: 'user',
      to: asker,
      text: '3: Yes, ship it',
      via: { conversation: id, entry: said.id },
    })
    expect(await f.delivered(asker)).toMatchObject({
      from: 'user',
      re: message!.id,
      text: '3: Yes, ship it',
      via: { conversation: id, entry: said.id },
    })
    expect(log).toContainEqual(expect.objectContaining({ from: asker, to: id, report: true }))
    // The branch reads it as the user's answer, settled by @ultimate.
    expect(
      f.observed.some(
        (text) =>
          text.includes('settled for them by @ultimate') && text.includes('3: Yes, ship it'),
      ),
    ).toBe(true)
    await expect(f.settle(id, { messageId: message!.id, text: 'No' })).rejects.toThrow(
      'These questions are no longer open',
    )
  })
})

describe('answer text', () => {
  it('names options by letter, several by letters, typed and rated answers by number, and unnumbered ones by text', () => {
    expect(
      answerText(
        [
          { question: 'Scope', answer: 'all of it' },
          { question: 'Suites', answer: 'e2e' },
          { question: 'Name', answer: 'only the keyboard one' },
        ],
        decisions,
      ),
    ).toBe('1a. Scope: all of it\n\n2b. Suites: e2e\n\n5: only the keyboard one')
    // A multi answer is a list, so a label may hold a comma; regression for life#25770's refused "Finance, coarse only".
    expect(
      answerText(
        [{ question: 'Suites', answer: ['unit, fast', 'lint'] }],
        [
          {
            ...decisions[1],
            options: [
              { label: 'unit, fast', key: 'a' },
              { label: 'unit', key: 'b' },
              { label: 'lint', key: 'c' },
            ],
          },
        ],
      ),
    ).toBe('2a,c. Suites: unit, fast, lint')
    // A typed "Something else…" names no option: the number alone.
    expect(answerText([{ question: 'Scope', answer: 'neither' }], decisions)).toBe('1: neither')
    expect(
      answerText(
        [{ question: 'Land it?', answer: 'Yes' }],
        [{ text: 'Land it?', kind: 'confirm' }],
      ),
    ).toBe('Land it?: Yes')
    expect(answerText([], decisions, 'Just a thought.')).toBe('Just a thought.')
  })

  it('drops fields that do not apply to a kind and trims what it keeps', () => {
    expect(
      checkQuestions([
        {
          text: ' Land it? ',
          kind: 'confirm',
          options: [{ label: 'x' }, { label: 'y' }],
          placeholder: 'no',
        },
        {
          text: 'Rate',
          kind: 'scale',
          scale: { min: 1, max: 3, low: ' low ', high: '' },
          placeholder: 'no',
        },
        { text: 'Name', kind: 'text', placeholder: ' e.g. Questions ' },
        {
          text: 'Pick',
          kind: 'choice',
          options: [
            { label: ' a ', detail: ' why ', recommended: false, preview: ' ' },
            { label: 'b', key: 'b', recommended: true },
          ],
        },
      ]),
    ).toEqual([
      { text: 'Land it?', kind: 'confirm' },
      { text: 'Rate', kind: 'scale', scale: { min: 1, max: 3, low: 'low' } },
      { text: 'Name', kind: 'text', placeholder: 'e.g. Questions' },
      {
        text: 'Pick',
        kind: 'choice',
        options: [
          { label: 'a', detail: 'why' },
          { label: 'b', key: 'b', recommended: true },
        ],
      },
    ])
    // Only a whole "Other" / "Something else" is the card's own option; a label that starts so is a real one.
    expect(
      checkQuestions([
        {
          text: 'Scope',
          kind: 'choice',
          options: [{ label: 'This repo' }, { label: 'Other repos too' }],
        },
      ])[0].options!.map((o) => o.label),
    ).toEqual(['This repo', 'Other repos too'])
  })
})
