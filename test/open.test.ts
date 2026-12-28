import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWindowOpener, installedChromeApp, openCommand } from '../bin/open.ts'
import { temp } from './helpers.ts'

const plist = (url: string, id = 'abcdef123456') => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>CrAppModeShortcutID</key>
  <string>${id}</string>
  <key>CrAppModeShortcutURL</key>
  <string>${url}</string>
</dict>
</plist>`

describe('installedChromeApp', () => {
  it('returns the matched .app bundle path for an origin with or without trailing slash', async () => {
    const dir = await temp('chrome-apps-')
    await mkdir(join(dir, 'Other.app/Contents'), { recursive: true })
    await writeFile(join(dir, 'Other.app/Contents/Info.plist'), plist('https://example.com/'))
    await mkdir(join(dir, 'Ultimate.app/Contents'), { recursive: true })
    await writeFile(
      join(dir, 'Ultimate.app/Contents/Info.plist'),
      plist('http://ultimate.localhost:4747/'),
    )
    await mkdir(join(dir, 'UltimateBare.app/Contents'), { recursive: true })
    await writeFile(
      join(dir, 'UltimateBare.app/Contents/Info.plist'),
      plist('http://ultimate.localhost:4748'),
    )

    expect(installedChromeApp('http://ultimate.localhost:4747', dir)).toBe(
      join(dir, 'Ultimate.app'),
    )
    expect(installedChromeApp('http://ultimate.localhost:4748', dir)).toBe(
      join(dir, 'UltimateBare.app'),
    )
    expect(installedChromeApp('http://ultimate.localhost:4749', dir)).toBeUndefined()
  })

  it('returns undefined when the Chrome Apps directory does not exist', () => {
    expect(
      installedChromeApp('http://ultimate.localhost:4747', '/nonexistent/chrome-apps'),
    ).toBeUndefined()
  })
})

describe('openCommand', () => {
  it('opens a matched macOS Chrome App bundle directly without -n', () => {
    const bundle = '/Users/user/Applications/Chrome Apps.localized/Ultimate.app'
    expect(
      openCommand(4747, {
        platform: 'darwin',
        hasChrome: true,
        chromeApp: (app) => (app === 'http://ultimate.localhost:4747' ? bundle : undefined),
      }),
    ).toEqual({ command: 'open', args: [bundle], tab: 'http://127.0.0.1:4747' })
  })

  it('falls back to Chrome --app on macOS when no installed app matches', () => {
    expect(
      openCommand(4747, {
        platform: 'darwin',
        hasChrome: true,
        chromeApp: () => undefined,
      }),
    ).toEqual({
      command: 'open',
      args: ['-na', 'Google Chrome', '--args', '--app=http://ultimate.localhost:4747'],
      tab: 'http://127.0.0.1:4747',
    })
  })

  it('falls back to opening the local tab when Chrome is absent on macOS', () => {
    expect(openCommand(4747, { platform: 'darwin', hasChrome: false })).toEqual({
      command: 'open',
      args: ['http://127.0.0.1:4747'],
      tab: 'http://127.0.0.1:4747',
    })
  })
})

describe('createWindowOpener', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('skips immediately when a client is already connected', () => {
    vi.useFakeTimers()
    const open = vi.fn<() => void>()
    const onSkip = vi.fn<() => void>()
    const opener = createWindowOpener({ graceMs: 2500, hasPages: () => true, open, onSkip })
    opener.schedule()
    expect(onSkip).toHaveBeenCalledTimes(1)
    expect(open).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5000)
    expect(open).not.toHaveBeenCalled()
  })

  it('cancels opening as soon as a client reconnects within the grace window', () => {
    vi.useFakeTimers()
    let pages = 0
    const open = vi.fn<() => void>()
    const onSkip = vi.fn<() => void>()
    const opener = createWindowOpener({
      graceMs: 2500,
      hasPages: () => pages > 0,
      open,
      onSkip,
    })
    opener.schedule()
    vi.advanceTimersByTime(1000)
    expect(open).not.toHaveBeenCalled()
    pages = 1
    opener.pagesChanged(1)
    expect(onSkip).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5000)
    expect(open).not.toHaveBeenCalled()
  })

  it('opens a window once the grace window elapses with no client', () => {
    vi.useFakeTimers()
    const open = vi.fn<() => void>()
    const onSkip = vi.fn<() => void>()
    const opener = createWindowOpener({ graceMs: 2500, hasPages: () => false, open, onSkip })
    opener.schedule()
    vi.advanceTimersByTime(2499)
    expect(open).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(open).toHaveBeenCalledTimes(1)
    expect(onSkip).not.toHaveBeenCalled()
  })

  it('does not open after cancel', () => {
    vi.useFakeTimers()
    const open = vi.fn<() => void>()
    const onSkip = vi.fn<() => void>()
    const opener = createWindowOpener({ graceMs: 2500, hasPages: () => false, open, onSkip })
    opener.schedule()
    opener.cancel()
    vi.advanceTimersByTime(5000)
    expect(open).not.toHaveBeenCalled()
    expect(onSkip).not.toHaveBeenCalled()
  })
})
