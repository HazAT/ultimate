import type { ToolExecutionApi } from '@earendil-works/pi-durable'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { context } from '../../../server/harness.ts'
import * as processGroup from '../../../lib/process-group.ts'
import browserExtension from '../server.ts'

const closed = 'Target page, context or browser has been closed'

/** A browser whose `evaluate` runs `step`; `kill` makes it stop responding, `closePage` closes only the page. */
function mockBrowser(options: { newContext?: () => Promise<never>; step?: () => unknown } = {}) {
  const state = { connected: true, pageClosed: false }
  const evaluate = vi.fn<() => Promise<unknown>>(async () => options.step?.())
  const close = vi.fn<() => Promise<void>>(async () => {})
  const page = {
    on() {},
    setDefaultTimeout() {},
    setDefaultNavigationTimeout() {},
    addInitScript: async () => {},
    goto: async () => null,
    evaluate,
    title: async () => 'Mock',
    url: () => 'data:text/html,ok',
    isClosed: () => state.pageClosed,
  } as unknown as Page
  const browser = {
    once() {},
    newBrowserCDPSession: async () => ({
      send: async () => ({ processInfo: [{ type: 'browser', id: 4242 }] }),
      detach: async () => {},
    }),
    newContext:
      options.newContext ??
      (async () =>
        ({
          newPage: async () => page,
          close: async () => {},
          browser: () => browser,
        }) as unknown as BrowserContext),
    contexts: () => [],
    close,
    isConnected: () => state.connected,
  } as unknown as Browser
  return {
    browser,
    evaluate,
    close,
    kill: () => (state.connected = false),
    closePage: () => (state.pageClosed = true),
  }
}

function browserTool() {
  const host = {
    home: '/tmp/ultimate-browser-closed-test',
    projectRoot: '/tmp/ultimate-browser-closed-test',
    resource: <T>(_name: string, create: () => T) => create(),
    onClose() {},
    notice() {},
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
    implement() {},
  } as unknown as ExtensionHost
  return browserExtension(host).tools!.find((t) => t.name === 'browser')!
}

const api = { output() {} } as unknown as ToolExecutionApi
const call = (steps: unknown[]) => ({ url: 'data:text/html,ok', steps, screenshot: false })
const text = (result: unknown) =>
  (result as { output: { text?: string }[] }).output.flatMap((part) => part.text ?? []).join('\n')

beforeEach(() => {
  vi.stubEnv('ULTIMATE_CHROMIUM', process.execPath)
  vi.spyOn(processGroup, 'identify').mockReturnValue('boot-id:1')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('relaunches a browser that stopped responding before any step and runs the call once more', async () => {
  const dead = mockBrowser({
    newContext: async () => {
      dead.kill()
      throw new Error(`browser.newContext: ${closed}`)
    },
  })
  const fresh = mockBrowser()
  const launch = vi
    .spyOn(chromium, 'launch')
    .mockResolvedValueOnce(dead.browser)
    .mockResolvedValueOnce(fresh.browser)
  const result = await browserTool().execute(call([{ eval: '1' }]), api, context)
  expect(result.isError).toBeFalsy()
  expect(text(result)).toMatch(
    /^The browser stopped responding before any step ran; it was relaunched and the call ran once more\.\n/,
  )
  expect(launch).toHaveBeenCalledTimes(2)
  expect(dead.close).toHaveBeenCalled()
})

it('does not rerun steps when the browser dies during one, and says the browser closed', async () => {
  const mock = mockBrowser({
    step: () => {
      mock.kill()
      throw new Error(`page.evaluate: ${closed}`)
    },
  })
  const launch = vi.spyOn(chromium, 'launch').mockResolvedValue(mock.browser)
  const result = await browserTool().execute(call([{ eval: '1' }]), api, context)
  expect(result.isError).toBe(true)
  expect(text(result)).toMatch(/^The browser \(.*\) closed during the call: it crashed or exited/)
  expect(launch).toHaveBeenCalledTimes(1)
  expect(mock.evaluate).toHaveBeenCalledTimes(1)
})

it('names a page that closed itself while its browser still responds', async () => {
  const mock = mockBrowser({
    step: () => {
      mock.closePage()
      throw new Error(`page.evaluate: ${closed}`)
    },
  })
  vi.spyOn(chromium, 'launch').mockResolvedValue(mock.browser)
  const result = await browserTool().execute(call([{ eval: 'window.close()' }]), api, context)
  expect(text(result)).toMatch(
    /^The page closed itself \(its own code, such as window\.close\(\)\)\. Running the call again is likely to close it again\.\n/,
  )
  expect(mock.close).not.toHaveBeenCalled()
})

it('reports an aborted call as an abort', async () => {
  const controller = new AbortController()
  const mock = mockBrowser({
    step: () => {
      controller.abort()
      throw new Error(`page.evaluate: ${closed}`)
    },
  })
  vi.spyOn(chromium, 'launch').mockResolvedValue(mock.browser)
  const result = await browserTool().execute(call([{ eval: '1' }]), api, {
    ...context,
    abortSignal: controller.signal,
  })
  expect(text(result)).toMatch(/^Aborted: the call was stopped before it finished\.\n/)
})
