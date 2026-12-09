import type { JsonValue } from '@earendil-works/chord/json'
import { activeChapter } from '../../lib/chapters.ts'
import { locate, postAction, ProjectStopped } from '../../lib/remote.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { readChapterOffThread } from './chapters.ts'
import type { HistoryRead } from './chapters.ts'

export const READS = [
  'system',
  'conversations',
  'entries',
  'search',
  'trace',
  'traceTree',
  'doc',
] as const
export type Read = (typeof READS)[number]

const storedHistory = (op: Read): op is HistoryRead =>
  op === 'conversations' || op === 'entries' || op === 'search'

export async function readProject(
  host: ExtensionHost,
  { project, machine }: { project: string; machine?: string },
  op: Read,
  args: JsonValue[],
  signal?: AbortSignal,
): Promise<{ value: unknown } | undefined> {
  let target: Awaited<ReturnType<typeof locate>>
  try {
    target = await locate(host, project, machine)
  } catch (error) {
    if (!(error instanceof ProjectStopped) || !storedHistory(op)) throw error
    const { database } = await activeChapter(error.home)
    return { value: await readChapterOffThread(database, op, args, signal) }
  }
  if ('current' in target) return undefined
  return { value: await postAction(target, 'codemode', 'read', { op, args }, signal) }
}
