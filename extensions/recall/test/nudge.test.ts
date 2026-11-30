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
import type { InputSubmissionDraft } from '@earendil-works/pi-durable'
import { obj } from '@earendil-works/pi-schema'
import { afterEach, expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { temp } from '../../../test/helpers.ts'
import { ClassifyApi } from '../../classify/api.ts'
import type { ClassifyService } from '../../classify/api.ts'
import recall from '../server.ts'
import { NUDGE_TEXT } from '../types.shared.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})

const firstAnswer = 'Should we ship this now or wait for review?'
const secondAnswer = 'One decision remains: should we ship now or wait?'

async function launch(probability = 0.95, hasAsk = true) {
  const models = createModels()
  const faux = fauxProvider({ tokensPerSecond: 100000 })
  models.setProvider(faux.provider)
  faux.setResponses([
    () => fauxAssistantMessage(firstAnswer),
    () => fauxAssistantMessage(secondAnswer),
  ])
  const classify = vi.fn<ClassifyService['ask']>(async () => ({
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
  }))
  const ask = defineTool({
    name: 'ask',
    description: 'Ask the user a decision.',
    parameters: obj({}),
    execute: async () => ({ output: [] }),
  })
  const userHome = await temp()
  const registry = createRegistry()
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
  const storage = new MemoryStorage()
  storage.close = async () => {}
  harness = await Harness.open(storage, { models, registry }, context)
  cleanups.push(() => harness.close(context))
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'faux-1' }, modelTools: hasAsk ? [ask] : [] },
  })
  harness.resume()
  const run = async (input: Omit<InputSubmissionDraft, 'type'>) => {
    const submitted = await root.submit({ type: 'input', ...input }, context)
    const settled = await submitted.wait(context)
    expect(settled.status).toBe('done')
    const entries = (await root.context(context)).entries
    const answer = settled.status === 'done' && entries.find((entry) => entry.id === settled.answer)
    return { answer: answer && answer.model?.[0]?.content, entries }
  }
  return { run, classify, observe }
}

it('continues a user run once and settles its input with the second answer', async () => {
  const { run, classify, observe } = await launch()
  const userWrote = 'Tell me if this is ready.'
  const { entries, answer } = await run({ content: userWrote })
  expect(classify).toHaveBeenCalledTimes(1)
  expect(classify.mock.calls[0][0].state).toEqual({ userWrote, agentEnded: firstAnswer })
  expect(
    entries.filter((entry) => entry.kind === 'pi.user').map((entry) => entry.model?.[0]?.content),
  ).toEqual([userWrote, NUDGE_TEXT])
  expect(answer).toEqual([{ type: 'text', text: secondAnswer }])
  expect(observe.mock.calls).toEqual([[answer]])
})

it('does not classify a run answering another agent', async () => {
  const { run, classify } = await launch()
  const text = 'Finished the work.'
  const { answer } = await run({
    content: text,
    entry: { kind: 'board.message', data: { id: 1, from: 2, text } },
  })
  expect(classify).not.toHaveBeenCalled()
  expect(answer).toEqual([{ type: 'text', text: firstAnswer }])
})

it('does not classify a plain pi.user input submitted by an automation', async () => {
  const { run, classify } = await launch()
  const { entries, answer } = await run({
    content: 'Summarize the scheduled check.',
    requestId: 'automation-run:1',
  })
  expect(entries.some((entry) => entry.kind === 'pi.user')).toBe(true)
  expect(classify).not.toHaveBeenCalled()
  expect(answer).toEqual([{ type: 'text', text: firstAnswer }])
})

it('does not classify an agent without the ask tool', async () => {
  const { run, classify } = await launch(0.95, false)
  const { answer } = await run({ content: 'Is this ready?' })
  expect(classify).not.toHaveBeenCalled()
  expect(answer).toEqual([{ type: 'text', text: firstAnswer }])
})

it('lets later yield observers see an answer below the threshold', async () => {
  const { run, classify, observe } = await launch(0.89)
  const { answer } = await run({ content: 'Is this ready?' })
  expect(classify).toHaveBeenCalledTimes(1)
  expect(answer).toEqual([{ type: 'text', text: firstAnswer }])
  expect(observe.mock.calls).toEqual([[answer]])
})
