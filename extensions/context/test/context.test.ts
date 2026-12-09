import type { Message } from '@earendil-works/pi-ai'
import { expect, it } from 'vitest'
import type { ActionContext } from '../../../server/actions.ts'
import { actions } from '../server.ts'

const tool = (name: string) => ({ name, description: `${name} things\nmore`, parameters: {} })
const system = (change: Omit<Extract<Message, { role: 'system' }>, 'role' | 'timestamp'>) =>
  ({ role: 'system', timestamp: 0, ...change }) as Message

it('reads the sections and tools of the current context, with later changes applied', async () => {
  const messages = [
    system({
      content: 'base',
      sections: { identity: '# You are Ultimate\nmore', tools: '<tools>\nRead files' },
      toolsAdded: [tool('read'), tool('bash')],
    }),
    { role: 'user', content: 'hi', timestamp: 0 } as Message,
    system({ content: '', sections: { tools: null }, toolsRemoved: [{ name: 'bash' }] }),
  ]
  const host = {
    harness: () => ({ conversation: async () => ({ context: async () => ({ messages }) }) }),
  }
  const prompt = await actions.prompt(null, {
    host,
    conversationId: 2,
    signal: new AbortController().signal,
  } as unknown as ActionContext)
  expect(prompt.sections).toEqual([
    { name: 'identity', hint: 'You are Ultimate', tokens: expect.any(Number) },
  ])
  expect(prompt.tools).toEqual([{ name: 'read', hint: 'read things', tokens: expect.any(Number) }])
})
