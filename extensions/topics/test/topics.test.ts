import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, JsonObject } from '@earendil-works/pi-durable'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import type { Message } from '@earendil-works/pi-ai'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { Next, NEXT_QUESTION, NextCount } from '../next.ts'
import { fauxServer, post, sourceCopy, temp, until } from '../../../test/helpers.ts'

let ultimateRoot: string
beforeAll(async () => {
  ultimateRoot = await sourceCopy(await temp())
})
const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

const text = (message: Message) =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

async function fixture(
  reconcileArgs: () => JsonObject,
  predict: () => ReturnType<typeof fauxAssistantMessage> = () => fauxAssistantMessage('NONE'),
) {
  const home = await temp('ultimate-topics-')
  const project = await temp('ultimate-topics-project-')
  await mkdir(join(project, '.ultimate'), { recursive: true })
  await writeFile(
    join(project, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['topics'] }, summaryModel: 'faux/faux-1:off' }),
  )
  const server = await fauxServer({ ultimateRoot, projectRoot: project, home, userHome: home })
  servers.push(server)
  const requests: Message[][] = []
  const predictions: Message[][] = []
  const reply: FauxResponseFactory = (transcript) => {
    server.host.faux!.appendResponses([reply])
    const last = transcript.messages.findLast((m) => m.role !== 'system')!
    if (last.role === 'user' && text(last) === NEXT_QUESTION) {
      predictions.push([...transcript.messages])
      return predict()
    }
    requests.push([...transcript.messages])
    if (last.role === 'user' && text(last).includes('RECONCILE'))
      return fauxAssistantMessage([fauxToolCall('reconcile', reconcileArgs())], {
        stopReason: 'toolUse',
      })
    return fauxAssistantMessage(`answer to ${text(last).slice(0, 40)}`)
  }
  server.host.faux!.setResponses([reply])
  const ultimate = (
    await post(server, '/api/extensions/subagents/actions/standing', { args: { name: 'ultimate' } })
  ).data.result as ConversationId
  const entries = async (id: ConversationId) =>
    (await server.harness.commit((tx) => tx.scanEntries({ conversationId: id }, 200), context))
      .items
  const say = async (to: ConversationId, said: string) => {
    await post(server, `/api/conversations/${to}/submit`, { text: said })
    await server.harness.waitForIdle(context)
  }
  return { server, requests, predictions, ultimate, entries, say }
}

const brief = (cite: string) =>
  `BRIEF We are building the work fold, decided in ${cite}. ${'It folds finished work. '.repeat(10)}`

it("a thread's reconcile restarts it from its own cited brief and puts its suggestions in @ultimate's main", async () => {
  let cite = ''
  const { server, requests, ultimate, entries, say } = await fixture(() => ({
    context: brief(cite),
    map: [{ subject: 'Work fold', refs: [cite] }],
    suggestions: [{ kind: 'project', text: 'Build a fold tool', refs: [cite] }],
  }))
  await say(ultimate, 'a long history about the fold')
  const answer = (await entries(ultimate)).find((e) => e.kind === 'pi.assistant')!
  cite = `#${ultimate}/${answer.id}`
  const thread = (
    await post(server, '/api/extensions/threads/actions/start', {
      args: { source: ultimate, text: 'talk about the fold' },
    })
  ).data.result.id as ConversationId
  await server.harness.waitForIdle(context)

  await say(thread, 'RECONCILE now')
  await say(thread, 'where are we?')
  const after = requests.at(-1)!
  expect(after.some((m) => text(m).includes('BRIEF'))).toBe(true)
  expect(after.some((m) => text(m).includes('a long history about the fold'))).toBe(false)
  expect((await entries(thread)).some((e) => e.kind === 'pi.reset')).toBe(true)

  await until(async () => (await entries(ultimate)).some((e) => e.kind === 'topics.suggestions'))
  const card = (await entries(ultimate)).find((e) => e.kind === 'topics.suggestions')!
  expect(card.data).toMatchObject({
    from: thread,
    suggestions: [{ kind: 'project', text: 'Build a fold tool', refs: [cite] }],
  })
})

it('rejects a reconcile that cites an entry that does not exist, and keeps the history', async () => {
  const { ultimate, entries, say } = await fixture(() => ({
    context: brief('#999999/12'),
    map: [{ subject: 'Work fold', refs: ['#999999/12'] }],
  }))
  await say(ultimate, 'RECONCILE now')
  const result = (await entries(ultimate)).find((e) => e.kind === 'pi.tool-result')!
  const message = result.model![0]
  expect(message.role === 'toolResult' && message.isError).toBe(true)
  expect(text(message)).toContain('#999999/12 (no conversation #999999)')
  expect((await entries(ultimate)).some((e) => e.kind === 'pi.reset')).toBe(false)
})

it('rejects a brief citing a missing entry of a conversation below #100, and keeps the history', async () => {
  let cite = ''
  const { ultimate, entries, say } = await fixture(() => ({
    context: brief(cite),
    map: [{ subject: 'Work fold', refs: [`#${ultimate}`] }],
  }))
  expect(ultimate).toBeLessThan(100)
  cite = `#${ultimate}/999999`
  await say(ultimate, 'RECONCILE now')
  const result = (await entries(ultimate)).find((e) => e.kind === 'pi.tool-result')!
  const message = result.model![0]
  expect(message.role === 'toolResult' && message.isError).toBe(true)
  expect(text(message)).toContain(`${cite} (no entry 999999 in #${ultimate}'s history)`)
  expect((await entries(ultimate)).some((e) => e.kind === 'pi.reset')).toBe(false)
})

it('a context past the background compaction threshold gets a reconcile input instead of a summary', async () => {
  const { server, ultimate, entries, say } = await fixture(() => ({}))
  await say(ultimate, 'hello')
  await server.harness.commit(async (tx) => {
    for (let n = 0; n < 14; n++)
      await tx.appendEntry(ultimate, {
        kind: 'pi.user',
        model: [{ role: 'user', content: `Part ${n} ${'word '.repeat(4000)}`, timestamp: n }],
      })
  }, context)
  await post(server, `/api/conversations/${ultimate}/submit`, { text: 'and now?' })
  await until(async () => (await entries(ultimate)).some((e) => e.kind === 'topics.reconcile'))
  await server.harness.waitForIdle(context)
  const own = await entries(ultimate)
  expect(own.find((e) => e.kind === 'topics.reconcile')?.data).toMatchObject({ reason: 'full' })
  expect(own.some((e) => e.kind === 'pi.compaction')).toBe(false)
})

it('predicts the next prompt on the request the user would send next, outside the transcript, and counts it', async () => {
  const { server, requests, predictions, ultimate, entries, say } = await fixture(
    () => ({}),
    () => fauxAssistantMessage('unfold the\nmarmot'),
  )
  await say(ultimate, 'is the fold done?')
  const next = async () => (await server.harness.snapshot(Next, ultimate, context))?.suggestion
  await until(async () => !!(await next()))
  const answer = (await entries(ultimate)).find((e) => e.kind === 'pi.assistant')!
  expect(await next()).toEqual({ after: answer.id, text: 'unfold the marmot' })
  expect((await entries(ultimate)).filter((e) => JSON.stringify(e).includes('marmot'))).toEqual([])

  await say(ultimate, 'something else')
  const replayed = predictions[0].slice(0, -1)
  expect(requests.at(-1)!.slice(0, replayed.length)).toEqual(replayed)

  await until(async () => (await next())?.after !== answer.id)
  const { after } = (await next())!
  const seen = (args: JsonObject) =>
    post(server, '/api/extensions/topics/actions/nextSeen', {
      args: { conversation: ultimate, after, ...args },
    })
  await seen({})
  await seen({ accepted: true })
  await seen({ accepted: true })
  expect(await server.harness.snapshot(NextCount, ROOT_CONVERSATION_ID, context)).toMatchObject({
    asked: 2,
    shown: 1,
    accepted: 1,
  })
})

it.each([
  ['nothing is obvious', () => fauxAssistantMessage('NONE')],
  [
    'the prediction fails',
    () => fauxAssistantMessage('half a', { stopReason: 'error', errorMessage: 'offline' }),
  ],
])('suggests nothing when %s', async (_why, predict) => {
  const { server, ultimate, say } = await fixture(() => ({}), predict)
  await say(ultimate, 'thanks, all done')
  await until(
    async () =>
      (await server.harness.snapshot(NextCount, ROOT_CONVERSATION_ID, context))?.asked === 1,
  )
  expect((await server.harness.snapshot(Next, ultimate, context))?.suggestion).toBeUndefined()
})
