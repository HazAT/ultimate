// Pi upstream: @earendil-works/pi-ai@1.11.0 dist/api/openai-responses-shared.js and dist/api/transform-messages.js — tests the patched audio conversion and downgrade. Drop when upstream supports audio input.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fauxAssistantMessage, normalizeContext } from '@earendil-works/pi-ai'
import type { AudioContent, Message, UserMessage } from '@earendil-works/pi-ai'
import { convertResponsesMessages } from '@earendil-works/pi-ai/api/openai-responses-shared'
import { transformMessages } from '@earendil-works/pi-ai/api/transform-messages'
import { openaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex'
import { AgentDoc } from '@earendil-works/pi-durable'
import type { GenerationHooks, HookApi } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { removeTemp, temp } from '../../../test/helpers.ts'
import { withAttachments } from '../../../web/src/app/attachments.ts'
import attachments from '../server.ts'

const provider = openaiCodexProvider()
const astra = provider.getModels().find((model) => model.id === 'gpt-6.3-astra')!
const sol = provider.getModels().find((model) => model.id === 'gpt-6.2-sol')!
const audio: AudioContent = { type: 'audio', mimeType: 'audio/wav', data: 'UklGRg==' }

it('adds native audio for a capable model without changing the saved attachment reference', async () => {
  const home = await temp()
  try {
    const dir = join(home, 'attachments', '1234567890123-upload')
    const name = 'speech.wav'
    const path = join(dir, name)
    await mkdir(dir, { recursive: true })
    await writeFile(path, audio.data, 'base64')
    const text = withAttachments('Transcribe this', [
      { name, path, size: '4 B', mimeType: 'audio/wav' },
    ])
    const message: UserMessage = { role: 'user', content: text, timestamp: 1 }
    const extension = attachments({
      home,
      onOpen: () => {},
      notice: () => {},
      resource: (_, create) => create(),
    })
    const hooks = extension.hooks![0].handlers as GenerationHooks
    const request = async (modelId: string) => {
      const messages = [message]
      const api = {
        conversationId: 1,
        models: {
          getModel: (providerId: string, id: string) =>
            provider.getModels().find((model) => model.provider === providerId && model.id === id),
        },
        snapshot: async (token: unknown) =>
          token === AgentDoc ? { model: { provider: provider.id, modelId } } : undefined,
      } as unknown as HookApi
      return (await hooks.beforeRequest({ messages }, api, context))?.messages ?? messages
    }

    expect(await request(astra.id)).toEqual([
      { ...message, content: [{ type: 'text', text }, audio] },
    ])
    expect(await request(sol.id)).toEqual([{ ...message, content: text }])
    expect(message.content).toBe(text)
  } finally {
    await removeTemp(home)
  }
})

it('converts both user and tool audio into Codex input_audio, and omits it for a model without audio', () => {
  const toolCallId = 'call_listen|fc_listen'
  const messages: Message[] = [
    { role: 'user', content: [audio], timestamp: 1 },
    {
      ...fauxAssistantMessage(''),
      api: astra.api,
      provider: astra.provider,
      model: astra.id,
      content: [{ type: 'toolCall', id: toolCallId, name: 'listen', arguments: {} }],
      stopReason: 'toolUse',
    },
    {
      role: 'toolResult',
      toolCallId,
      toolName: 'listen',
      content: [audio],
      isError: false,
      timestamp: 3,
    },
  ]
  const part = { type: 'input_audio', audio_url: 'data:audio/wav;base64,UklGRg==' }
  expect(
    convertResponsesMessages(astra, normalizeContext({ messages }), new Set([provider.id])),
  ).toEqual([
    { role: 'user', content: [part] },
    expect.objectContaining({ type: 'function_call', call_id: 'call_listen' }),
    { type: 'function_call_output', call_id: 'call_listen', output: [part] },
  ])

  const placeholder = { type: 'text', text: '(audio omitted: model does not support audio)' }
  expect(transformMessages(messages, sol)).toMatchObject([
    { role: 'user', content: [placeholder] },
    { role: 'assistant' },
    { role: 'toolResult', content: [placeholder] },
  ])
})
