import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { LiveDoc } from '@earendil-works/pi-durable'
import type { ConversationId, Harness } from '@earendil-works/pi-durable'
import type { ActiveTask, ConversationSummary } from '../shared/protocol.ts'

const HELD_WAIT_PHASES: Record<string, string[]> = {
  'ultimate.subagent-reporter': ['deliver'],
  'ultimate.automation-run': ['deliver'],
  'board.delivery': ['deliver'],
}
const passive = (record: { kind: string; state: unknown }) => {
  const phase = (record.state as { checkpoint?: { phase?: string } }).checkpoint?.phase
  return !!phase && (HELD_WAIT_PHASES[record.kind] ?? []).includes(phase)
}

export async function activeTasks(
  harness: Pick<Harness, 'inspect' | 'snapshot'>,
  conversations: readonly Pick<ConversationSummary, 'id' | 'label' | 'title'>[],
  options?: { excludeTaskId?: number },
): Promise<ActiveTask[]> {
  const { tasks } = await harness.inspect(context)
  const titles = new Map(conversations.map((c) => [c.id, c.label ?? c.title]))
  const tools = new Map<number, Map<number, string>>()
  const toolName = async (conversationId: ConversationId, task: number) => {
    if (!tools.has(conversationId)) {
      const live = await harness.snapshot(LiveDoc, conversationId, context)
      const slots = [...(live?.tools ?? []), ...(live?.nestedTools ?? [])]
      tools.set(
        conversationId,
        new Map(
          slots.flatMap((slot) => (slot.taskId === undefined ? [] : [[slot.taskId, slot.name]])),
        ),
      )
    }
    return tools.get(conversationId)!.get(task)
  }
  const result: ActiveTask[] = []
  for (const { record, state: inspected } of tasks) {
    if (
      inspected.kind !== 'running' ||
      record.state.status !== 'running' ||
      (record.background && passive(record)) ||
      record.id === options?.excludeTaskId
    )
      continue
    const what =
      record.kind === 'pi.generation'
        ? 'model response'
        : record.kind === 'pi.tool'
          ? ((await toolName(record.conversationId, record.id)) ?? 'tool call')
          : record.kind
    const title = titles.get(record.conversationId)
    result.push({
      task: record.id,
      conversationId: record.conversationId,
      ...(title ? { title } : {}),
      what,
      ...(record.startedAt === undefined ? {} : { startedAt: record.startedAt }),
    })
  }
  return result
}
