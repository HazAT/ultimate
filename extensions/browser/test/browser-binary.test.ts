import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const installed = vi.hoisted(() => new Set<string>())
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    access: async (path: string) => {
      if (!installed.has(path))
        throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })
    },
  }
})
import { browserBinary, playwrightChromiums } from '../server.ts'
import { removeTemps, temp } from '../../../test/helpers.ts'

afterEach(removeTemps)
afterEach(() => vi.unstubAllEnvs())

it('never falls back to the installed Google Chrome when Playwright Chromium is missing', async () => {
  vi.stubEnv('HOME', await temp())
  vi.stubEnv('ULTIMATE_CHROMIUM', undefined)
  installed.add('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
  await expect(browserBinary()).rejects.toThrow('npx playwright install chromium')
})

it('finds Playwright Chromium in the macOS cache, newest build first', async () => {
  const home = await temp()
  const cache = join(home, 'Library/Caches/ms-playwright')
  for (const name of [
    'chromium-998',
    'chromium-1248',
    'chromium-1208',
    'chromium_headless_shell-1248',
  ])
    await mkdir(join(cache, name), { recursive: true })
  const app =
    'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
  const legacy = 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'
  expect(await playwrightChromiums(home, 'darwin', 'arm64')).toEqual([
    join(cache, 'chromium-1248', app),
    join(cache, 'chromium-1248', legacy),
    join(cache, 'chromium-1208', app),
    join(cache, 'chromium-1208', legacy),
    join(cache, 'chromium-998', app),
    join(cache, 'chromium-998', legacy),
  ])
  expect(await playwrightChromiums(home, 'linux', 'x64')).toEqual([])
})

it('finds Playwright Chromium in the Linux cache, newest build first', async () => {
  const home = await temp()
  const cache = join(home, '.cache/ms-playwright')
  for (const name of [
    'chromium-998',
    'chromium-1248',
    'chromium-1208',
    'chromium_headless_shell-1248',
    'firefox-1490',
    'ffmpeg-1011',
    '.links',
  ])
    await mkdir(join(cache, name), { recursive: true })
  expect(await playwrightChromiums(home, 'linux', 'x64')).toEqual([
    join(cache, 'chromium-1248', 'chrome-linux64/chrome'),
    join(cache, 'chromium-1208', 'chrome-linux64/chrome'),
    join(cache, 'chromium-998', 'chrome-linux64/chrome'),
  ])
  expect(await playwrightChromiums(home, 'darwin', 'arm64')).toEqual([])
})
