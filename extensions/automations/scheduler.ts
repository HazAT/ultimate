import { defineTask, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { InputSubmissionDraft, Tx } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { SubagentsApi } from '../subagents/api.ts'
import { Branches, WorkspacesApi } from '../workspaces/api.ts'
import { nextAt } from './schedule.shared.ts'
import { branchLine, firedText, HISTORY } from './describe.shared.ts'
import type { Automation, Subscriber } from './types.shared.ts'
import type { Automations as Ledger } from './server.ts'
import { Fired } from './refs.ts'
import { showPrompt } from './prompts.ts'
const owner = {
  ownership: { kind: 'conversation' as const },
  conversationId: ROOT_CONVERSATION_ID,
  background: true,
}
const terminal = {
  status: 'terminal' as const,
  outcome: { status: 'completed' as const, result: null },
}
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
type Delivery = { sub: Automation; event: number | string; text: string; targets: Subscriber[] }

export function scheduler(host: ExtensionHost, Automations: typeof Ledger) {
  const Deliver = defineTask<Delivery, { phase: 'deliver' } | { phase: 'retired' }, null>({
    name: 'ultimate.automation-delivery',
    version: 2,
    initial: () => ({ phase: 'deliver' }),
    migrate: (input, _checkpoint, _from) => {
      const old = input as Delivery & { kind?: string }
      const sub = old.sub as unknown as Record<string, unknown> | undefined
      const deliverable =
        (old.kind === undefined || old.kind === 'fired') &&
        sub !== undefined &&
        ('schedule' in sub || 'event' in sub || 'condition' in sub)
      return {
        input: { sub: old.sub, event: old.event, text: old.text, targets: old.targets },
        checkpoint: {
          phase: deliverable ? 'deliver' : 'retired',
        },
      }
    },
    phases: {
      retired: (_task, runtime, ctx) => runtime.commit(() => terminal, ctx),
      deliver: async (task, runtime, ctx) => {
        const { sub, event, text, targets } = task.input
        const content = firedText(sub, text.trim())
        const delivered: ConversationId[] = []
        for (const target of targets) {
          const id =
            typeof target === 'string'
              ? await host.need(SubagentsApi).standing(target.slice(1), ctx)
              : target
          const index = await runtime.snapshot(
            host.need(WorkspacesApi).doc,
            ROOT_CONVERSATION_ID,
            ctx,
          )
          const isReadOnlyLander = Object.values(index?.landerConversations ?? {}).includes(id)
          if (isReadOnlyLander) continue
          const conversation = await runtime.conversation(id, ctx)
          if (!conversation) throw new Error(`Automation ${sub.id}: conversation #${id} is missing`)
          if (sub.prompt) {
            delivered.push(id)
            continue
          }
          const starter = await host.want(Branches)?.starter(id, ctx)
          const input: InputSubmissionDraft = {
            type: 'input',
            content: starter === undefined ? content : `${content}\n${branchLine(starter)}`,
            whenBusy: 'followUp',
            requestId: `automations:${sub.id}:${event}:${target}`,
            entry: { kind: 'automations.fired', data: { id: sub.id, name: sub.name, text } },
          }
          await conversation.submit(input, ctx)
          delivered.push(id)
        }
        await runtime.commit(async (tx) => {
          if (sub.prompt) for (const id of delivered) await showPrompt(tx, id, sub, sub.prompt)
          const recorded = (await tx.doc(Automations)).automations[sub.id]?.history?.find(
            (each) => each.fire === sub.fires,
          )
          if (recorded) recorded.to = delivered
          return terminal
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
  async function fire(tx: Tx, a: Automation, firedAt: number, text = '') {
    a.fires++
    a.lastFireAt = firedAt
    a.history = [
      { fire: a.fires, at: firedAt, text: firedText(a, text.trim()), to: [] },
      ...(a.history ?? []),
    ].slice(0, HISTORY)
    const event = await host.emit(tx, Fired, { id: a.id, text, fire: a.fires })
    if (a.subscribers.length)
      await tx.createTask(
        Deliver,
        { sub: json(a), event: event.id, text, targets: [...a.subscribers] },
        owner,
      )
    return { id: a.id }
  }
  type PlanFromNow = { phase: 'plan' }
  type FireOnceOnWake = { phase: 'fire'; until: number }
  const retiredSchedulerOnly = terminal
  const Scheduler = defineTask<
    { id: string },
    PlanFromNow | { phase: 'sleep'; until: number } | FireOnceOnWake,
    null
  >({
    name: 'ultimate.automation-scheduler',
    version: 1,
    initial: () => ({ phase: 'plan' }),
    phases: {
      plan: (task, runtime, context) =>
        runtime.commit(async (tx) => {
          const a = (await tx.doc(Automations)).automations[task.input.id]
          if (!a?.enabled || a.scheduler !== task.id) return retiredSchedulerOnly
          const planFromNow = () =>
            nextAt(
              a.schedule!,
              Math.max(runtime.now(), a.lastFireAt ?? a.createdAt),
              a.lastFireAt ?? a.createdAt,
            )
          const until = a.nextAt ?? planFromNow()
          a.nextAt = until
          return { status: 'running', checkpoint: { phase: 'sleep', until } }
        }, context),
      sleep: (task, runtime, context) =>
        runtime.sleepUntil(
          task.state.checkpoint.until,
          { phase: 'fire', until: task.state.checkpoint.until },
          context,
        ),
      fire: (task, runtime, context) =>
        runtime.commit(async function atomicFireRunCheckpoint(tx) {
          const a = (await tx.doc(Automations)).automations[task.input.id]
          if (!a?.enabled || a.scheduler !== task.id) return retiredSchedulerOnly
          await fire(tx, a, runtime.now())
          delete a.nextAt
          if (a.schedule!.kind === 'at') {
            a.enabled = false
            delete a.scheduler
            return retiredSchedulerOnly
          }
          return { status: 'running', checkpoint: { phase: 'plan' } }
        }, context),
    },
    abort: (task, runtime, context) =>
      runtime.commit(async (tx) => {
        const a = (await tx.doc(Automations)).automations[task.input.id]
        if (a?.scheduler === task.id) delete a.scheduler
        return { status: 'terminal', outcome: { status: 'aborted' } }
      }, context),
  })

  return { Scheduler, Deliver, fire }
}
