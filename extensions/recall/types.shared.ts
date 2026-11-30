import { defineEntry } from '@earendil-works/pi-durable'
import type { EntryId, EntryRecord } from '@earendil-works/pi-durable'

export const NUDGE_TEXT =
  'Your answer leaves the user a decision in plain text. Put it on an answer card: call ask with the options, your picks marked recommended.'

export const userTextOf = (entry: EntryRecord) =>
  (entry.model ?? [])
    .flatMap((message) =>
      message.role !== 'user'
        ? []
        : typeof message.content === 'string'
          ? [message.content]
          : message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])),
    )
    .join('\n')

export const RecalledEntry = defineEntry<Recalled>('recall.memories')
export const NudgeEntry = defineEntry<{ answer: EntryId }>('recall.nudge')

export type Recalled = {
  input: number
  root: number
  memories: { slug: string; line: string; confidence: number }[]
}
