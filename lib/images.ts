import type { ConversationId, EntryId, EntryRecord, Tx } from '@earendil-works/pi-durable'
import { int, lit, union } from '@earendil-works/pi-schema'
import { imagesOf, latestImagesEntry } from './entries.shared.ts'
import { offsetEntryId } from './ids.shared.ts'
import { stepOf } from './tool-steps.ts'
import { imageMimeTypes, maxImageBytes, maxImages } from '../shared/protocol.ts'

export type ImagesRef = 'latest' | EntryId
export const SCAN_PAGE = 200

export async function resolveImages(tx: Tx, from: ConversationId, ref: ImagesRef) {
  let entry: EntryRecord | undefined
  if (ref === 'latest') entry = await latestImagesEntry(tx, from)
  else {
    if (!Number.isInteger(ref) || ref < 1)
      throw new Error('images must be "latest" or the id of an entry with images')
    entry = (
      await tx.scanEntries(
        {
          conversationId: from,
          minEntryId: ref,
          maxEntryId: ref,
        },
        1,
      )
    ).items[0]
    if (!entry) throw new Error(`images: entry ${ref} is not in this conversation`)
  }
  const images = imagesOf(entry)
  if (!images.length) throw new Error(`images: entry ${entry.id} has no images`)
  if (images.length > maxImages)
    throw new Error(
      `images: entry ${entry.id} has ${images.length} images; at most ${maxImages} go along`,
    )
  for (const image of images)
    if (
      !imageMimeTypes.includes(image.mimeType) ||
      Buffer.byteLength(image.data, 'base64') > maxImageBytes
    )
      throw new Error(`images: entry ${entry.id} has an unsupported image or one over 2 MiB`)
  const label = await labelOf(tx, from, entry)
  return { entry: entry.id, count: images.length, ...(label ? { label } : {}) }
}

async function labelOf(tx: Tx, from: ConversationId, entry: EntryRecord) {
  const call = entry.model?.find((message) => message.role === 'toolResult')?.toolCallId
  if (!call) return undefined
  const before = { conversationId: from, maxEntryId: offsetEntryId(entry.id, -1) }
  for (const earlier of (await tx.scanEntries(before, 20)).items)
    for (const message of earlier.model ?? [])
      if (message.role === 'assistant')
        for (const block of message.content)
          if (block.type === 'toolCall' && block.id === call)
            return stepOf(block.name, block.arguments)
  return undefined
}
export const imagesParameter = union([lit('latest'), int({ minimum: 1 })], {
  description:
    'Forward images from your conversation: "latest" for those of this turn (your current input, or a tool result such as a screenshot since; it fails when there are none), or an entry id for older ones.',
})
