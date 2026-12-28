export type WindowCommand = { command: string; args: string[] }

export type WindowShortcut = { folder: string; url?: string; id?: string }

export type WindowTarget = {
  platform: string
  appUrl: string
  tabUrl: string
  defaultBrowser?: string
  appInstalled: (app: string) => boolean
  executable: (name: string) => boolean
  webApps: WindowShortcut[]
}

type WindowBrowser = { bundleId: string; app: string; webApps: string }

const chrome = 'com.google.Chrome'

const browsers: WindowBrowser[] = [
  {
    bundleId: 'com.brave.Browser',
    app: 'Brave Browser.app',
    webApps: 'Brave Browser Apps.localized',
  },
  { bundleId: chrome, app: 'Google Chrome.app', webApps: 'Chrome Apps.localized' },
  {
    bundleId: 'com.microsoft.edgemac',
    app: 'Microsoft Edge.app',
    webApps: 'Microsoft Edge Apps.localized',
  },
  { bundleId: 'com.vivaldi.Vivaldi', app: 'Vivaldi.app', webApps: 'Vivaldi Apps.localized' },
  { bundleId: 'org.chromium.Chromium', app: 'Chromium.app', webApps: 'Chromium Apps.localized' },
]

const linuxBrowsers = [
  'google-chrome-stable',
  'google-chrome',
  'chromium',
  'chromium-browser',
  'brave',
  'brave-browser',
  'microsoft-edge',
  'vivaldi',
]

export function windowCommand(target: WindowTarget): WindowCommand {
  if (target.platform !== 'darwin') {
    if (target.executable('omarchy-launch-webapp'))
      return { command: 'omarchy-launch-webapp', args: [target.appUrl] }
    const browser = linuxBrowsers.find((name) => target.executable(name))
    return browser
      ? { command: browser, args: [`--app=${target.appUrl}`] }
      : { command: 'xdg-open', args: [target.tabUrl] }
  }
  const preferred = browsers.find(
    (candidate) => candidate.bundleId.toLowerCase() === target.defaultBrowser?.toLowerCase(),
  )
  const browser =
    preferred && target.appInstalled(preferred.app)
      ? preferred
      : browsers.find(
          (candidate) => candidate.bundleId === chrome && target.appInstalled(candidate.app),
        )
  if (!browser) return { command: 'open', args: [target.tabUrl] }
  const installed = target.webApps.find(
    (app) => app.folder === browser.webApps && app.url?.startsWith(`${target.appUrl}/`),
  )
  const window = installed?.id ? `--app-id=${installed.id}` : `--app=${target.appUrl}`
  return { command: 'open', args: ['-nb', browser.bundleId, '--args', window] }
}
