import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { defineDoc } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { PromptsDoc } from './refs.ts'
import type { Prompt, ShownPrompt } from './types.shared.ts'

export const Prompts = defineDoc<{ prompts: ShownPrompt[] }>({
  kind: PromptsDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ prompts: [] }),
})

export async function showPrompt(
  tx: Tx,
  to: ConversationId,
  a: { id: string; name: string },
  prompt: Prompt,
) {
  const doc = await tx.doc(Prompts, to)
  doc.prompts = [
    ...doc.prompts.filter(({ id }) => id !== a.id),
    { ...structuredClone(prompt), id: a.id, name: a.name, at: Date.now() },
  ]
}

export async function clearPrompt(tx: Tx, to: ConversationId, id: string) {
  const doc = await tx.doc(Prompts, to)
  if (doc.prompts.some((each) => each.id === id))
    doc.prompts = doc.prompts.filter((each) => each.id !== id)
}
