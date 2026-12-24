import { createServer } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import deepseekWeb from '../server.ts'
import { deepseekRequest } from '../client.ts'
import { truncateToolOutput } from '../output.ts'
import { writeSecret } from '../../secrets/store.ts'
import { removeTemp, temp, createTestExtensionHost } from '../../../test/helpers.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0)) await close()
})

type Provider = { configured?: boolean; oauth?: boolean; getAuth?: () => Promise<unknown> }

async function fixture(options: { secrets?: boolean; provider?: Provider } = {}) {
  const root = await temp()
  cleanup.push(() => removeTemp(root))
  const notice = vi.fn<(message: string) => void>()
  const provider = options.provider ?? { configured: false, oauth: false }
  const modelRuntime = {
    getProviderAuthStatus: () => ({ configured: provider.configured ?? false }),
    isUsingOAuth: () => provider.oauth ?? false,
    getProvider: () => ({ baseUrl: 'https://api.deepseek.com' }),
    getAllModels: () => [],
    getAuth: provider.getAuth ?? (async () => undefined),
  }
  const host = createTestExtensionHost({
    userHome: root,
    notice,
    resource: <T>(_key: string, create: () => T) => create(),
    extensions: () =>
      options.secrets === false ? [] : [{ name: 'secrets', enabled: true, server: {} }],
    modelRuntime: modelRuntime,
  })
  const tools = deepseekWeb(host).tools!
  const details = vi.fn<(value: unknown, context: unknown) => Promise<void>>(async () => {})
  const api = { details, agent: async () => ({ model: { modelId: 'test-model' } }) }
  const run = async (name: string, args: unknown, signal?: AbortSignal) => {
    const tool = tools.find((candidate) => candidate.name === name)!
    const prepared = tool.prepareArguments ? tool.prepareArguments(args) : args
    return tool.execute(prepared as never, api as never, { abortSignal: signal } as never)
  }
  return { root, run, details, notice }
}

async function fake(
  handler: (
    body: Record<string, unknown>,
    path: string,
    key: string | undefined,
  ) => { status?: number; data?: unknown; raw?: string; hang?: boolean },
) {
  const errors: unknown[] = []
  const server = createServer((request, response) => {
    void (async () => {
      let text = ''
      for await (const chunk of request) text += chunk
      if (!text) {
        response.writeHead(400).end()
        return
      }
      const result = handler(
        JSON.parse(text),
        request.url!,
        request.headers.authorization?.replace(/^Bearer /, ''),
      )
      if (result.hang) return
      response.writeHead(result.status ?? 200, { 'content-type': 'application/json' })
      response.end(result.raw ?? JSON.stringify(result.data))
    })().catch((error) => {
      if (!request.complete && request.destroyed) return
      errors.push(error)
      response.destroy()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No port')
  vi.stubEnv('ULTIMATE_DEEPSEEK_TEST_URL', `http://127.0.0.1:${address.port}`)
  cleanup.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    expect(errors).toEqual([])
  })
}

const result = {
  rerank_score: 2.4,
  title: 'Example',
  url: 'https://example.com/',
  snippet: 'short snippet',
  summary: 'long model summary',
  content: 'full page content',
  site_name: 'Example',
  site_icon: null,
  date: '2026-06-01T00:00:00+00:00',
  authority: 3,
}

it('sends search and fetch bodies, the stored key as bearer, and formats output and details', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', '')
  const f = await fixture()
  await writeSecret(f.root, 'DEEPSEEK_API_KEY', 'stored-sentinel')
  vi.stubEnv('DEEPSEEK_API_KEY', 'environment')
  const requests: unknown[] = []
  await fake((body, path, key) => {
    requests.push({ body, path, key })
    return {
      data:
        path === '/v1/tools/search'
          ? { results: [result] }
          : { title: 'Example', content: '# Hello' },
    }
  })
  const search = await f.run('web_search', { query: 'question', count: 3, needContent: true })
  expect(requests[0]).toEqual({
    path: '/v1/tools/search',
    key: 'stored-sentinel',
    body: { query: 'question', count: 3, need_content: true },
  })
  expect(JSON.stringify(search)).toContain('Published: 2026-06-01T00:00:00+00:00')
  expect(JSON.stringify(search)).toContain('long model summary')
  expect(JSON.stringify(search)).toContain('full page content')
  expect(f.details.mock.calls[0][0]).toEqual({
    status: 'success',
    query: 'question',
    total: 1,
    results: [
      {
        url: 'https://example.com/',
        title: 'Example',
        date: '2026-06-01T00:00:00+00:00',
        excerpt: 'short snippet',
      },
    ],
  })
  const fetch = await f.run('web_fetch', { url: ['https://example.com'] })
  expect(requests[1]).toEqual({
    path: '/v1/tools/fetch',
    key: 'stored-sentinel',
    body: { url: 'https://example.com/' },
  })
  expect(JSON.stringify(fetch)).toContain('# Hello')
  expect(f.details.mock.calls[1][0]).toMatchObject({
    status: 'success',
    pages: [{ url: 'https://example.com/', title: 'Example', content: '# Hello' }],
    errors: [],
  })
  expect(JSON.stringify([search, fetch, f.details.mock.calls])).not.toContain('stored-sentinel')
})

it('defaults the search body and prefers the environment key over the provider login', async () => {
  const f = await fixture({
    provider: {
      configured: true,
      getAuth: async () => ({ auth: { apiKey: 'provider-key' } }),
    },
  })
  vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
  const bodies: unknown[] = []
  await fake((body) => {
    bodies.push(body)
    return { data: { results: [] } }
  })
  const output = await f.run('web_search', { query: 'question' })
  expect(bodies[0]).toEqual({ query: 'question', count: 10, need_content: false })
  expect(JSON.stringify(output)).toContain('Found 0 results')
})

it('uses the DeepSeek provider login when no secret or env key is set, even with secrets off', async () => {
  const f = await fixture({
    secrets: false,
    provider: {
      configured: true,
      getAuth: async () => ({ auth: { apiKey: 'provider-key' } }),
    },
  })
  vi.stubEnv('DEEPSEEK_API_KEY', '')
  const keys: (string | undefined)[] = []
  await fake((_body, _path, key) => {
    keys.push(key)
    return { data: { results: [] } }
  })
  await f.run('web_search', { query: 'question' })
  expect(keys).toEqual(['provider-key'])
  expect(f.notice).not.toHaveBeenCalled()
})

it('reports missing credentials with one notice, even with environment credentials', async () => {
  vi.stubEnv('DEEPSEEK_API_KEY', '')
  const f = await fixture()
  for (let i = 0; i < 2; i++) {
    const output = JSON.stringify(await f.run('web_search', { query: 'test' }))
    expect(output).toContain('Missing DeepSeek credentials')
    expect(output).toContain('⌘K → Secrets')
  }
  expect(f.notice).toHaveBeenCalledTimes(1)
  const disabled = await fixture({ secrets: false })
  expect(JSON.stringify(await disabled.run('web_search', { query: 'test' }))).toContain(
    'DEEPSEEK_API_KEY',
  )
})

it.each([401, 403, 402, 408, 429, 500])(
  'maps HTTP %i errors with bounded redacted diagnostics',
  async (status) => {
    const f = await fixture()
    vi.stubEnv('DEEPSEEK_API_KEY', 'secret-sentinel')
    await fake(() => ({
      status,
      data: { error: { message: 'secret-sentinel ' + 'x'.repeat(1000) } },
    }))
    const output = await f.run('web_search', { query: 'test' })
    expect(output).toHaveProperty('isError', true)
    const text = JSON.stringify(output)
    expect(text).not.toContain('secret-sentinel')
    expect(text.length).toBeLessThan(800)
    const expected =
      status === 401 || status === 403
        ? 'DEEPSEEK_API_KEY was rejected'
        : status === 402
          ? 'insufficient balance'
          : status === 408
            ? 'timed out'
            : status === 429
              ? 'rate limit'
              : '[redacted]'
    expect(text).toContain(expected)
    expect(f.details.mock.calls[0][0]).toHaveProperty('httpStatus', status)
  },
)

it('redacts the key from successful payloads and never forwards a non-JSON error body', async () => {
  const f = await fixture()
  vi.stubEnv('DEEPSEEK_API_KEY', 'non-json-key')
  await fake(() => ({ status: 502, raw: 'non-json-key raw confidential diagnostic' }))
  const failed = await f.run('web_search', { query: 'test' })
  expect(JSON.stringify(failed)).toContain('HTTP 502')
  expect(JSON.stringify([failed, f.details.mock.calls])).not.toMatch(/non-json-key|confidential/)
  await fake(() => ({
    data: {
      results: [{ ...result, summary: 'echo non-json-key', snippet: 'echo non-json-key' }],
    },
  }))
  const ok = await f.run('web_search', { query: 'test' })
  expect(JSON.stringify(ok)).toContain('[redacted]')
  expect(JSON.stringify([ok, f.details.mock.calls])).not.toContain('non-json-key')
})

it('repairs JSON-string URL arrays without mutating arguments and validates every URL', async () => {
  const f = await fixture()
  vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
  const requests: unknown[] = []
  await fake((body) => {
    requests.push(body)
    return { data: { title: 'Example', content: 'content' } }
  })
  const input = { url: '["https://example.com","https://other.example"]' }
  expect(await f.run('web_fetch', input)).toHaveProperty('isError', false)
  expect(input.url).toBe('["https://example.com","https://other.example"]')
  expect(requests).toEqual([{ url: 'https://example.com/' }, { url: 'https://other.example/' }])
  for (const url of [
    '[invalid',
    [],
    Array(21).fill('https://example.com'),
    'file:///tmp/test',
    'https://user:pass@example.com',
    'invalid',
  ])
    expect(await f.run('web_fetch', { url })).toHaveProperty('isError', true)
  expect(await f.run('web_fetch', { url: [] })).toBeTruthy()
})

it('reports partial and total fetch failures, formats the errors and caps page content', async () => {
  const f = await fixture()
  vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
  await fake((body) => {
    if (String(body.url).includes('bad.example'))
      return { status: 404, data: { error: { message: 'not found' } } }
    return { data: { title: 'Example', content: 'x'.repeat(60_000) } }
  })
  const partial = await f.run('web_fetch', {
    url: ['https://example.com', 'https://bad.example/nope'],
  })
  expect(partial).toHaveProperty('isError', false)
  const text = JSON.stringify(partial)
  expect(text).toContain('bad.example/nope')
  expect(text).toContain('HTTP 404')
  const partialDetails = f.details.mock.calls.at(-1)?.[0] as {
    status: string
    pages: { content: string; contentTruncated: boolean }[]
    errors: unknown[]
  }
  expect(partialDetails.status).toBe('partial')
  expect(partialDetails.pages[0].content.length).toBe(20_000)
  expect(partialDetails.pages[0].contentTruncated).toBe(true)
  expect(partialDetails.errors).toHaveLength(1)
  const total = await f.run('web_fetch', { url: 'https://bad.example/nope' })
  expect(total).toHaveProperty('isError', true)
})

it('caps search output and details, and truncates long output', async () => {
  const f = await fixture()
  vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
  await fake(() => ({
    data: { results: [{ ...result, summary: 'ü'.repeat(50_000), snippet: 'ü'.repeat(50_000) }] },
  }))
  const output = await f.run('web_search', { query: 'question' })
  expect(Buffer.byteLength(JSON.stringify(output))).toBeLessThan(52 * 1024)
  expect(JSON.stringify(output)).toContain('Output truncated')
  const details = f.details.mock.calls[0][0] as { results: { excerpt: string }[] }
  expect(details.results[0].excerpt.length).toBe(2000)
  for (const input of ['ü'.repeat(100000), 'line\n'.repeat(3000)]) {
    const text = truncateToolOutput(input)
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(50 * 1024)
    expect(text.split('\n').length).toBeLessThanOrEqual(2000)
  }
})

it('maps invalid JSON, empty and malformed responses', async () => {
  const f = await fixture()
  vi.stubEnv('DEEPSEEK_API_KEY', 'env-key')
  let raw: string | undefined
  let data: unknown
  await fake(() => ({ data, raw }))
  raw = 'not json'
  expect(await f.run('web_search', { query: 'test' })).toHaveProperty('isError', true)
  raw = undefined
  for (const value of [{}, null, { results: [{ url: 1 }] }]) {
    data = value
    expect(await f.run('web_search', { query: 'test' })).toHaveProperty('isError', true)
  }
  data = { title: 'Example' }
  expect(await f.run('web_fetch', { url: 'https://example.com' })).toHaveProperty('isError', true)
})

it('maps abort, timeout and network failure without leaking diagnostic errors', async () => {
  await fake(() => ({ hang: true }))
  const controller = new AbortController()
  const request = deepseekRequest('/v1/tools/search', {}, controller.signal, 'key')
  controller.abort()
  await expect(request).rejects.toThrow('cancelled')
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(
    AbortSignal.abort(new DOMException('Timeout', 'TimeoutError')),
  )
  await expect(deepseekRequest('/v1/tools/search', {}, undefined, 'key')).rejects.toThrow(
    'timed out after 120 seconds',
  )
  vi.restoreAllMocks()
  vi.stubEnv('ULTIMATE_DEEPSEEK_TEST_URL', 'http://127.0.0.1:1')
  await expect(deepseekRequest('/v1/tools/search', {}, undefined, 'key')).rejects.toThrow(
    'Could not reach the DeepSeek API',
  )
})
