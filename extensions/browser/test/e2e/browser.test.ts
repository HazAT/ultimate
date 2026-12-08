import { access, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import type { ToolExecutionApi } from '@earendil-works/pi-durable'
import { createNodePhotonImages } from '@earendil-works/pi-durable/images/node'
import { expect, it, vi } from 'vitest'
import { context } from '../../../../server/harness.ts'
import browserExtension, { browserBinary } from '../../server.ts'
import { groupAlive } from '../../../../lib/process-group.ts'
import { removeTemp, temp, until, createTestExtensionHost } from '../../../../test/helpers.ts'

// A managed Mac's Chrome dropped its CDP pipe seconds after each first page and kept running; every call launched
// another one, each failed context close raised a notice, and the dropped browsers piled up until the host exited.
it('kills a browser that drops its connection and keeps running, without a notice', async () => {
  const directory = await temp('ultimate-browser-dropped-')
  const pidFile = join(directory, 'chrome.pid')
  vi.stubEnv('ULTIMATE_CHROMIUM', resolve('extensions/browser/test/e2e/dropping-chrome.ts'))
  vi.stubEnv('DROPPING_CHROME_PID', pidFile)
  const closers: (() => Promise<void>)[] = []
  const notices: string[] = []
  const host = createTestExtensionHost({
    home: join(directory, 'home'),
    projectRoot: directory,
    resource: <T>(_name: string, create: () => T) => create(),
    onClose: (close: () => Promise<void>) => closers.push(close),
    notice: (message: string) => notices.push(message),
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const screenshot = browserExtension(host).tools!.find((tool) => tool.name === 'screenshot')!
  const api = { output() {} } as unknown as ToolExecutionApi
  let pid: number | undefined
  try {
    const result = await screenshot.execute({ url: 'data:text/html,x' }, api, context)
    expect(result.isError).toBe(true)
    pid = Number(await readFile(pidFile, 'utf8'))
    await until(() => !groupAlive(pid))
    expect(notices).toEqual([])
  } finally {
    if (pid && groupAlive(pid)) process.kill(-pid, 'SIGKILL')
    vi.unstubAllEnvs()
    for (const close of closers) await close()
    await removeTemp(directory)
  }
})

it('times out a hung step, closes its page and keeps later calls working', async () => {
  const directory = await temp('ultimate-browser-timeout-')
  // Under load a cold launch outlasted the call's 1 s timeoutMs and failed it before its first step.
  // A launch slower than timeoutMs keeps that deterministic.
  const slowChrome = join(directory, 'slow-chrome')
  await writeFile(slowChrome, `#!/bin/sh\nsleep 1.5\nexec '${await browserBinary()}' "$@"\n`, {
    mode: 0o755,
  })
  vi.stubEnv('ULTIMATE_CHROMIUM', slowChrome)
  const closers: (() => Promise<void>)[] = []
  const notices: string[] = []
  const host = createTestExtensionHost({
    home: join(directory, 'home'),
    projectRoot: directory,
    resource: <T>(_name: string, create: () => T) => create(),
    onClose: (close: () => Promise<void>) => closers.push(close),
    notice: (message: string) => notices.push(message),
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const browser = browserExtension(host).tools!.find((tool) => tool.name === 'browser')!
  const api = { output() {} } as unknown as ToolExecutionApi
  const url = 'data:text/html,<title>Hang</title>'
  const drive = async (steps: unknown[], timeoutMs?: number) => {
    const started = Date.now()
    const result = await browser.execute({ url, steps, screenshot: false, timeoutMs }, api, context)
    return { result, text: JSON.stringify(result.output), ms: Date.now() - started }
  }
  try {
    for (const hang of ['new Promise(() => {})', 'for (;;) {}']) {
      const hung = await drive([{ eval: '1 + 1' }, { eval: hang }], 1000)
      expect(hung.result.isError).toBe(true)
      expect(hung.text).toContain('Step 1: OK 2')
      expect(hung.text).toContain('Step 2: TimeoutError: timed out after 1s')
      expect(hung.ms).toBeLessThan(15_000)
      const next = await drive([{ eval: 'document.title' }])
      expect(next.result.isError).toBeFalsy()
      expect(next.text).toContain('Step 1: OK \\"Hang\\"')
    }
  } finally {
    vi.unstubAllEnvs()
    for (const close of closers) await close()
    await removeTemp(directory)
  }
})

// A store's quiz ran in a sandboxed iframe: every call reported the `ultimate.driven` write throwing in that frame as a
// page error, also in calls that passed.
it('marks the page as driven without a page error from a sandboxed frame', async () => {
  const directory = await temp('ultimate-browser-sandboxed-')
  const closers: (() => Promise<void>)[] = []
  const page = createServer((_request, response) =>
    response.end(
      '<title>Shop</title><iframe sandbox="allow-scripts" srcdoc="<p>quiz</p>"></iframe>',
    ),
  )
  await new Promise<void>((done) => page.listen(0, '127.0.0.1', done))
  const host = createTestExtensionHost({
    home: join(directory, 'home'),
    projectRoot: directory,
    resource: <T>(_name: string, create: () => T) => create(),
    onClose: (close: () => Promise<void>) => closers.push(close),
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const browser = browserExtension(host).tools!.find((tool) => tool.name === 'browser')!
  const api = { output() {} } as unknown as ToolExecutionApi
  try {
    const { port } = page.address() as { port: number }
    const result = await browser.execute(
      {
        url: `http://127.0.0.1:${port}/`,
        steps: [{ eval: "sessionStorage.getItem('ultimate.driven')" }],
        screenshot: false,
      },
      api,
      context,
    )
    expect(result.isError).toBeFalsy()
    expect(JSON.stringify(result.output)).not.toContain('error')
    expect(JSON.stringify(result.output)).toContain('Step 1: OK \\"1\\"')
  } finally {
    for (const close of closers) await close()
    await new Promise((done) => page.close(done))
    await removeTemp(directory)
  }
})

// Screenshots of sites behind single sign-on hung on the sign-in redirect for 30 s, then 30 s more sending UI state the
// page never had: every such call failed after about 60 s without saying why.
it('fails at once with the reason when a page needs a sign-in, and skips UI state for a page that never loaded', async () => {
  const directory = await temp('ultimate-browser-sign-in-')
  const closers: (() => Promise<void>)[] = []
  const page = createServer((request, response) => {
    const { port } = page.address() as { port: number }
    if (request.url === '/private')
      response.writeHead(302, { location: `http://localhost:${port}/auth/sso` }).end()
    else if (request.url === '/login-here') response.writeHead(302, { location: '/login' }).end()
    else if (request.url === '/hang') return
    else response.end('<p>sign in here</p>')
  })
  await new Promise<void>((done) => page.listen(0, '127.0.0.1', done))
  const host = createTestExtensionHost({
    home: join(directory, 'home'),
    projectRoot: directory,
    resource: <T>(_name: string, create: () => T) => create(),
    onClose: (close: () => Promise<void>) => closers.push(close),
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const screenshot = browserExtension(host).tools!.find((tool) => tool.name === 'screenshot')!
  const api = { output() {} } as unknown as ToolExecutionApi
  const { port } = page.address() as { port: number }
  const shoot = async (path: string, timeoutMs?: number) => {
    const started = Date.now()
    const result = await screenshot.execute(
      { url: `http://127.0.0.1:${port}${path}`, timeoutMs },
      api,
      context,
    )
    return { result, text: JSON.stringify(result.output), ms: Date.now() - started }
  }
  try {
    const redirected = await shoot('/private')
    expect(redirected.result.isError).toBe(true)
    expect(redirected.text).toContain(
      `/private needs a sign-in: it redirected to http://localhost:${port}/auth/sso`,
    )
    expect(redirected.text).toContain(`load http://localhost:${port}/auth/sso directly`)
    expect(redirected.ms).toBeLessThan(10_000)
    const ownLogin = await shoot('/login-here')
    expect(ownLogin.result.isError).toBeFalsy()
    const hung = await shoot('/hang', 1000)
    expect(hung.result.isError).toBe(true)
    expect(hung.text).not.toContain('UI-state writes')
    expect(hung.ms).toBeLessThan(10_000)
  } finally {
    for (const close of closers) await close()
    page.closeAllConnections()
    await new Promise((done) => page.close(done))
    await removeTemp(directory)
  }
})

// Phone checks built a 375 px iframe by hand because browser had no viewport size, and those iframes failed often.
it('drives the page at the given viewport width and height', async () => {
  const directory = await temp('ultimate-browser-viewport-')
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    home: join(directory, 'home'),
    projectRoot: directory,
    resource: <T>(_name: string, create: () => T) => create(),
    onClose: (close: () => Promise<void>) => closers.push(close),
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const browser = browserExtension(host).tools!.find((tool) => tool.name === 'browser')!
  const api = { output() {} } as unknown as ToolExecutionApi
  try {
    const result = await browser.execute(
      {
        url: 'data:text/html,<title>Phone</title>',
        width: 375,
        height: 812,
        steps: [{ eval: '[innerWidth, innerHeight]' }],
        screenshot: false,
      },
      api,
      context,
    )
    expect(result.isError).toBeFalsy()
    expect(JSON.stringify(result.output)).toContain('Step 1: OK [375,812]')
  } finally {
    for (const close of closers) await close()
    await removeTemp(directory)
  }
})

// The call trace keeps the first 300 characters of a failed call: a page's console errors filled them, so the dream's
// tool stats grouped 69 of 88 such failures by a console line, without the step that failed.
it('names the failure before the console errors', async () => {
  const directory = await temp('ultimate-browser-failure-')
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    home: join(directory, 'home'),
    projectRoot: directory,
    resource: <T>(_name: string, create: () => T) => create(),
    onClose: (close: () => Promise<void>) => closers.push(close),
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const browser = browserExtension(host).tools!.find((tool) => tool.name === 'browser')!
  const api = { output() {} } as unknown as ToolExecutionApi
  try {
    const result = await browser.execute(
      {
        url: 'data:text/html,<script>console.error("noise")</script>',
        steps: [{ eval: 'Promise.reject(new Error("boom"))' }],
        screenshot: false,
      },
      api,
      context,
    )
    expect(result.isError).toBe(true)
    const text = (result.output as { text: string }[])[0].text
    expect(text.split('\n')[0]).toContain('boom')
    expect(text).toContain('Console error: noise')
  } finally {
    for (const close of closers) await close()
    await removeTemp(directory)
  }
})

// Playwright's strict-mode error printed each match's whole HTML, class lists included, so agents retried the same
// bare selector instead of a scoped one.
it('names each match of an ambiguous selector by role and name, and suggests scoping it', async () => {
  const directory = await temp('ultimate-browser-strict-')
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    home: join(directory, 'home'),
    projectRoot: directory,
    resource: <T>(_name: string, create: () => T) => create(),
    onClose: (close: () => Promise<void>) => closers.push(close),
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const browser = browserExtension(host).tools!.find((tool) => tool.name === 'browser')!
  const api = { output() {} } as unknown as ToolExecutionApi
  const wide = 'x'.repeat(400)
  try {
    const result = await browser.execute(
      {
        url: `data:text/html,<button class="${wide}">Save</button><button aria-label="Save draft" class="${wide}">Save</button>`,
        steps: [{ click: 'button:has-text("Save")' }],
        screenshot: false,
      },
      api,
      context,
    )
    expect(result.isError).toBe(true)
    const text = (result.output as { text: string }[])[0].text
    expect(text).toContain('matches 2 elements')
    expect(text).toContain('1) button "Save"')
    expect(text).toContain('2) button "Save draft"')
    expect(text).toContain('scope it')
    expect(text).not.toContain(wide)
    // Agents retried the bare selector; each match now carries a selector that picks it.
    const picked = JSON.parse(
      text.split('2) button "Save draft": Save: ')[1].split('\n')[0],
    ) as string
    const clicked = await browser.execute(
      {
        url: `data:text/html,<button onclick="document.title='first'">Save</button><button aria-label="Save draft" onclick="document.title='second'">Save</button>`,
        steps: [{ click: picked }, { eval: 'document.title' }],
        screenshot: false,
      },
      api,
      context,
    )
    expect((clicked.output as { text: string }[])[0].text).toContain('Step 2: OK "second"')
  } finally {
    for (const close of closers) await close()
    await removeTemp(directory)
  }
})

// An eval cut off by a reload failed with Playwright's bare "Execution context was destroyed", and agents retried it.
it('says an eval lost to a reload and points to until', async () => {
  const directory = await temp('ultimate-browser-reload-')
  const closers: (() => Promise<void>)[] = []
  const page = createServer((_request, response) => response.end('<p>page</p>'))
  await new Promise<void>((done) => page.listen(0, '127.0.0.1', done))
  const host = createTestExtensionHost({
    home: join(directory, 'home'),
    projectRoot: directory,
    resource: <T>(_name: string, create: () => T) => create(),
    onClose: (close: () => Promise<void>) => closers.push(close),
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const browser = browserExtension(host).tools!.find((tool) => tool.name === 'browser')!
  const api = { output() {} } as unknown as ToolExecutionApi
  try {
    const { port } = page.address() as { port: number }
    const result = await browser.execute(
      {
        url: `http://127.0.0.1:${port}/`,
        steps: [{ eval: 'new Promise(() => location.reload())' }],
        screenshot: false,
      },
      api,
      context,
    )
    expect(result.isError).toBe(true)
    const text = (result.output as { text: string }[])[0].text
    expect(text).toContain('The page reloaded or navigated while this eval ran')
    expect(text).toContain('until step')
  } finally {
    for (const close of closers) await close()
    await new Promise((done) => page.close(done))
    await removeTemp(directory)
  }
})

it('saves screenshots at the given path, relative to the conversation cwd, creating parents', async () => {
  const directory = await temp('ultimate-browser-path-')
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    images: await createNodePhotonImages(),
    home: join(directory, 'home'),
    projectRoot: join(directory, 'project'),
    resource: <T>(_name: string, create: () => T) => create(),
    onClose: (close: () => Promise<void>) => closers.push(close),
    system: () => ({ process: { url: 'http://127.0.0.1:1/' } }),
  })
  const tools = new Map(browserExtension(host).tools!.map((tool) => [tool.name, tool]))
  const cwd = join(directory, 'worktree')
  const api = (env = true) =>
    ({ env: env ? { cwd } : undefined, output() {} }) as unknown as ToolExecutionApi
  const url = 'data:text/html,<title>Shot</title><p>hello</p>'
  const file = async (name: string, args: Record<string, unknown>, env?: boolean) => {
    const result = await tools.get(name)!.execute({ url, waitMs: 0, ...args }, api(env), context)
    expect(result.isError).toBeFalsy()
    // Codemode reads this structured result; the model reads the PNG line of the output.
    const saved = (result as { structuredOutput?: { file: string } }).structuredOutput!.file
    await access(saved)
    expect(JSON.stringify(result.output)).toContain(`PNG: ${saved}`)
    return saved
  }
  try {
    const tall = await tools.get('screenshot')!.execute(
      {
        url: 'data:text/html,<body style="height:4000px">',
        width: 800,
        fullPage: true,
        waitMs: 0,
      },
      api(),
      context,
    )
    expect(tall.output).toEqual([
      { type: 'text', text: expect.stringMatching(/^Resized from 800x4\d+ to \d+x1600\./) },
      expect.objectContaining({ type: 'image', mimeType: 'image/png' }),
      { type: 'text', text: expect.stringContaining('PNG: ') },
    ])
    expect(await file('screenshot', { path: join(directory, 'a/b/absolute.png') })).toBe(
      join(directory, 'a/b/absolute.png'),
    )
    expect(await file('screenshot', { path: 'shots/new/relative.png' })).toBe(
      join(cwd, 'shots/new/relative.png'),
    )
    expect(await file('browser', { path: 'steps/browser.png', steps: [] })).toBe(
      join(cwd, 'steps/browser.png'),
    )
    expect(await file('screenshot', { path: 'no-env.png' }, false)).toBe(
      join(host.projectRoot, 'no-env.png'),
    )
    expect(await file('screenshot', {})).toMatch(new RegExp(`^${host.home}/screenshots/.+\\.png$`))
    const wrong = await tools
      .get('screenshot')!
      .execute({ path: '/?conversation=1' }, api(), context)
    expect(wrong.isError).toBe(true)
    expect(JSON.stringify(wrong.output)).toContain('must end in .png')
  } finally {
    for (const close of closers) await close()
    await removeTemp(directory)
  }
})
