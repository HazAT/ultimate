import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import type { JsonValue } from '@earendil-works/chord/json'
import { readFile } from 'node:fs/promises'
import { setImmediate as nextEventLoopTurn } from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import type { ConversationQuery, ConversationRecord, Cursor } from '@earendil-works/pi-durable'
import { actions } from '../server.ts'
import { concludedWithOwners, readChapterOffThread } from '../chapters.ts'
import { chapterFiles, FIRST_CHAPTER, prepareChapterRequest } from '../../../lib/chapters.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { context, prepareHarness } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { UiState } from '../../../shared/ui-state.ts'
import { temp, createTestExtensionHost } from '../../../test/helpers.ts'

it('lets the search deadline fire between pages of an active conversation', async () => {
  const deadline = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  let expire: Promise<void> | undefined
  const entries = vi
    .fn<() => Promise<{ items: []; next?: Cursor }>>(async () => ({ items: [] }))
    .mockImplementationOnce(async () => {
      expire = nextEventLoopTurn().then(() =>
        deadline.abort(new DOMException('Search expired', 'TimeoutError')),
      )
      return { items: [], next: { page: 2 } }
    })
  const host = createTestExtensionHost({
    chapter: { name: FIRST_CHAPTER },
    harness: () => ({ conversation: async () => ({ entries }) }),
  })
  try {
    await expect(
      actions.read({ op: 'search', args: ['needle', { conversationId: 1 }] }, {
        host,
        signal: new AbortController().signal,
      } as ActionContext),
    ).rejects.toMatchObject({ name: 'TimeoutError', message: 'Search expired' })
    expect(timeout).toHaveBeenCalledWith(60_000)
    expect(entries).toHaveBeenCalledTimes(1)
  } finally {
    await expire
    timeout.mockRestore()
  }
})

it('searches each conversation page before scanning the next and excludes newer conversations', async () => {
  const searched: number[] = []
  const scanConversations = (query: ConversationQuery, _limit: number, cursor?: Cursor) => {
    if (query.order === 'descending') return { items: [{ id: 2 }] }
    if (!cursor) return { items: [{ id: 1 }], next: { page: 2 } }
    expect(searched).toEqual([1])
    return { items: [{ id: 3 }] }
  }
  const host = createTestExtensionHost({
    chapter: { name: FIRST_CHAPTER },
    harness: () => ({
      commit: async (scan: (tx: { scanConversations: typeof scanConversations }) => unknown) =>
        scan({ scanConversations }),
      conversation: async (id: number) => ({
        entries: async () => {
          searched.push(id)
          return { items: [] }
        },
      }),
    }),
  })
  await expect(
    actions.read({ op: 'search', args: ['needle'] }, {
      host,
      signal: new AbortController().signal,
    } as ActionContext),
  ).resolves.toEqual([])
  expect(searched).toEqual([1])
})

it('cancels a closed chapter search after its worker has been scheduled', async () => {
  const home = await temp('ultimate-codemode-cancel-chapter-')
  const database = chapterFiles(home, FIRST_CHAPTER).database
  const caller = new AbortController()
  const reason = new Error('Search cancelled')
  const read = readChapterOffThread(database, 'search', ['needle'], caller.signal)
  queueMicrotask(() => caller.abort(reason))
  await expect(read).rejects.toBe(reason)
})

it('reads closed chapter records exactly like live fork-aware history, with titles and read validation', async () => {
  const home = await temp('ultimate-codemode-chapters-')
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  await (await prepared.open(false)).close()
  await prepareChapterRequest(home, 'next')()
  let opened = await prepared.open(false)
  const host = createTestExtensionHost({
    home,
    get chapter() {
      return prepared.chapter
    },
    harness: () => opened.harness,
    conversations: () => [],
    uiState: async () => ({}),
  })
  const ctx = { host, signal: new AbortController().signal } as ActionContext
  const read = (op: string, args: JsonValue[]) => actions.read({ op, args }, ctx)
  try {
    const parent = await opened.harness.createConversation(
      { ownership: { kind: 'ownerless' } },
      context,
    )
    const first = await parent.commit(async (tx) => {
      Object.assign(await tx.doc(Metadata, parent.id), { title: 'Before' })
      return tx.appendEntry(parent.id, {
        kind: 'chapter.note',
        data: { text: 'chapter-needle' },
        model: [{ role: 'user', content: 'chapter-needle', timestamp: 1 }],
      })
    }, context)
    await parent.commit(async (tx) => {
      ;(await tx.doc(Metadata, parent.id)).title = 'After'
    }, context)
    const fork = await parent.fork(first.id, { ownership: { kind: 'ownerless' } }, context)
    await fork.commit(async (tx) => {
      await tx.appendEntry(fork.id, { kind: 'chapter.note', data: { text: 'chapter-needle fork' } })
      await tx.appendEntry(fork.id, { kind: 'pi.reset', head: 'self' })
    }, context)
    await parent.commit(async (tx) => {
      await tx.appendEntry(parent.id, {
        kind: 'chapter.note',
        data: { text: 'excluded after fork' },
      })
    }, context)
    const live = await read('entries', [fork.id])
    const full = await read('entries', [fork.id, { full: true }])
    const filtered = await read('entries', [fork.id, { kinds: ['chapter.note'], limit: 1 }])
    const before = await read('entries', [
      fork.id,
      { before: (filtered as { id: number }[])[0].id },
    ])
    const search = await read('search', ['chapter-needle'])
    // The live listing as the host builds it: summaries from the harness, and fork concluded in the UI state.
    const records = await opened.harness.commit(
      (tx) => tx.scanConversations({}, 100, undefined),
      context,
    )
    const listing = await Promise.all(
      records.items.map(async (record) => {
        const found = (await opened.harness.conversation(record.id, context))!
        const metadata = await opened.harness.snapshot(Metadata, record.id, context)
        const title = metadata?.title ?? metadata?.inputTitle
        return {
          ...record,
          ...(title !== undefined && { title }),
          ...(metadata?.label !== undefined && { label: metadata.label }),
          cwd: (await found.agent(context)).cwd,
          busy: false,
          ...(record.id === fork.id && { concluded: true }),
        }
      }),
    )
    await opened.harness.commit(async (tx) => {
      ;(await tx.doc(UiState, opened.root.id))['ext.conversations.concluded'] = [fork.id]
    }, context)
    // Naming the active chapter reads the harness too.
    expect(await read('entries', [fork.id, { chapter: 'next' }])).toEqual(live)
    expect(await read('entries', [fork.id, { limit: 5000 }])).toEqual(live)
    await opened.close()
    await prepareChapterRequest(home, FIRST_CHAPTER)()
    opened = await prepared.open(false)
    const database = chapterFiles(home, 'next').database
    const bytes = await readFile(database)
    expect(await read('entries', [fork.id, { chapter: 'next' }])).toEqual(live)
    expect(await read('entries', [fork.id, { chapter: 'next', full: true }])).toEqual(full)
    expect(
      await read('entries', [fork.id, { chapter: 'next', kinds: ['chapter.note'], limit: 1 }]),
    ).toEqual(filtered)
    expect(
      await read('entries', [
        fork.id,
        { chapter: 'next', before: (filtered as { id: number }[])[0].id },
      ]),
    ).toEqual(before)
    expect(await read('search', ['chapter-needle', { chapter: 'next' }])).toEqual(search)
    expect(listing).toContainEqual(expect.objectContaining({ id: parent.id, title: 'After' }))
    expect(await read('conversations', [{ chapter: 'next' }])).toEqual(listing)
    expect(await readFile(database)).toEqual(bytes)
    // The live chapter does not know the fork: the error names the chapter that holds it and the option that reads it.
    await expect(read('entries', [fork.id])).rejects.toThrow(
      `Unknown conversation #${fork.id}: chapter next holds it. Read it with the chapter option, as in entries(${fork.id}, { chapter: 'next' }) or search(text, { conversationId: ${fork.id}, chapter: 'next' }).`,
    )
    await expect(read('search', ['chapter-needle', { conversationId: fork.id }])).rejects.toThrow(
      `Unknown conversation #${fork.id}: chapter next holds it`,
    )
    expect(await read('entries', [fork.id, { chapter: 'next', limit: 5000 }])).toEqual(live)
    expect(
      await read('entries', [fork.id, { chapter: 'next', kinds: ['chapter.note'], limit: 0 }]),
    ).toEqual(filtered)
    await expect(read('entries', [fork.id, { chapter: 'next', limit: 'all' }])).rejects.toThrow(
      'limit must be a number',
    )
    await expect(read('entries', [0, { chapter: 'next' }])).rejects.toThrow(
      'conversationId must be',
    )
    await expect(read('entries', [999999, { chapter: 'next' }])).rejects.toThrow(
      'Unknown conversation',
    )
    await expect(read('search', ['', { chapter: 'next' }])).rejects.toThrow(
      'search text must be nonempty',
    )
    for (const [op, args] of [
      ['conversations', [{ chapter: 'missing' }]],
      ['entries', [fork.id, { chapter: 'missing' }]],
      ['search', ['needle', { chapter: 'missing' }]],
    ] as [string, JsonValue[]][]) {
      await expect(read(op, args)).rejects.toThrow(
        'Unknown chapter missing. Chapters: the-beginning, next',
      )
    }
    await expect(
      read('conversations', [{ chapter: 'next', project: 'elsewhere' }]),
    ).rejects.toThrow('chapter and project cannot be used together')
  } finally {
    await opened.close()
  }
})

it('lists subagents of a concluded coordinator as concluded, down the whole owner chain', () => {
  const owned = (id: number, owner: number) =>
    ({ id, owner: { conversationId: owner, taskId: id - 1 } }) as unknown as ConversationRecord
  const records = [
    { id: 10 } as ConversationRecord,
    owned(12, 10),
    owned(14, 12),
    { id: 20 } as ConversationRecord,
    owned(22, 20),
  ]
  expect([...concludedWithOwners(records, [10])].toSorted((a, b) => a - b)).toEqual([10, 12, 14])
  expect(concludedWithOwners(records, undefined).size).toBe(0)
})
