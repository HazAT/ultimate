import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { InboxDoc, LiveDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, Cursor, SubmissionRecord, Tx } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { resetAfter, Summaries } from './summary.ts'
import { isInput } from '../../lib/entries.shared.ts'
import { MessageEntry } from '../entries/api.ts'
import { Overview } from './api.ts'
import { projection } from './projection.ts'
import type { OverviewRow } from './types.ts'

const nonFailureSettlements = new Set(['aborted', 'reset', 'stale'])
const queuedFollowUpLookback = 32

async function lastPlacedInput(
  host: Pick<ExtensionHost, 'scanSubmissions'>,
  tx: Tx,
  id: ConversationId,
  userInput: OverviewRow['userInput'],
) {
  let latest: SubmissionRecord | undefined
  let remaining = queuedFollowUpLookback
  let cursor: Cursor | undefined
  do {
    const page = await host.scanSubmissions(
      { conversationId: id, order: 'descending' },
      16,
      cursor,
      context,
    )
    for (const item of page.items) {
      if (latest) remaining--
      if (item.type !== 'input' || item.entry === undefined) continue
      if (item.entry > (latest?.entry ?? -1)) latest = item
      if (userInput && item.entry <= userInput.id) continue
      const entry = await tx.entry(item.entry)
      const at = entry?.model?.[0]?.timestamp
      if (
        at !== undefined &&
        ((entry?.kind === 'pi.user' &&
          typeof (entry.data as { device?: unknown })?.device === 'string') ||
          (MessageEntry.is(entry) && entry.data.from === 'user'))
      )
        userInput = { id: item.entry, at }
    }
    cursor = page.next
  } while (cursor !== undefined && remaining > 0)
  return { input: latest, userInput }
}

export function overviewBehavior(
  host: Pick<ExtensionHost, 'harness' | 'scanSubmissions' | 'onOpen' | 'notice' | 'resource'>,
) {
  projection(
    host,
    {
      name: 'overview',
      batch: 256,
      stale: async (tx, { id }) => {
        const row = (await tx.doc(Overview, ROOT_CONVERSATION_ID)).conversations[id]
        return (
          !row ||
          row.runState === 'working' ||
          row.runState === 'queued' ||
          row.summaryStatus === 'pending' ||
          row.assessmentStatus === 'pending'
        )
      },
    },
    (change, add) => {
      if (change.type === 'conversation') add(change.value.id)
      if (change.type === 'submission') add(change.value.conversationId)
      if (
        change.type === 'entry' &&
        (isInput(change.value) || ['pi.reset', 'pi.compaction'].includes(change.value.kind))
      )
        add(change.value.conversationId)
      if (
        change.type === 'document' &&
        change.conversationId !== undefined &&
        (change.record.kind === Summaries.definition.kind ||
          (change.record.kind === LiveDoc.definition.kind &&
            (change.kind === 'retire' ||
              change.ops.some((op) => op[0] === 'r' || op[1][0] === 'run'))) ||
          change.record.kind === InboxDoc.definition.kind)
      )
        add(change.conversationId)
    },
    async (ids) => {
      const harness = host.harness()
      const states = await Promise.all(ids.map((id) => harness.snapshot(Summaries, id, context)))
      await harness.commit(async (tx) => {
        const index = await tx.doc(Overview, ROOT_CONVERSATION_ID)
        for (const [position, id] of ids.entries()) {
          if (!(await tx.conversation(id))) continue
          const state = states[position]
          const { input, userInput } = await lastPlacedInput(
            host,
            tx,
            id,
            index.conversations[id]?.userInput,
          )
          const live = await tx.doc(LiveDoc, id)
          const inbox = await tx.doc(InboxDoc, id)
          const active = input !== undefined && !(await resetAfter(tx, id, input.entry!))
          const answerId = active && input.status === 'done' ? input.answer : undefined
          const failed =
            active && input.status === 'unanswered' && !nonFailureSettlements.has(input.reason)
          const row: OverviewRow = {
            runState: live.run
              ? 'working'
              : inbox.items.some((item) => item.mode !== 'write')
                ? 'queued'
                : answerId !== undefined
                  ? 'answered'
                  : failed
                    ? 'error'
                    : 'idle',
            ...(active ? { inputId: input.entry } : {}),
            ...(active && (await tx.entry(input.entry!))?.kind !== 'pi.user'
              ? { internalInput: true as const }
              : {}),
            ...(userInput ? { userInput } : {}),
            ...(answerId !== undefined ? { answerId } : {}),
            ...(state?.summary ? { summary: state.summary } : {}),
            ...(state?.feature ? { feature: state.feature } : {}),
            ...(state?.status ? { summaryStatus: state.status } : {}),
            ...(state?.activity ? { activity: state.activity } : {}),
            ...(state?.assessmentStatus ? { assessmentStatus: state.assessmentStatus } : {}),
          }
          if (JSON.stringify(index.conversations[id]) !== JSON.stringify(row))
            index.conversations[id] = row
        }
      }, context)
    },
  )
}
