import type { AssistantMessage } from '@earendil-works/pi-ai'
import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import {
  createRegistry,
  defineExtension,
  defineTool,
  GenerationTask,
  Harness,
  hook,
  MemoryStorage,
} from '@earendil-works/pi-durable'
import type { EntryId, InputSubmissionDraft } from '@earendil-works/pi-durable'
import { obj } from '@earendil-works/pi-schema'
import { afterEach, expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { temp } from '../../../test/helpers.ts'
import { ClassifyApi } from '../../classify/api.ts'
import type { ClassifyResult, ClassifyService } from '../../classify/api.ts'
import recall from '../server.ts'
import { NUDGE_TEXT } from '../types.shared.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})

const firstAnswer = 'Should we ship this now or wait for review?'
const secondAnswer = 'One decision remains: should we ship now or wait?'
const blocks = (text: string) => [{ type: 'text', text }]

const verdict = (probability: number): ClassifyResult => ({
  model: 'fake',
  answers: {
    decision: {
      type: 'choice',
      choice: 'plain',
      confidence: probability,
      probabilities: { plain: probability, none: 1 - probability },
    },
  },
  usage: { inputTokens: 0 },
})

async function launch(probability = 0.95, hasAsk = true) {
  const models = createModels()
  const faux = fauxProvider({ tokensPerSecond: 100000 })
  models.setProvider(faux.provider)
  faux.setResponses([
    () => fauxAssistantMessage(firstAnswer),
    () => fauxAssistantMessage(secondAnswer),
  ])
  const classify = vi.fn<ClassifyService['ask']>(async () => verdict(probability))
  const ask = defineTool({
    name: 'ask',
    description: 'Ask the user a decision.',
    parameters: obj({}),
    execute: async () => ({ output: [] }),
  })
  const userHome = await temp()
  const registry = createRegistry()
  const storage = new MemoryStorage()
  storage.close = async () => {}
  registry.install(defineExtension({ name: 'test-ask', tools: [ask] }))
  let harness: Harness
  registry.install(
    recall({
      harness: () => harness,
      want: (api: unknown) => (api === ClassifyApi ? { ask: classify } : undefined),
      need: () => ({}),
      implement: () => {},
      userHome,
      projectSettings: async () => ({}),
      scanSubmissions: storage.scanSubmissions.bind(storage),
    } as never),
  )
  const observe = vi.fn<(content: AssistantMessage['content']) => void>()
  registry.install(
    defineExtension({
      name: 'test-observer',
      hooks: [
        hook(GenerationTask, {
          onYield: (answer) => {
            observe(answer.content)
            return undefined
          },
        }),
      ],
    }),
  )
  harness = await Harness.open(
    storage,
    { models, registry, settings: { followUpMode: 'all' } },
    context,
  )
  cleanups.push(() => harness.close(context))
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'faux-1' }, modelTools: hasAsk ? [ask] : [] },
  })
  harness.resume()
  const submit = (input: Omit<InputSubmissionDraft, 'type'>) =>
    root.submit({ type: 'input', ...input }, context)
  const idle = () => root.waitForIdle(context)
  const entries = async () => (await root.context(context)).entries
  const nudgeFor = (answer: EntryId) =>
    storage.submissionByRequest(root.id, `recall-nudge:${answer}`, context)
  const run = async (input: Omit<InputSubmissionDraft, 'type'>) => {
    const submitted = await submit(input)
    await idle()
    const settled = await submitted.status(context)
    if (settled.type !== 'input' || settled.status !== 'done')
      throw new Error(`Expected a done input, got ${settled.type}/${settled.status}`)
    const transcript = await entries()
    return {
      settled,
      answer: transcript.find((entry) => entry.id === settled.answer)?.model?.[0]?.content,
      entries: transcript,
    }
  }
  return { run, submit, idle, entries, nudgeFor, classify, observe }
}

it('settles a user input with its original answer, then answers one nudge without checking again', async () => {
  const { run, classify, nudgeFor } = await launch()
  const userWrote = 'Tell me if this is ready.'
  const { entries, answer, settled } = await run({ content: userWrote })
  expect(answer).toEqual(blocks(firstAnswer))
  expect(classify).toHaveBeenCalledTimes(1)
  expect(classify.mock.calls[0][0].state).toEqual({ userWrote, agentEnded: firstAnswer })
  const nudges = entries.filter((entry) => entry.kind === 'recall.nudge')
  expect(nudges).toHaveLength(1)
  const [nudge] = nudges
  expect(nudge).toMatchObject({ input: true, data: { answer: settled.answer } })
  expect(nudge.id).toBeGreaterThan(settled.answer)
  expect(nudge.model?.[0]?.content).toBe(NUDGE_TEXT)
  const last = entries.at(-1)
  expect(last?.model?.[0]?.content).toEqual(blocks(secondAnswer))
  expect(await nudgeFor(settled.answer)).toMatchObject({
    status: 'done',
    entry: nudge.id,
    answer: last?.id,
  })
})

it('answers a queued follow-up and the nudge without skipping a later yield observer', async () => {
  const f = await launch(0.89)
  const checking = Promise.withResolvers<void>()
  const classify = Promise.withResolvers<ClassifyResult>()
  f.classify.mockImplementationOnce(() => {
    checking.resolve()
    return classify.promise
  })
  const original = await f.submit({ content: 'Tell me if this is ready.' })
  await checking.promise
  const userWrote = 'Include the review status.'
  const { originalWhileChecking, followUp, followUpWhileChecking } = await (async () => {
    try {
      const queued = await f.submit({ content: userWrote, whenBusy: 'followUp' })
      return {
        originalWhileChecking: await original.status(context),
        followUp: queued,
        followUpWhileChecking: await queued.status(context),
      }
    } finally {
      classify.resolve(verdict(0.95))
    }
  })()
  await f.idle()
  expect(followUpWhileChecking.status).toBe('queued')
  if (originalWhileChecking.type !== 'input' || originalWhileChecking.status !== 'done')
    throw new Error('The original input did not settle')
  expect(await original.status(context)).toEqual(originalWhileChecking)
  const entries = await f.entries()
  expect(
    entries.find((entry) => entry.id === originalWhileChecking.answer)?.model?.[0]?.content,
  ).toEqual(blocks(firstAnswer))
  const last = entries.at(-1)
  expect(last?.model?.[0]?.content).toEqual(blocks(secondAnswer))
  expect(await followUp.status(context)).toMatchObject({ status: 'done', answer: last?.id })
  expect(await f.nudgeFor(originalWhileChecking.answer)).toMatchObject({
    status: 'done',
    answer: last?.id,
  })
  expect(f.observe.mock.calls).toEqual([[blocks(firstAnswer)], [blocks(secondAnswer)]])
  expect(f.classify.mock.calls.map(([request]) => request.state)).toEqual([
    { userWrote: 'Tell me if this is ready.', agentEnded: firstAnswer },
    { userWrote, agentEnded: secondAnswer },
  ])
})

it('does not classify a run answering another agent', async () => {
  const { run, classify } = await launch()
  const text = 'Finished the work.'
  const { answer } = await run({
    content: text,
    entry: { kind: 'board.message', data: { id: 1, from: 2, text } },
  })
  expect(classify).not.toHaveBeenCalled()
  expect(answer).toEqual(blocks(firstAnswer))
})

it('does not classify a plain pi.user input submitted by an automation', async () => {
  const { run, classify } = await launch()
  const { entries, answer } = await run({
    content: 'Summarize the scheduled check.',
    requestId: 'automation-run:1',
  })
  expect(entries.some((entry) => entry.kind === 'pi.user')).toBe(true)
  expect(classify).not.toHaveBeenCalled()
  expect(answer).toEqual(blocks(firstAnswer))
})

it('does not classify an agent without the ask tool', async () => {
  const { run, classify } = await launch(0.95, false)
  const { answer } = await run({ content: 'Is this ready?' })
  expect(classify).not.toHaveBeenCalled()
  expect(answer).toEqual(blocks(firstAnswer))
})

it.each(['below threshold', 'throwing'] as const)(
  'does not nudge when Classify is %s',
  async (result) => {
    const { run, classify, observe } = await launch(0.89)
    if (result === 'throwing') classify.mockRejectedValueOnce(new Error('Classifier failed'))
    const { entries, answer } = await run({ content: 'Is this ready?' })
    expect(classify).toHaveBeenCalledTimes(1)
    expect(answer).toEqual(blocks(firstAnswer))
    expect(entries.some((entry) => entry.kind === 'recall.nudge')).toBe(false)
    expect(observe.mock.calls).toEqual([[answer]])
  },
)
