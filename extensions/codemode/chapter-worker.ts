import { parentPort, workerData } from 'node:worker_threads'
import { readChapter } from './chapters.ts'
import type { HistoryRead } from './chapters.ts'

const { database, op, args } = workerData as { database: string; op: HistoryRead; args: unknown[] }
parentPort!.postMessage(readChapter(database, op, args), [])
