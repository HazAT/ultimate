import type {
  ConversationId,
  GenerationHooks,
  SubmissionDraft,
  Tx,
  EntryId,
} from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { InboxDoc } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import goalExtension, { act, actions, end, openGoal, start, TRIES } from '../server.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'

const ULTIMATE = 5 as ConversationId
const screenshot = { type: 'image', data: 'aGk=', mimeType: 'image/png' }

/** Like the harness's document overlay, a proxy at every level: structuredClone refuses it. */
const overlay = <T extends object>(value: T): T =>
  new Proxy(value, {
    get: (target, key) => {
      const found = Reflect.get(target, key) as unknown
      return found && typeof found === 'object' ? overlay(found) : found
    },
  })

/**
 * A transaction over overlaid documents and a few entries of @ultimate's conversation; @ultimate is conversation 5 and
 * owns conversation 8.
 */
function fakeTx(
  newer: { id: number; conversationId: number; kind?: string; model: object[] }[] = [],
) {
  const docs = new Map<string, object>()
  const entries = [
    ...newer,
    { id: 30, conversationId: ULTIMATE, model: [{ role: 'user', content: 'no images' }] },
    {
      id: 20,
      conversationId: ULTIMATE,
      model: [{ role: 'toolResult', content: [{ type: 'text', text: 'shot' }, screenshot] }],
    },
    { id: 10, conversationId: 9, model: [{ role: 'user', content: [screenshot] }] },
  ]
  const submitted: { to: number; draft: SubmissionDraft }[] = []
  let head: number | undefined
  return {
    submitted,
    compact: (at: number) => void (head = at),
    latestHeadMarker: async () => (head === undefined ? undefined : { id: head, head }),
    doc: async (
      { definition: def }: { definition: { kind: string; initial: () => object } },
      id: number,
    ) => {
      const key = `${def.kind}:${id}`
      if (!docs.has(key))
        docs.set(
          key,
          def.kind === 'ultimate.standing-agents' ? { ultimate: ULTIMATE } : def.initial(),
        )
      return overlay(docs.get(key)!)
    },
    entry: async (id: number) => entries.find((entry) => entry.id === id),
    conversation: async (id: number) =>
      id === 8 ? { id, owner: { conversationId: ULTIMATE } } : { id },
    scanEntries: async ({ conversationId }: { conversationId: number }) => ({
      items: entries.filter((entry) => entry.conversationId === conversationId),
    }),
  } as unknown as Tx & {
    submitted: typeof submitted
    compact: (at: number) => void
  }
}

type Reminder = { key: string; name: string; enabled?: boolean; subscribers: string[] }

/** A host over `tx` with an automations ledger kept as the real `ensure` and `remove` keep it, by key. */
function fakeHost(tx: ReturnType<typeof fakeTx>) {
  const ledger = new Map<string, Reminder & { enabled: boolean }>()
  const service = {
    ensure: async (_tx: Tx, def: Reminder) => {
      const kept = ledger.get(def.key)
      ledger.set(def.key, { ...def, enabled: def.enabled ?? kept?.enabled ?? true })
    },
    remove: async (_tx: Tx, key: string) => void ledger.delete(key),
    submitAfter: async (_tx: Tx, to: number, draft: SubmissionDraft) =>
      void tx.submitted.push({ to, draft }),
  }
  const host = createTestExtensionHost({
    harness: () => ({
      commit: (fn: (tx: Tx) => unknown) => fn(tx),
      snapshot: (def: never, id: ConversationId) => tx.doc(def, id),
    }),
    need: () => service,
    want: () => service,
  })
  return { host, ledger }
}

const COORDINATOR = 8 as ConversationId

/** The goal extension over `tx`: its tool run as conversation `id`, and the note placed before an input there. */
function goalOf(tx: ReturnType<typeof fakeTx>) {
  const { host, ledger } = fakeHost(tx)
  const extension = goalExtension(host)
  const tool = extension.tools!.find((candidate) => candidate.name === 'goal')!
  const hooks = extension.hooks![0].handlers as GenerationHooks
  const run = async (id: ConversationId, args: object) =>
    (await tool.execute(
      args as never,
      { conversationId: id, commit: (fn: (tx: Tx) => unknown) => fn(tx) } as never,
      undefined as never,
    )) as { output: { text: string }[]; structuredOutput: Record<string, unknown> }
  const note = async (id: ConversationId, kind = 'pi.user', data?: object) => {
    await hooks.prepareInput({ conversationId: id }, BACKGROUND_CONTEXT)
    const placed = await hooks.beforeInput(
      { kind, data } as never,
      { tx, conversationId: id, agent: () => Promise.reject(new Error('Unused')) },
      BACKGROUND_CONTEXT,
    )
    return placed?.entries![0].model![0].content as string | undefined
  }
  return { host, ledger, run, note }
}

it("keeps a coordinator's own goal: criteria, tasks linked to children, decisions, finish", async () => {
  const tx = fakeTx()
  const { run, note, ledger } = goalOf(tx)
  await expect(run(COORDINATOR, { action: 'met', n: 1 })).rejects.toThrow('No goal is open')
  await run(COORDINATOR, { action: 'start', text: 'Ship the sidebar', criteria: ['Fast', 'Small'] })
  await expect(run(COORDINATOR, { action: 'start', text: 'Again' })).rejects.toThrow(
    'Goal 1 is still open',
  )
  await run(COORDINATOR, { action: 'task', title: 'Measure', description: 'Profile it' })
  await run(COORDINATOR, { action: 'task', title: 'Fix', status: 'in_progress', child: 12 })
  // Relinking a child moves it to the task that names it last.
  const relinked = await run(COORDINATOR, { action: 'task', n: 1, child: 12, status: 'done' })
  expect(relinked.structuredOutput.tasks).toEqual([
    { title: 'Measure', description: 'Profile it', status: 'done', child: 12 },
    { title: 'Fix', status: 'in_progress' },
  ])
  await expect(run(COORDINATOR, { action: 'task', n: 3, status: 'done' })).rejects.toThrow(
    'No task 3',
  )
  await expect(run(COORDINATOR, { action: 'pause', reason: 'x' })).rejects.toThrow(
    'only for a hands-off goal',
  )
  await run(COORDINATOR, { action: 'decide', question: 'Cache?', picked: 'No', reason: 'Simpler' })
  expect(await note(COORDINATOR)).toContain('Goal 1: Ship the sidebar')
  expect(await note(COORDINATOR)).toBeUndefined()
  await run(COORDINATOR, { action: 'met', n: 1 })
  expect(await note(COORDINATOR)).toContain('1. [met] Fast')
  // A child reads its owner's goal; its own stays empty.
  const shown = await run(13 as ConversationId, { action: 'show', conversation: COORDINATOR })
  expect(shown.structuredOutput).toMatchObject({ id: 1, decisions: [{ picked: 'No' }] })
  await run(COORDINATOR, { action: 'finish', outcome: 'met', summary: 'Done' })
  expect(await openGoal(tx, COORDINATOR)).toBeUndefined()
  expect(await note(COORDINATOR)).toBeUndefined()
  // Only a hands-off goal reports to @ultimate and keeps a reminder.
  expect(tx.submitted).toEqual([])
  expect(ledger.size).toBe(0)
})

it('reads the goal of the nearest owner from a child', async () => {
  const tx = fakeTx()
  const { run } = goalOf(tx)
  expect((await run(COORDINATOR, { action: 'show' })).output[0].text).toContain('No goal is open')
  await run(ULTIMATE, { action: 'start', text: 'Root goal' })
  expect((await run(COORDINATOR, { action: 'show' })).structuredOutput).toMatchObject({
    text: 'Root goal',
  })
})

it('proposes only from @ultimate, and a start from the card names its proposal', async () => {
  const tx = fakeTx()
  const { run } = goalOf(tx)
  await expect(run(COORDINATOR, { action: 'propose', text: 'Ship it' })).rejects.toThrow(
    'Only @ultimate',
  )
  await run(ULTIMATE, { action: 'propose', text: 'Ship it' })
  expect(await openGoal(tx, ULTIMATE)).toBeUndefined()
  expect(
    await start(tx, ULTIMATE, 'Ship it', 0, { handsOff: true, proposal: 'call-1' }),
  ).toMatchObject({ id: 1, handsOff: true, proposal: 'call-1' })
  await end(tx, ULTIMATE, { at: 1, by: 'user', outcome: 'ended' })
  await expect(start(tx, ULTIMATE, 'Ship it', 2, { proposal: 'call-1' })).rejects.toThrow(
    'already started goal 1',
  )
})

it('blocks a criterion after repeated failed tries and keeps what it learned through a rewording', async () => {
  const tx = fakeTx()
  await start(tx, ULTIMATE, 'Goal', 0)
  await act(tx, ULTIMATE, { action: 'criteria', criteria: ['Loads in 1s', 'Tests pass'] }, 0)
  await expect(act(tx, ULTIMATE, { action: 'met', n: 3 }, 0)).rejects.toThrow('No criterion 3')
  for (let i = 1; i < TRIES; i++) await act(tx, ULTIMATE, { action: 'failed', n: 1 }, 0)
  expect((await openGoal(tx, ULTIMATE))!.criteria[0]).toMatchObject({
    status: 'open',
    tries: TRIES - 1,
  })
  expect((await act(tx, ULTIMATE, { action: 'failed', n: 1 }, 0)).answer).toContain('blocked')
  await act(tx, ULTIMATE, { action: 'criteria', criteria: ['Loads in 1s', 'Lint passes'] }, 0)
  expect((await openGoal(tx, ULTIMATE))!.criteria.map((item) => item.status)).toEqual([
    'blocked',
    'open',
  ])
  await expect(act(tx, ULTIMATE, { action: 'finish', summary: 'x' }, 0)).rejects.toThrow('outcome')
})

it('records decisions with the screenshots of its own conversation only', async () => {
  const tx = fakeTx()
  await start(tx, ULTIMATE, 'Goal', 0)
  await expect(
    act(tx, ULTIMATE, { action: 'decide', question: 'Go?', picked: 'Yes' }, 0),
  ).rejects.toThrow('reason')
  await act(
    tx,
    ULTIMATE,
    {
      action: 'decide',
      question: 'Approve?',
      picked: 'Yes',
      reason: 'Meets 1',
      conversation: 7 as ConversationId,
      images: 'latest',
    },
    1,
  )
  await expect(
    act(
      tx,
      ULTIMATE,
      { action: 'decide', question: 'q', picked: 'p', reason: 'r', images: 10 as EntryId },
      2,
    ),
  ).rejects.toThrow('has no images')
  expect((await openGoal(tx, ULTIMATE))!.decisions).toEqual([
    { at: 1, question: 'Approve?', picked: 'Yes', reason: 'Meets 1', conversation: 7, images: 20 },
  ])
})

it('never takes an earlier turn\'s screenshot for images: "latest"', async () => {
  const tx = fakeTx([{ id: 40, kind: 'pi.user', conversationId: ULTIMATE, model: [] }])
  await start(tx, ULTIMATE, 'Goal', 0)
  const decide = { action: 'decide', question: 'q', picked: 'p', reason: 'r' } as const
  await expect(act(tx, ULTIMATE, { ...decide, images: 'latest' }, 1)).rejects.toThrow(
    'no images in this turn',
  )
  await act(tx, ULTIMATE, { ...decide, images: 20 as EntryId }, 2)
  expect((await openGoal(tx, ULTIMATE))!.decisions).toMatchObject([{ images: 20 }])
})

it('puts @ultimate hands-off: a reminder while open, paused while waiting on the user, a report once ended', async () => {
  const tx = fakeTx()
  const { host, ledger, run, note } = goalOf(tx)
  await actions.start({ text: 'Make it fast' }, { host, by: { source: 'person' } } as never)
  expect((await openGoal(tx, ULTIMATE))!).toMatchObject({
    handsOff: true,
    reminder: 'goal-reminder-1',
  })
  expect([...ledger.values()]).toEqual([
    {
      key: 'goal-reminder-1',
      name: 'Goal reminder · goal 1',
      schedule: 'every 30m',
      subscribers: ['@ultimate'],
      enabled: true,
    },
  ])
  expect(tx.submitted[0]).toMatchObject({
    to: ULTIMATE,
    draft: { type: 'input', requestId: 'goal.started:1', whenBusy: 'followUp' },
  })
  expect(await note(ULTIMATE, 'goal.started')).toContain(
    'Hands-off goal 1, granted by the user, who is away: Make it fast',
  )
  expect(await note(ULTIMATE)).toBeUndefined()
  expect(await note(ULTIMATE, 'automations.fired', { id: 'goal-reminder-1' })).toContain(
    'This is the goal reminder',
  )
  expect(await note(ULTIMATE, 'automations.fired', { id: 'A2' })).toBeUndefined()

  await expect(run(ULTIMATE, { action: 'resume' })).rejects.toThrow('not paused')
  await run(ULTIMATE, { action: 'pause', reason: 'Which account to deploy to?' })
  expect(ledger.get('goal-reminder-1')!.enabled).toBe(false)
  expect(await note(ULTIMATE)).toContain('Waiting on the user')
  await run(ULTIMATE, { action: 'resume' })
  expect(ledger.get('goal-reminder-1')!.enabled).toBe(true)

  await actions.end(null, { host, by: { source: 'person' } } as never)
  expect(ledger.size).toBe(0)
  expect(tx.submitted[1]).toMatchObject({
    to: ULTIMATE,
    draft: { type: 'write', requestId: 'goal.report:1', entry: { kind: 'goal.report' } },
  })
  expect(JSON.stringify(tx.submitted[1])).toContain('ask them as usual')
  // The queued start card runs now: no goal is open, so no note says to decide for the user.
  expect(await note(ULTIMATE, 'goal.started')).toBeUndefined()
  await expect(actions.end(null, { host, by: { source: 'person' } } as never)).rejects.toThrow(
    'No hands-off goal',
  )
})

it('notes the goal again after a compaction, also one queued to land before the input', async () => {
  const tx = fakeTx()
  const { run, note } = goalOf(tx)
  await run(COORDINATOR, { action: 'start', text: 'Make it fast', criteria: ['Fast'] })
  expect(await note(COORDINATOR)).toContain('1. [open] Fast')
  expect(await note(COORDINATOR)).toBeUndefined()
  tx.compact(90)
  expect(await note(COORDINATOR)).toContain('1. [open] Fast')
  expect(await note(COORDINATOR)).toBeUndefined()
  const inbox = await tx.doc(InboxDoc, COORDINATOR)
  inbox.items.push({ id: 7, mode: 'write', entry: { kind: 'pi.compaction', head: 95 } } as never)
  expect(await note(COORDINATOR)).toContain('1. [open] Fast')
})
