import type { JsonValue } from '@earendil-works/chord/json'
import { locate, postAction } from '../../lib/remote.ts'
import type { ExtensionHost } from '../../server/extensions.ts'

export const READS = {
  system: { at: 0, keys: [] },
  conversations: { at: 0, keys: ['after', 'limit'] },
  entries: { at: 1, keys: ['kinds', 'limit', 'before', 'full'] },
  search: { at: 1, keys: ['conversationId', 'kinds', 'limit', 'full'] },
  trace: { at: 0, keys: ['trace', 'conversation', 'since', 'until', 'errors', 'limit'] },
  traceTree: { at: 1, keys: [] },
  doc: { at: 2, keys: [] },
  agents: { at: 0, keys: [] },
} as const
export type Read = keyof typeof READS

export function readOptions(op: Read, args: unknown[]) {
  const { at, keys } = READS[op]
  const options = args[at]
  if (!options || typeof options !== 'object') return undefined
  const valid = [...keys, 'project', 'machine']
  const unknown = Object.keys(options).find((key) => !valid.includes(key))
  if (unknown !== undefined)
    throw new Error(
      `${op}: unknown option ${JSON.stringify(unknown)}; valid options: ${valid.join(', ')}`,
    )
  return options as Record<string, unknown>
}

export async function readProject(
  host: ExtensionHost,
  { project, machine }: { project: string; machine?: string },
  op: Read,
  args: JsonValue[],
  signal?: AbortSignal,
): Promise<{ value: unknown } | undefined> {
  const target = await locate(host, project, machine)
  if ('current' in target) return undefined
  return { value: await postAction(target, 'codemode', 'read', { op, args }, signal) }
}
