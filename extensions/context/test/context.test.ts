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
      sections: {
        identity: '# You are Ultimate\nmore',
        tools: '<tools>\nRead files',
        skills:
          '<available_skills>\n  <skill>\n    <name>verify-ui</name>\n    <description>Check a UI &amp; look</description>\n    <location>/s/verify-ui/SKILL.md</location>\n  </skill>\n</available_skills>',
      },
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
  expect(prompt.sections.map((part) => [part.name, part.hint, part.text])).toEqual([
    ['identity', 'You are Ultimate', '# You are Ultimate\nmore'],
    ['skills', '', expect.stringContaining('<available_skills>')],
  ])
  expect(prompt.skills).toEqual([
    {
      name: 'verify-ui',
      hint: 'Check a UI & look',
      text: 'Check a UI & look\n\n/s/verify-ui/SKILL.md',
      tokens: expect.any(Number),
    },
  ])
  expect(prompt.tools.map((part) => [part.name, part.hint])).toEqual([['read', 'read things']])
  expect(prompt.tools[0].text).toContain('read things\nmore')
})
