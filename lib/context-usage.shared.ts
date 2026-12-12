import type { AssistantMessage, Message, Tool, Usage } from '@earendil-works/pi-ai'
import { estimateMessageTokens } from '@earendil-works/pi-ai/utils/estimate'
import type { EntryRecord } from '@earendil-works/pi-durable'

export const promptTokens = (usage: Pick<Usage, 'input' | 'cacheRead' | 'cacheWrite'>) =>
  usage.input + usage.cacheRead + usage.cacheWrite

export function contextUsage(
  { tokens, window, estimated }: { tokens?: number; window?: number; estimated?: boolean },
  at: number,
) {
  return {
    ...(tokens === undefined ? {} : { tokens }),
    ...(window === undefined ? {} : { window }),
    ...(tokens === undefined || !window ? {} : { percent: (tokens / window) * 100 }),
    ...(estimated === undefined ? {} : { estimated }),
    at,
  }
}

export function lastAssistant(entries: readonly EntryRecord[]) {
  let marker: EntryRecord | undefined
  let message: AssistantMessage | undefined
  let latestAssistantEntryId = -1
  for (const entry of entries) {
    if (entry.kind === 'pi.compaction' || entry.kind === 'pi.reset') {
      if (!marker || entry.id > marker.id) marker = entry
    }
    const model = entry.model?.[0]
    if (
      entry.kind === 'pi.assistant' &&
      model?.role === 'assistant' &&
      model.stopReason !== 'error' &&
      model.stopReason !== 'aborted' &&
      entry.id > latestAssistantEntryId
    ) {
      message = model
      latestAssistantEntryId = entry.id
    }
  }
  if (marker && latestAssistantEntryId < marker.id) return { stale: true, marker: marker.id }
  return message ? { message, stale: false } : { stale: false }
}

export function estimateAfterHead(previous: readonly Message[], current: readonly Message[]) {
  let previousSystemBaseline: Extract<Message, { role: 'system' }>['content'] | undefined
  const sections = new Map<string, string>()
  const tools = new Map<string, Tool>()
  for (const message of previous) {
    if (message.role !== 'system') continue
    previousSystemBaseline ??= message.content
    for (const [name, text] of Object.entries(message.sections ?? {}))
      if (text === null) sections.delete(name)
      else sections.set(name, text)
    for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name)
    for (const tool of message.toolsAdded ?? []) tools.set(tool.name, tool)
  }
  const system = estimateMessageTokens({
    role: 'system',
    content: previousSystemBaseline ?? '',
    sections: Object.fromEntries(sections),
    toolsAdded: [...tools.values()],
    timestamp: 0,
  })
  const nonSystemMessages = current.filter((message) => message.role !== 'system')
  return nonSystemMessages.reduce((sum, message) => sum + estimateMessageTokens(message), system)
}
