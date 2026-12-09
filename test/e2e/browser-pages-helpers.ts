import type { Browser, BrowserContextOptions, BrowserType } from 'playwright-core'
import { afterAll, beforeAll, onTestFinished } from 'vitest'
import { browserBinary } from '../../extensions/browser/server.ts'

export function browserPages(browserType: BrowserType) {
  let browser: Browser
  beforeAll(async () => {
    browser = await browserType.launch({
      executablePath: await browserBinary(),
      headless: true,
      env: { ...process.env, TMPDIR: undefined },
    })
  })
  afterAll(async () => browser?.close())
  return async (options?: BrowserContextOptions) => {
    const context = await browser.newContext(options)
    onTestFinished(() => context.close())
    return context.newPage()
  }
}
