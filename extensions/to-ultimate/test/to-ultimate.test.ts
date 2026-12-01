import { expect, it } from 'vitest'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { ConversationId } from '@earendil-works/pi-durable'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, sourceCopy, temp } from '../../../test/helpers.ts'

const pixel =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

it("sends a message typed in a branch to @ultimate as the user's input, leaving the branch a line its model never reads", async () => {
  const home = await temp()
  const server = await fauxServer({ ultimateRoot: await sourceCopy(home), home, userHome: home })
  try {
    server.host.faux!.setResponses([() => fauxAssistantMessage('ok')])
    const standing = await post(server, '/api/extensions/subagents/actions/standing', {
      args: { name: 'ultimate' },
    })
    const ultimate = standing.data.result as ConversationId
    const branch = await server.harness.createConversation(
      {
        ownership: { kind: 'ownerless' },
        agent: { model: { provider: 'faux', modelId: 'branch-faux' }, instructions: 'Branch' },
      },
      context,
    )
    const send = (conversationId: number, key: string) =>
      post(server, '/api/extensions/to-ultimate/actions/send', {
        args: {
          key,
          text: '@ultimate what are the next cost actions?',
          images: [{ data: pixel, mimeType: 'image/png' }],
        },
        conversationId,
      })

    for (let attempt = 0; attempt < 2; attempt++) {
      const sent = await send(branch.id, 'first')
      expect([sent.status, sent.data.result]).toEqual([200, { conversation: ultimate }])
    }
    await server.harness.waitForIdle(context)

    const main = (await server.harness.conversation(ultimate, context))!
    const inputs = (await main.context(context)).entries.filter(
      (entry) => entry.kind === 'to-ultimate.input',
    )
    expect(inputs.map((entry) => entry.data)).toEqual([
      { from: branch.id, text: '@ultimate what are the next cost actions?' },
    ])
    expect(inputs[0].model?.[0]?.content).toEqual([
      {
        type: 'text',
        text: `The user typed this in #${branch.id} and sent it to you, not to that conversation:\n@ultimate what are the next cost actions?`,
      },
      { type: 'image', data: pixel, mimeType: 'image/png' },
    ])
    expect(JSON.stringify((await main.context(context)).messages)).toContain('"ok"')

    const branchContext = await branch.context(context)
    expect(
      branchContext.entries.map(({ kind, data, model }) => ({ kind, data, model: model ?? [] })),
    ).toEqual([
      {
        kind: 'to-ultimate.sent',
        data: { to: ultimate, text: '@ultimate what are the next cost actions?', images: 1 },
        model: [],
      },
    ])
    expect(branchContext.messages).toEqual([])

    const refused = await send(ultimate, 'second')
    expect(refused.status).toBe(500)
    expect(refused.data.error).toContain('already @ultimate')
  } finally {
    await server.close()
  }
})
