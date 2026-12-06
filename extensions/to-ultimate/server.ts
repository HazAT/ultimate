import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { imageMimeTypes, maxImageBytes, maxImages } from '../../shared/protocol.ts'
import { implementAction } from '../../lib/actions.ts'
import { SubagentsApi } from '../subagents/api.ts'
import { InputEntry, SentEntry } from './entries.shared.ts'
import { SendAction } from './refs.ts'

const unwrap = <T extends object>(args: unknown) =>
  (args && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Partial<T>

function pastedImages(images: unknown) {
  const pictures = (Array.isArray(images) ? images : []).map((image: unknown) => {
    const { data, mimeType } = unwrap<{ data: unknown; mimeType: unknown }>(image)
    if (
      typeof data !== 'string' ||
      typeof mimeType !== 'string' ||
      !imageMimeTypes.includes(mimeType)
    )
      throw new Error(`Expected images as { data, mimeType: ${imageMimeTypes.join(' | ')} }`)
    if (Buffer.byteLength(data, 'base64') > maxImageBytes) throw new Error('An image exceeds 2 MiB')
    return { type: 'image' as const, data, mimeType }
  })
  if (pictures.length > maxImages) throw new Error(`At most ${maxImages} images`)
  return pictures
}

export const userActions = ['send']

export const actions = {
  send: implementAction(SendAction, async (args, { host, conversationId: from }) => {
    const { key, text, images } = unwrap<{ key: unknown; text: unknown; images: unknown }>(args)
    if (typeof key !== 'string' || !key) throw new Error('Expected a send key')
    if (typeof text !== 'string' || !text.trim()) throw new Error('Expected text')
    if (from === undefined) throw new Error('Send it from a conversation')
    const pictures = pastedImages(images)
    const ultimate = await host.need(SubagentsApi).standing('ultimate', context)
    if (from === ultimate) throw new Error('This is already @ultimate: send it here as usual')
    const harness = host.harness()
    const [target, source] = await Promise.all([
      harness.conversation(ultimate, context),
      harness.conversation(from, context),
    ])
    if (!source) throw new Error(`No conversation #${from}`)
    const typed = text.trim()
    await target!.submit(
      {
        type: 'input',
        requestId: `to-ultimate:${key}`,
        whenBusy: 'steer',
        entry: { kind: InputEntry.kind, data: { from, text: typed } },
        content: [
          {
            type: 'text',
            text: `The user typed this in #${from} and sent it to you, not to that conversation:\n${typed}`,
          },
          ...pictures,
        ],
      },
      context,
    )
    await source.submit(
      {
        type: 'write',
        requestId: `to-ultimate:sent:${key}`,
        entry: {
          kind: SentEntry.kind,
          data: {
            to: ultimate,
            text: typed,
            ...(pictures.length ? { images: pictures.length } : {}),
          },
        },
      },
      context,
    )
    return { conversation: ultimate }
  }),
}

export default function toUltimate(host: ExtensionHost) {
  host.need(SubagentsApi)
  return defineExtension({ name: 'to-ultimate' })
}
