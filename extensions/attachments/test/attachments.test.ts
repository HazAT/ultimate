import { mkdir, readdir, readFile, utimes } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { KEPT_MS, PIECE_BYTES } from '../limits.shared.ts'
import { actions, sweep } from '../server.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { splitAttachments, withAttachments } from '../../../web/src/app/attachments.ts'
import { removeTemp, temp } from '../../../test/helpers.ts'

const cleanup: string[] = []
afterEach(async () => {
  for (const root of cleanup.splice(0)) await removeTemp(root)
})

async function context() {
  const home = await temp()
  cleanup.push(home)
  const resources = new Map<string, unknown>()
  const resource = (key: string, create: () => unknown) => {
    if (!resources.has(key)) resources.set(key, create())
    return resources.get(key)
  }
  return {
    host: { home, resource },
    signal: new AbortController().signal,
  } as unknown as ActionContext
}

it('stores an uploaded file under the home by its bare name and returns its path', async () => {
  const ctx = await context()
  const data = Buffer.from('%PDF-1.7 report').toString('base64')
  const { path } = await actions.upload(
    { name: '../../etc/re`port.pdf', size: 15, offset: 0, data },
    ctx,
  )
  expect(dirname(dirname(path!))).toBe(join(ctx.host.home, 'attachments'))
  expect(path!.endsWith('/report.pdf')).toBe(true)
  expect(await readFile(path!, 'utf8')).toBe('%PDF-1.7 report')
})

it('assembles a video from ordered pieces and names its path only after the last one', async () => {
  const ctx = await context()
  const clip = Buffer.concat([Buffer.alloc(PIECE_BYTES, 1), Buffer.from('end')])
  const piece = (offset: number, end: number, id?: string) =>
    actions.upload(
      {
        name: 'IMG_0001.MOV',
        size: clip.length,
        offset,
        data: clip.subarray(offset, end).toString('base64'),
        ...(id ? { id } : {}),
      },
      ctx,
    )
  const first = await piece(0, PIECE_BYTES)
  expect(first.path).toBeUndefined()
  const folder = join(ctx.host.home, 'attachments', first.id)
  expect(await readdir(folder)).toEqual(['.partial'])
  await expect(piece(0, 3, first.id)).rejects.toThrow(`Expected the piece at ${PIECE_BYTES}, got 0`)
  const last = await piece(PIECE_BYTES, clip.length, first.id)
  expect(last.path).toBe(join(folder, 'IMG_0001.MOV'))
  expect((await readFile(last.path!)).equals(clip)).toBe(true)
  await expect(piece(PIECE_BYTES, clip.length, first.id)).rejects.toThrow(
    'canceled or has finished',
  )
})

it('allows 256 MB for a video and 8 MB for anything else', async () => {
  const ctx = await context()
  const data = Buffer.from('x').toString('base64')
  await expect(
    actions.upload({ name: 'big.zip', size: 8 * 1024 * 1024 + 1, offset: 0, data }, ctx),
  ).rejects.toThrow('big.zip is over 8 MB')
  await expect(
    actions.upload({ name: 'clip.mp4', size: 256 * 1024 * 1024 + 1, offset: 0, data }, ctx),
  ).rejects.toThrow('clip.mp4 is over 256 MB')
  expect(
    await actions.upload({ name: 'clip.mp4', size: 256 * 1024 * 1024, offset: 0, data }, ctx),
  ).not.toHaveProperty('path')
})

it('deletes a canceled upload, keeps a finished one, and refuses an id outside the folder', async () => {
  const ctx = await context()
  const data = Buffer.from('abc').toString('base64')
  const open = await actions.upload({ name: 'a.mp4', size: 6, offset: 0, data }, ctx)
  const done = await actions.upload({ name: 'b.pdf', size: 3, offset: 0, data }, ctx)
  await actions.cancel({ id: open.id }, ctx)
  await actions.cancel({ id: done.id }, ctx)
  expect(await readdir(join(ctx.host.home, 'attachments'))).toEqual([done.id])
  await expect(actions.cancel({ id: '../..' }, ctx)).rejects.toThrow('Unknown upload id')
})

it('removes an upload a restart interrupted, never one still running', async () => {
  const ctx = await context()
  const data = Buffer.from('abc').toString('base64')
  const interrupted = await actions.upload({ name: 'a.mp4', size: 6, offset: 0, data }, ctx)
  const startedAt = Date.now() + 1000
  const running = await actions.upload({ name: 'b.mp4', size: 6, offset: 0, data }, ctx)
  await utimes(
    join(ctx.host.home, 'attachments', running.id, '.partial'),
    startedAt / 1000 + 1,
    startedAt / 1000 + 1,
  )
  await sweep(ctx.host.home, Date.now(), startedAt)
  expect(await readdir(join(ctx.host.home, 'attachments'))).toEqual([running.id])
  expect(interrupted.path).toBeUndefined()
})

it('removes uploads older than 30 days and keeps newer ones', async () => {
  const { host } = await context()
  const now = Date.now()
  const old = `${now - KEPT_MS - 1}-aaaa`
  const fresh = `${now - 1000}-bbbb`
  for (const name of [old, fresh])
    await mkdir(join(host.home, 'attachments', name), { recursive: true })
  await sweep(host.home, now)
  expect(await readdir(join(host.home, 'attachments'))).toEqual([fresh])
})

it('references files in the prompt as lines the transcript reads back as chips', () => {
  const file = {
    name: 'report.pdf',
    size: '1.2 MB',
    mimeType: 'application/pdf',
    path: '/h/attachments/1-a/report.pdf',
  }
  const text = withAttachments('Summarise this', [file])
  expect(text).toBe(
    'Summarise this\n\nAttached file: `report.pdf` (1.2 MB, application/pdf) at `/h/attachments/1-a/report.pdf`',
  )
  expect(splitAttachments(text)).toEqual({ text: 'Summarise this', files: [file] })
  // A merged steer carries one input's lines in the middle.
  expect(splitAttachments(`${text}\nand also this`).files).toEqual([file])
})

it('accepts one of two concurrent pieces at the same offset and never appends it twice', async () => {
  const ctx = await context()
  const clip = Buffer.concat([Buffer.alloc(256 * 1024, 1), Buffer.alloc(256 * 1024, 2)])
  const piece = (offset: number, end: number, id?: string) =>
    actions.upload(
      {
        name: 'clip.mov',
        size: clip.length,
        offset,
        data: clip.subarray(offset, end).toString('base64'),
        ...(id ? { id } : {}),
      },
      ctx,
    )
  const first = await piece(0, 256 * 1024)
  const results = await Promise.allSettled([
    piece(256 * 1024, clip.length, first.id),
    piece(256 * 1024, clip.length, first.id),
  ])
  expect(results.map((result) => result.status).toSorted()).toEqual(['fulfilled', 'rejected'])
  const folder = join(ctx.host.home, 'attachments', first.id)
  expect(await readdir(folder)).toEqual(['clip.mov'])
  expect(Buffer.compare(await readFile(join(folder, 'clip.mov')), clip)).toBe(0)
})
