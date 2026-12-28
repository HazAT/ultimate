import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { deadline } from '../lib/timers.shared.ts'
import type { Cancel } from '../lib/timers.shared.ts'

export const OPEN_GRACE_MS = 2500

const plistValue = (text: string, key: string) =>
  text.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1]

export function installedChromeApp(
  app: string,
  appsDir = join(homedir(), 'Applications/Chrome Apps.localized'),
) {
  let entries: string[]
  try {
    entries = readdirSync(appsDir)
  } catch {
    return undefined
  }
  for (const bundle of entries) {
    if (!bundle.endsWith('.app')) continue
    let plist: string
    try {
      plist = readFileSync(join(appsDir, bundle, 'Contents/Info.plist'), 'utf8')
    } catch {
      continue
    }
    const url = plistValue(plist, 'CrAppModeShortcutURL')
    if (url === app || url?.startsWith(`${app}/`)) return join(appsDir, bundle)
  }
  return undefined
}

const onPath = (name: string, pathEnv = process.env.PATH) =>
  pathEnv?.split(':').some((dir) => existsSync(join(dir, name))) ?? false

export function openCommand(
  port: number,
  {
    platform = process.platform,
    hasChrome = existsSync('/Applications/Google Chrome.app'),
    chromeApp = (app: string) => installedChromeApp(app),
    available = (name: string) => onPath(name),
  }: {
    platform?: NodeJS.Platform
    hasChrome?: boolean
    chromeApp?: (app: string) => string | undefined
    available?: (name: string) => boolean
  } = {},
) {
  const app = `http://ultimate.localhost:${port}`
  const tab = `http://127.0.0.1:${port}`
  let command = platform === 'darwin' ? 'open' : 'xdg-open'
  let args = [tab]
  if (platform === 'darwin') {
    const bundle = hasChrome ? chromeApp(app) : undefined
    if (bundle) args = [bundle]
    else if (hasChrome) args = ['-na', 'Google Chrome', '--args', `--app=${app}`]
  } else if (available('omarchy-launch-webapp')) {
    command = 'omarchy-launch-webapp'
    args = [app]
  } else {
    const browser = [
      'google-chrome-stable',
      'google-chrome',
      'chromium',
      'chromium-browser',
      'brave',
      'brave-browser',
      'microsoft-edge',
      'vivaldi',
    ].find(available)
    if (browser) {
      command = browser
      args = [`--app=${app}`]
    }
  }
  return { command, args, tab }
}

export function openWindow(port: number) {
  const { command, args, tab } = openCommand(port)
  const opener = spawn(command, args, { detached: true, stdio: 'ignore' })
  opener.on('error', (error) => console.error(`Cannot open ${tab}: ${error.message}`))
  opener.unref()
}

export function createWindowOpener({
  graceMs = OPEN_GRACE_MS,
  hasPages,
  open,
  onSkip,
}: {
  graceMs?: number
  hasPages: () => boolean
  open: () => void
  onSkip: () => void
}) {
  let cancelTimer: Cancel | undefined
  let settled = false
  const skip = () => {
    if (settled) return
    settled = true
    cancelTimer?.()
    cancelTimer = undefined
    onSkip()
  }
  return {
    schedule() {
      if (settled) return
      if (hasPages()) {
        skip()
        return
      }
      cancelTimer = deadline(graceMs, () => {
        cancelTimer = undefined
        if (settled) return
        if (hasPages()) {
          skip()
          return
        }
        settled = true
        open()
      })
    },
    pagesChanged(count: number) {
      if (count > 0 && cancelTimer) skip()
    },
    cancel() {
      settled = true
      cancelTimer?.()
      cancelTimer = undefined
    },
  }
}
