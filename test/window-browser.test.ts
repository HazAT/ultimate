import { expect, it } from 'vitest'
import { windowCommand } from '../lib/window-browser.ts'
import type { WindowTarget } from '../lib/window-browser.ts'

const appUrl = 'http://ultimate.localhost:4747'
const tabUrl = 'http://127.0.0.1:4747'

const mac = (target: Partial<WindowTarget> = {}) =>
  windowCommand({
    platform: 'darwin',
    appUrl,
    tabUrl,
    appInstalled: () => true,
    executable: () => false,
    webApps: [],
    ...target,
  })

it('opens the window in the default browser, matched without regard to case', () => {
  expect(mac({ defaultBrowser: 'com.brave.browser' })).toEqual({
    command: 'open',
    args: ['-nb', 'com.brave.Browser', '--args', `--app=${appUrl}`],
  })
  expect(mac({ defaultBrowser: 'com.microsoft.edgemac' }).args).toContain('com.microsoft.edgemac')
})

it('opens the installed web app of the origin in the default browser', () => {
  expect(
    mac({
      defaultBrowser: 'com.brave.Browser',
      webApps: [
        { folder: 'Brave Browser Apps.localized', url: 'https://bsky.app/', id: 'bluesky' },
        { folder: 'Brave Browser Apps.localized', url: `${appUrl}/`, id: 'ultimate' },
        { folder: 'Chrome Apps.localized', url: `${appUrl}/`, id: 'chrome-ultimate' },
      ],
    }),
  ).toEqual({
    command: 'open',
    args: ['-nb', 'com.brave.Browser', '--args', '--app-id=ultimate'],
  })
})

it('opens a plain window when the installed web app has no id', () => {
  expect(
    mac({
      defaultBrowser: 'com.brave.Browser',
      webApps: [{ folder: 'Brave Browser Apps.localized', url: `${appUrl}/` }],
    }).args,
  ).toEqual(['-nb', 'com.brave.Browser', '--args', `--app=${appUrl}`])
})

it('falls back to Chrome, then to a tab, when the default browser cannot host the window', () => {
  expect(mac({ defaultBrowser: 'com.apple.Safari' })).toEqual({
    command: 'open',
    args: ['-nb', 'com.google.Chrome', '--args', `--app=${appUrl}`],
  })
  expect(
    mac({
      defaultBrowser: 'com.brave.Browser',
      appInstalled: (app) => app === 'Google Chrome.app',
    }),
  ).toEqual({ command: 'open', args: ['-nb', 'com.google.Chrome', '--args', `--app=${appUrl}`] })
  expect(mac({ appInstalled: () => false })).toEqual({ command: 'open', args: [tabUrl] })
})

it('opens the window in a browser the system has on another platform', () => {
  const linux = (executable: (name: string) => boolean) =>
    windowCommand({
      platform: 'linux',
      appUrl,
      tabUrl,
      appInstalled: () => false,
      executable,
      webApps: [],
    })
  expect(linux((name) => name === 'omarchy-launch-webapp')).toEqual({
    command: 'omarchy-launch-webapp',
    args: [appUrl],
  })
  expect(linux((name) => name === 'brave-browser')).toEqual({
    command: 'brave-browser',
    args: [`--app=${appUrl}`],
  })
  expect(linux(() => false)).toEqual({ command: 'xdg-open', args: [tabUrl] })
})
