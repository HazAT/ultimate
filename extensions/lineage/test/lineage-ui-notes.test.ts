import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { DefinitionDeleted, Standing } from '../../subagents/api.ts'
import { emit } from '../../../server/events.ts'
import { context } from '../../../server/harness.ts'
import { until } from '../../../test/helpers.ts'
import { fixture } from './lineage-fixture.ts'

it('notes @ultimate when the user deletes an agent definition in the UI', async () => {
  const { server } = await fixture()
  const ultimate = await server.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ultimate.id
    await emit(tx, DefinitionDeleted, { name: 'review-followup', scope: 'user' })
  }, context)
  const notes = async () =>
    (await ultimate.context(context)).entries.filter((entry) => entry.kind === 'lineage.note')
  await until(async () => (await notes()).length === 1)
  const [note] = await notes()
  expect(note.data).toMatchObject({
    source: 'ui',
    text: expect.stringMatching(
      /^The user deleted the user agent definition review-followup in the UI at \d{4}-/,
    ),
  })
  expect(note.model?.[0]).toMatchObject({
    role: 'user',
    content: expect.stringMatching(/^Note from the UI: The user deleted/),
  })
})
