// The composer's paperclip attaches images picked from the device, the only way in on a phone whose keyboard cannot
// paste them; the conversation receives the image. Any other file is stored on the host and referenced by its path.
// Selectors start at #app: a reload's resume overlay briefly shows an inert copy of the composer that would take the
// file instead. Open the standing conversation explicitly: on bare / the enabled fallback root composer can still
// be replaced by the shared UI's initial selection. Pick only once that conversation's paperclip is enabled.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { Standing } from '../../extensions/subagents/api.ts'
import { context } from '../../server/harness.ts'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import { chromium } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { maxImageBytes } from '../../shared/protocol.ts'
import { prebuiltServer, post, temp, until } from '../helpers.ts'
import { browserPages } from './browser-pages-helpers.ts'

let home: string
let server: Awaited<ReturnType<typeof prebuiltServer>>
beforeAll(async () => {
  home = await temp('ultimate-image-attachments-')
  server = await prebuiltServer({ userHome: home, home: join(home, 'state') })
})
afterAll(async () => server?.close())
const newPage = browserPages(chromium)

async function openStandingComposer() {
  await server.harness.commit(async (tx) => {
    delete (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
  }, context)
  const { data } = await post(server, '/api/extensions/subagents/actions/standing', {
    args: { name: 'ultimate' },
  })
  const id = data.result as ConversationId
  const page = await newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(`${server.url}/?conversation=${id}`)
  const editor = page.locator(`#app [data-ui="composer"] textarea[data-conversation="${id}"]`)
  await editor.waitFor()
  return { id, page, editor }
}

// A 1×1 PNG.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

it('attaches an image picked with the paperclip and sends it', async () => {
  let received: { data: string; mimeType: string } | undefined
  server.host.faux!.setResponses([
    (transcript) => {
      const last = transcript.messages.at(-1)!
      if (last.role === 'user' && Array.isArray(last.content))
        received = last.content.find((block) => block.type === 'image')
      return fauxAssistantMessage('Got it.')
    },
  ])
  const { id, page, editor } = await openStandingComposer()
  await page
    .locator(
      '#app [data-ui="composer"] label[aria-label="Attach files"] input[type="file"]:enabled',
    )
    .setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: png })
  await page.locator('#app [data-ui="composer"] [aria-label="Remove image 1"]').waitFor()
  await editor.press('Enter')
  await until(async () => !!received)
  await (await server.harness.conversation(id, context))!.waitForIdle(context)
  expect(received!.mimeType).toBe('image/png')
  expect(Buffer.from(received!.data, 'base64').equals(png)).toBe(true)
})

it('uploads a PDF picked with the paperclip and sends its path, not its bytes', async () => {
  let received: unknown
  server.host.faux!.setResponses([
    (transcript) => {
      received = transcript.messages.at(-1)!.content
      return fauxAssistantMessage('Read it.')
    },
  ])
  const { id, page, editor } = await openStandingComposer()
  const pdf = Buffer.from('%PDF-1.7 report')
  await page
    .locator(
      '#app [data-ui="composer"] label[aria-label="Attach files"] input[type="file"]:enabled',
    )
    .setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: pdf })
  await page
    .locator('#app [data-ui="composer"] [data-ui="file-chip"]', { hasText: 'PDF' })
    .waitFor()
  await editor.fill('Summarise this')
  await editor.press('Enter')
  await until(async () => received !== undefined)
  await (await server.harness.conversation(id, context))!.waitForIdle(context)
  const text = typeof received === 'string' ? received : JSON.stringify(received)
  const path = /at `([^`]+report\.pdf)`/.exec(text)?.[1]
  expect(path?.startsWith(join(home, 'state', 'attachments'))).toBe(true)
  expect((await readFile(path!)).equals(pdf)).toBe(true)
  // The transcript shows the file as a chip, never the raw line.
  await page.locator('#app [data-ui="file-chip"]', { hasText: 'report.pdf' }).last().waitFor()
  expect(await page.locator('text=Attached file:').count()).toBe(0)
})

it('resizes a pasted image over the limit and sends it', async () => {
  let received: { data: string; mimeType: string } | undefined
  server.host.faux!.setResponses([
    (transcript) => {
      const last = transcript.messages.at(-1)!
      if (last.role === 'user' && Array.isArray(last.content))
        received = last.content.find((block) => block.type === 'image')
      return fauxAssistantMessage('Got it.')
    },
  ])
  const page = await newPage({ viewport: { width: 1280, height: 900 } })
  const { data } = await post(server, '/api/conversations', {})
  await page.goto(`${server.url}/?conversation=${data.id}`)
  const editor = page.locator(`#app [data-ui="composer"] textarea[data-conversation="${data.id}"]`)
  await editor.waitFor()
  // A 3000×2400 PNG of noise: far over 2 MiB, as a phone photo or 5K screenshot would be. It takes a while to make,
  // and the composer may render a new editor meanwhile, so the paste goes to the one on the page once it is made.
  const size = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(3000, 2400)
    const drawing = canvas.getContext('2d')!
    const pixels = drawing.createImageData(3000, 2400)
    crypto.getRandomValues(pixels.data.subarray(0, 65536))
    for (let i = 65536; i < pixels.data.length; i += 65536)
      pixels.data.copyWithin(i, ((i * 7) % 65536) & ~3, Math.min(i + 65536, pixels.data.length))
    for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = 255
    drawing.putImageData(pixels, 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([blob], 'big.png', { type: 'image/png' }))
    document
      .querySelector('#app [data-ui="composer"] textarea')!
      .dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true }))
    return blob.size
  })
  expect(size).toBeGreaterThan(maxImageBytes)
  const note = page.locator('[data-ui="composer"] [data-ui="file-chip"][title^="Resized"]')
  await note.waitFor()
  expect(await note.getAttribute('title')).toMatch(/^Resized \d+\.\d MB · 3000×2400 → 2000×1600$/)
  await editor.press('Enter')
  await until(async () => !!received)
  await (await server.harness.conversation(data.id as ConversationId, context))!.waitForIdle(
    context,
  )
  const image = received!
  expect(image.mimeType).toBe('image/webp')
  expect(Buffer.byteLength(image.data, 'base64')).toBeLessThanOrEqual(maxImageBytes)
})
