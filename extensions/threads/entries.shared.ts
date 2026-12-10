import { defineEntry } from '@earendil-works/pi-durable'
import type { ThreadNote } from './refs.ts'

export const NoteEntry = defineEntry<ThreadNote>('threads.note')
