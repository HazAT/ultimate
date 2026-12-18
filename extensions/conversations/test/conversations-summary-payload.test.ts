import { until } from '../../../test/helpers.ts'
import type { Models } from '@earendil-works/pi-ai'
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import { expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { Overview } from '../api.ts'
import { exchangeMessages, generateSummary, Summaries, summaryInput } from '../summary.ts'
import { launch, luna } from './conversations-summary-helpers.ts'

it('parses summary JSON wrapped in a single markdown code fence', async () => {
  const fenced = (text: string) =>
    generateSummary(
      {} as Models,
      'Request',
      new AbortController().signal,
      true,
      {
        model: luna,
        response: { provider: luna.provider, model: luna.id, stopReason: 'stop', text },
      },
      'intent',
    )
  const summary = JSON.stringify({
    title: 'Improve the sidebar',
    summary: 'Renders ``` fences and {nested braces} inside summary text.',
  })
  for (const text of [
    '```json\n' + summary + '\n```',
    '```\n' + summary + '\n```',
    ' \n```json\n' + summary + '\n```\n ',
  ])
    await expect(fenced(text)).resolves.toEqual({
      activity: '',
      title: 'Improve the sidebar',
      summary: 'Renders ``` fences and {nested braces} inside summary text.',
    })
  await expect(fenced('```json\n{"title": "Unbalanced')).rejects.toThrow(SyntaxError)
  await expect(fenced('```json\n' + summary)).rejects.toThrow(SyntaxError)
})

const userMessage = (content: string) => ({ role: 'user' as const, content, timestamp: 1 })

it('leaves a Play note out of what names and summarizes a conversation', () => {
  const user = userMessage
  const entries = [
    { kind: 'pi.user', model: [user('phases demo')] },
    { kind: 'pause.note', model: [user('Paused for 1m; the run continued after Play.')] },
  ] as unknown as Parameters<typeof exchangeMessages>[0]['entries']
  const contributions = entries.map((entry) => entry.model ?? [])
  const input = summaryInput(exchangeMessages({ entries, contributions }))
  expect(input).toContain('user: phases demo')
  expect(input).not.toContain('Paused for')
})

it('keeps the start and end of a long reply and marks what it left out', () => {
  const report = `Verdict: NEEDS CHANGES\n${'finding '.repeat(500)}\nResidual risks: none.`
  const input = summaryInput([
    { role: 'assistant', content: [{ type: 'text', text: report }] } as never,
  ])
  expect(input).toContain('assistant: Verdict: NEEDS CHANGES')
  expect(input).toContain(`[… ${report.length - 2400} characters omitted for length …]`)
  expect(input.endsWith('Residual risks: none.')).toBe(true)
})

it('stores and exposes a feature and keeps it when omitted', async () => {
  const fixture = await launch()
  fixture.generated.mockResolvedValueOnce({
    activity: 'Added labels.',
    title: 'Feature labels',
    summary: 'Added labels.',
    feature: 'Conversation sidebar',
  })
  await fixture.exchange()
  expect((await fixture.read())?.feature).toBe('Conversation sidebar')
  const row = async () =>
    (await fixture.server.harness.snapshot(Overview, fixture.server.root.id, context))
      ?.conversations[fixture.server.root.id]
  await until(async () => (await row())?.feature === 'Conversation sidebar')
  for (let count = 2; count <= 4; count++) await fixture.exchange()
  expect(fixture.generated.mock.calls.at(-1)![1]).toContain(
    'Previous feature: Conversation sidebar',
  )
  expect((await fixture.read())?.feature).toBe('Conversation sidebar')
  expect((await fixture.read())?.summary).toBe('Added concise summaries to the sidebar.')
  expect(
    (await fixture.server.harness.snapshot(Metadata, fixture.server.root.id, context))?.title,
  ).toBe('Improve the conversation sidebar')
})

it('validates reply-only JSON and rejects a malformed activity', async () => {
  let output: unknown = {
    activity: 'Asked the coordinator to choose a deployment target.',
  }
  const stream = vi.fn<Models['streamSimple']>(() => {
    const events = new AssistantMessageEventStream()
    const answer = fauxAssistantMessage(JSON.stringify(output))
    events.push({ type: 'done', reason: 'stop', message: answer })
    events.end()
    return events
  })
  const getModel = vi.fn<(provider: string, id: string) => { provider: string; id: string }>(
    () => ({ provider: 'openai-codex', id: 'gpt-6-luna' }),
  )
  const models = {
    getModel,
    streamSimple: stream,
  } as unknown as Models
  expect(
    await generateSummary(models, 'Untrusted reply text', new AbortController().signal, false, {
      model: luna,
    }),
  ).toEqual(output)
  expect(getModel).toHaveBeenCalledWith('openai-codex', 'gpt-6-luna')
  expect(stream.mock.calls.at(-1)![1].systemPrompt).not.toContain('"feature"')
  expect(stream.mock.calls.at(-1)![2]?.maxTokens).toBe(2048)
  output = {
    activity: 'Done.',
    title: 'Title',
    summary: 'Summary',
    feature: 'Bash rendering',
  }
  expect(
    await generateSummary(models, 'Reply', new AbortController().signal, true, { model: luna }),
  ).toEqual(output)
  expect(stream.mock.calls.at(-1)![1].systemPrompt).toContain(
    'Keep the previous title verbatim unless the conversation has clearly moved to a different subject',
  )
  expect(stream.mock.calls.at(-1)![1].systemPrompt).toContain('Also include "feature"')
  expect(stream.mock.calls.at(-1)![1].systemPrompt).toContain('Keep the previous feature exactly')
  await generateSummary(
    models,
    'Initial input',
    new AbortController().signal,
    true,
    { model: luna },
    'intent',
  )
  expect(stream.mock.calls.at(-1)![1].systemPrompt).toContain('initial intent')
  expect(stream.mock.calls.at(-1)![1].systemPrompt).not.toContain('Keep the previous title')
  expect(stream.mock.calls.at(-1)![1].systemPrompt).toContain('Also include "feature"')
  for (const malformed of [{}, { activity: null }, { activity: ['Done.'] }, null]) {
    output = malformed
    await expect(
      generateSummary(models, 'Reply', new AbortController().signal, false, { model: luna }),
    ).rejects.toThrow('Invalid reply summary response')
  }
})

it('passes Previous title on reply refreshes, omitting unsummarized placeholders and cleared titles', async () => {
  const fixture = await launch()
  await fixture.server.harness.commit(async (tx) => {
    ;(await tx.doc(Metadata, fixture.server.root.id)).title = 'Raw prompt placeholder…'
    ;(await tx.doc(Summaries, fixture.server.root.id)).generatedTitle = 'Raw prompt placeholder…'
  }, context)
  fixture.generated.mockResolvedValueOnce({
    activity: 'Investigated latency.',
    title: 'Analyze response latency in chat',
    summary: 'Investigating response latency.',
    feature: 'Chat',
  })
  await fixture.exchange()
  expect(fixture.generated.mock.calls[0][1]).not.toContain('Previous title:')
  fixture.generated.mockResolvedValueOnce({
    activity: 'Opened the fix PR.',
    title: 'Analyze response latency in chat',
    summary: 'Opened PR fixing the latency regression.',
    feature: 'Chat',
  })
  await fixture.exchange()
  expect(fixture.generated.mock.calls[1][1]).toContain(
    'Previous title: Analyze response latency in chat',
  )
  expect(await fixture.titleChanges()).toHaveLength(1)
  await fixture.action('rename', '')
  await fixture.exchange()
  expect(fixture.generated.mock.calls[2][1]).not.toContain('Previous title:')
})
