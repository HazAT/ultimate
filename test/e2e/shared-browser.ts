import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { inject } from 'vitest'
import type { TestProject } from 'vitest/node'
import { browserBinary } from '../../extensions/browser/server.ts'

declare module 'vitest' {
  interface ProvidedContext {
    /** Playwright endpoints of the run's shared Chromium, and of one that keeps pages in the back/forward cache. */
    sharedBrowsers?: { plain: string; backForwardCache: string }
  }
}

const usesBrowser = /\bsharedBrowser\(/

/**
 * Start Chromium once per run. Each browser test launched and closed its own, and under load Chromium took 10-30 s to
 * exit, past the 10 s hook timeout of the test closing it; a test's connection and contexts close in milliseconds.
 */
export default async function launchOnce(project: TestProject) {
  if (!project.vitest.config.watch) {
    const sources = await Promise.all(
      project.vitest.state.getPaths().map((file) => readFile(file, 'utf8')),
    )
    if (!sources.some((source) => usesBrowser.test(source))) return undefined
  }
  const options = {
    executablePath: await browserBinary(),
    headless: true,
    env: { ...process.env, TMPDIR: undefined },
  }
  const [plain, backForwardCache] = await Promise.all([
    chromium.launchServer(options),
    chromium.launchServer({ ...options, ignoreDefaultArgs: ['--disable-back-forward-cache'] }),
  ])
  project.provide('sharedBrowsers', {
    plain: plain.wsEndpoint(),
    backForwardCache: backForwardCache.wsEndpoint(),
  })
  return () => Promise.all([plain.close(), backForwardCache.close()]).then(() => undefined)
}

/**
 * A connection to the run's shared Chromium; each `newPage()` gets its own context. Closing it closes its contexts,
 * not Chromium. `backForwardCache` connects to the one that keeps left pages in the back/forward cache.
 */
export async function sharedBrowser(options: { backForwardCache?: boolean } = {}) {
  const browsers = inject('sharedBrowsers')
  if (!browsers)
    throw new Error(
      'No shared Chromium: run the file with the e2e config (pnpm test:e2e), whose global setup starts it',
    )
  return chromium.connect(options.backForwardCache ? browsers.backForwardCache : browsers.plain)
}
