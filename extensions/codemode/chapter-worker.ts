import { workerData } from 'node:worker_threads'
import type { MessagePort } from 'node:worker_threads'
import { readChapter } from './chapters.ts'
import type { HistoryRead } from './chapters.ts'

const { database, op, args, reply } = workerData as {
  database: string
  op: HistoryRead
  args: unknown[]
  reply: MessagePort
}
reply.postMessage(readChapter(database, op, args), [])
