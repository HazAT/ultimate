import type { ConversationId, EntryId, SubmissionDraft, Tx } from '@earendil-works/pi-durable'
import { defineTask, GenerationTask, hook, hookTask } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Answered } from './refs.ts'

export const SubmitAfter = defineTask<{ draft: SubmissionDraft }, { phase: 'submit' }, null>({
  name: 'conversations.submit',
  version: 1,
  initial: () => ({ phase: 'submit' }),
  phases: {
    submit: async (task, runtime, ctx) => {
      const to = (await runtime.conversation(runtime.conversationId, ctx))!
      await runtime.commit(async (tx) => {
        await to.admit(tx, task.input.draft)
        return { status: 'terminal', outcome: { status: 'completed', result: null } } as const
      }, ctx)
    },
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
})

export const submitAfter = async (tx: Tx, to: ConversationId, draft: SubmissionDraft) =>
  void (await tx.createTask(
    SubmitAfter,
    { draft },
    { conversationId: to, ownership: { kind: 'conversation' }, background: draft.type !== 'input' },
  ))

export function answers(host: Pick<ExtensionHost, 'emit'>) {
  const Announce = defineTask<{ entry: EntryId }, { phase: 'emit' }, null>({
    name: 'conversations.answered',
    version: 1,
    initial: () => ({ phase: 'emit' }),
    phases: {
      emit: (task, runtime, ctx) =>
        runtime.commit(async (tx) => {
          await host.emit(tx, Answered, {
            conversation: runtime.conversationId,
            entry: task.input.entry,
          })
          return { status: 'terminal', outcome: { status: 'completed', result: null } } as const
        }, ctx),
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
  const announce = hook(GenerationTask, {
    afterRun: (run) =>
      run.reason === 'answer' ? { tasks: [hookTask(Announce, { entry: run.answer })] } : undefined,
  })
  return { Announce, announce }
}
