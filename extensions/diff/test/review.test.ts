import type { ConversationId } from '@earendil-works/pi-durable'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { fauxServer, post, removeTemp, temp } from '../../../test/helpers.ts'
import { Workspaces } from '../../workspaces/workspaces.ts'
import type { ReviewComment } from '../refs.ts'
import { checkReview, code, reviewText } from '../review.shared.ts'

const comment = (overrides: Partial<ReviewComment> = {}): ReviewComment => ({
  path: 'src/app.ts',
  side: 'new',
  line: 3,
  quote: 'const a = 1',
  text: 'Name this.',
  ...overrides,
})

it('fences quotes so their backticks cannot close the fence, with a language from the path', () => {
  expect(
    reviewText({
      note: 'Mostly naming.',
      comments: [
        comment({ path: 'docs/a.md', quote: '```ts' }),
        comment({ path: 'Makefile', side: 'old', line: 9, quote: 'all:' }),
      ],
    }),
  ).toBe(
    [
      'Review of your diff (2 comments)',
      'Mostly naming.',
      '`docs/a.md:3` (new line)\n````md\n```ts\n````\nName this.',
      '`Makefile:9` (removed line)\n```\nall:\n```\nName this.',
    ].join('\n\n'),
  )
  expect(code('`edge`')).toBe('`` `edge` ``')
  expect(code('tab\there')).toBe('`tab\\there`')
})

it('trims comments, drops a blank note and refuses bad reviews', () => {
  expect(checkReview({ note: ' ', comments: [comment({ text: ' Fix. ' })] })).toEqual({
    comments: [comment({ text: 'Fix.' })],
  })
  const refusals: [unknown, string][] = [
    [{ comments: [] }, 'non-empty'],
    [{ comments: Array.from({ length: 51 }, () => comment()) }, 'At most 50'],
    [{ comments: [comment({ text: '  ' })] }, 'must not be empty'],
    [{ comments: [comment({ text: 'x'.repeat(4001) })] }, 'longer than 4000'],
    [{ comments: [comment({ line: 0 })] }, 'line number'],
    [{ comments: [comment({ side: 'left' as 'old' })] }, 'old or new'],
  ]
  for (const [input, error] of refusals) expect(() => checkReview(input)).toThrow(error)
})

it("sends a person's review to the branch as their input and wakes it; an agent cannot send one", async () => {
  const home = await temp('ultimate-diff-review-')
  const project = join(home, 'project')
  await mkdir(join(project, '.ultimate'), { recursive: true })
  await writeFile(join(project, '.ultimate/settings.json'), '{}')
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: project,
    userHome: home,
    home: join(home, 'state'),
    localSetup: false,
  })
  try {
    const branch = (await post(server, '/api/conversations', { title: 'Branch' })).data.id as number
    const plain = (await post(server, '/api/conversations', { title: 'Plain' })).data.id as number
    await server.harness.commit(async (tx) => {
      ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).items[String(branch)] = {
        base: 'b',
        source: project,
        target: 'main',
        branch: 'ultimate/feature',
        path: join(home, 'worktree'),
        state: 'ready',
      }
    }, context)
    const send = (args: unknown, headers: Record<string, string> = {}) =>
      fetch(`${server.url}/api/extensions/diff/actions/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url, ...headers },
        body: JSON.stringify({ args }),
      }).then(async (response) => ({ status: response.status, text: await response.text() }))
    const review = { note: 'Mostly naming.', comments: [comment()] }

    expect((await send({ conversation: plain, ...review })).text).toContain('has no branch')
    const byAgent = await send(
      { conversation: branch, ...review },
      { 'x-ultimate-source': 'agent' },
    )
    expect(byAgent.text).toContain('Only the person sends a review')

    server.host.faux!.setResponses([fauxAssistantMessage('On it.')])
    expect((await send({ conversation: branch, ...review })).status).toBe(200)
    await server.harness.waitForIdle(context)
    const conversation = (await server.harness.conversation(branch as ConversationId, context))!
    const entries = (await conversation.context(context)).entries
    const sent = entries.filter((entry) => entry.kind === 'pi.user')
    expect(sent).toHaveLength(1)
    expect(sent[0].data).toMatchObject({ review: checkReview(review) })
    const message = sent[0].model?.[0]
    expect(message && 'content' in message ? message.content : undefined).toBe(
      reviewText(checkReview(review)),
    )
    expect(entries.findLast((entry) => entry.model?.[0])?.kind).toBe('pi.assistant')
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
