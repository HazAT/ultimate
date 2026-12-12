import { join, resolve } from 'node:path'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import type { ConversationId } from '@earendil-works/pi-durable'
import { configure } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { Family } from '../api.ts'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, removeTemp, temp, until } from '../../../test/helpers.ts'

it('moves standing conversations following an edited family, not branches or pinned ones', async () => {
  // 2026-12-10: the user changed the default family in Settings and @ultimate kept running the old model.
  const home = await temp('ultimate-follow-families-')
  const faux = fauxProvider({
    models: [
      { id: 'old', reasoning: true },
      { id: 'new', reasoning: true },
      { id: 'other', reasoning: true },
    ],
  })
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: home,
    userHome: home,
    home: join(home, 'state'),
    faux,
  })
  const provider = faux.getModel().provider
  const runs = (modelId: string) => ({
    model: { provider, modelId },
    thinkingLevel: 'high',
  })
  const action = (name: string, args: unknown) =>
    post(server, `/api/extensions/models/actions/${name}`, { args })
  const families = async () =>
    (await action('families', null)).data.result as {
      families: {
        name: string
        model?: string
        thinking?: string
        color: string
      }[]
    }
  const save = async (model: string) => {
    const view = await families()
    const edited = Object.fromEntries(
      view.families.map(({ name, model: current, thinking, color }) => [
        name,
        name === 'default'
          ? { model, thinking: 'high', color }
          : { model: current, thinking, color },
      ]),
    )
    expect(
      (
        await action('saveFamilies', {
          families: edited,
          assign: {},
          unpin: [],
        })
      ).status,
    ).toBe(200)
  }
  const set = async (id: ConversationId, modelId: string, family: string | null) =>
    server.harness.commit(async (tx) => {
      await configure(tx, id, runs(modelId) as Parameters<typeof configure>[2])
      ;(await tx.doc(Family, id)).name = family
    }, context)
  const agent = async (id: ConversationId) =>
    await (await server.harness.conversation(id, context))!.agent(context)
  try {
    await save(`${provider}/old`)
    const create = async () =>
      (await post(server, '/api/conversations', {})).data.id as ConversationId
    const following = await create()
    const pinned = await create()
    const legacy = await create()
    await set(following, 'old', 'default')
    await set(pinned, 'other', null)
    await set(legacy, 'old', null)
    const at = await server.harness.commit(
      (tx) =>
        tx.appendEntry(following, {
          kind: 'pi.user',
          model: [{ role: 'user', content: 'Start', timestamp: 1 }],
        }),
      context,
    )
    const source = (await server.harness.conversation(following, context))!
    const branch = await source.fork(at.id, { ownership: { kind: 'ownerless' } }, context)
    await set(branch.id, 'old', 'default')
    await until(() =>
      [following, pinned, legacy, branch.id].every((id) =>
        server.api.conversations().some((each) => each.id === id),
      ),
    )

    await save(`${provider}/new`)

    expect(await agent(following)).toMatchObject(runs('new'))
    expect(await agent(legacy)).toMatchObject(runs('new'))
    expect(await server.harness.snapshot(Family, following, context)).toEqual({
      name: 'default',
    })
    expect(await agent(pinned)).toMatchObject(runs('other'))
    expect(await agent(branch.id)).toMatchObject(runs('old'))
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
