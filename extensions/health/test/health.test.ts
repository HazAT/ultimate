import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { readFile, writeFile } from 'node:fs/promises'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { afterEach, expect, it } from 'vitest'
import healthExtension, { announce, responseEntry } from '../server.ts'
import { HealthApi } from '../api.ts'
import { actions as models } from '../../models/server.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { failureKind, healthPath, merge, readHealth, record, sanitize, state } from '../store.ts'
import { prepareHarness } from '../../../server/harness.ts'
import { LoginChanged } from '../../models/api.ts'
import { Changed as HealthChanged } from '../refs.ts'
import {
  apis,
  eventHost,
  removeTemps,
  temp,
  until,
  createTestExtensionHost,
} from '../../../test/helpers.ts'

afterEach(removeTemps)

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NOW = 1_000 * HOUR

const message = (stopReason: AssistantMessage['stopReason'], errorMessage?: string) =>
  ({ provider: 'anthropic', stopReason, errorMessage }) as AssistantMessage

it('computes a provider state from its latest success, auth failure and transient streak', () => {
  expect(state({})).toBe('unknown')
  expect(state({ lastOk: 5 })).toBe('ok')
  expect(state({ lastOk: 5, lastFail: 6 })).toBe('ok')
  expect(state({ lastOk: 5, lastFail: 6, lastAuth: 6 })).toBe('failing')
  expect(state({ lastFail: 6, lastAuth: 6 })).toBe('failing')
  expect(state({ lastOk: 7, lastFail: 6, lastAuth: 6 })).toBe('ok')
  expect(state({ lastOk: 5, lastFail: 8, transient: [6, 7, 8] })).toBe('failing')
  expect(state({ lastOk: 6, lastFail: 8, transient: [6, 7, 8] })).toBe('ok')
})

it('classifies failures as auth, capacity or transient', () => {
  expect(failureKind('400 {"error":"invalid_grant"}')).toBe('auth')
  expect(failureKind('Request failed with status 403')).toBe('auth')
  expect(failureKind('529 overloaded_error: Overloaded')).toBe('capacity')
  expect(failureKind('429 rate_limit_error')).toBe('capacity')
  expect(failureKind('fetch failed: ETIMEDOUT')).toBe('transient')
  expect(failureKind('request failed')).toBe('transient')
})

it('keeps where to renew an expired credential, and only its origin', async () => {
  // Five runs failed on an expired gateway credential; the setup popover said only "Log in again".
  const home = await temp()
  const expired =
    '401 {"error":{"type":"authentication_error","message":"Credential has expired. Generate a new one at https://gateway.example.com/keys?user=sk-live-123abc.","code":"token_expired"}}'
  expect(failureKind(expired)).toBe('auth')
  await record(home, 'p', { lastOk: NOW })
  await record(home, 'p', { lastFail: NOW + 1, error: expired })
  expect(await readHealth(home, NOW + 1)).toEqual([
    {
      provider: 'p',
      state: 'failing',
      cause: 'auth',
      lastOk: NOW,
      lastFail: NOW + 1,
      error: '401 authentication_error expired token_expired',
      renew: 'https://gateway.example.com',
    },
  ])
  expect(await readFile(healthPath(home), 'utf8')).not.toContain('sk-live')
  await record(home, 'p', { lastFail: NOW + 2, error: '401 invalid_grant' })
  expect((await readHealth(home, NOW + 2))[0].renew).toBeUndefined()
})

it('stores no renewal link when the url in an expired-credential error carries a key', async () => {
  const home = await temp()
  for (const url of [
    "https://sample-key'part@gateway.example/renew",
    'https://sample-key\\part@gateway.example/renew',
    'https://sample.key"part@gateway.example/renew',
    'https://sample.key]/renew',
    'https://sample.key:notaport/renew',
    'https://sample.key:password\tpart@gateway.example/renew',
    'https://gateway.example;token=sample-key/renew',
    'https://sample.key::/renew',
    'https://sample.key\t:pass word@gateway.example/renew',
    "https://sample.key'part/renew",
    'https://sample.key","part@gateway.example/renew',
    'https://sample.key\t:bad-port/renew',
    "https://sample.key';token=part/renew",
    "https:///sample.key',part@gateway.example/renew",
    '"https://sample.key\\"part/renew"',
    `"https://sample.key',part/renew"`,
    'https://sample.key::.',
  ]) {
    await record(home, 'p', { lastFail: NOW, error: `401 token_expired: renew at ${url}` })
    expect((await readHealth(home, NOW))[0].renew).toBeUndefined()
    expect(await readFile(healthPath(home), 'utf8')).not.toContain('sample')
  }
  await record(home, 'p', {
    lastFail: NOW + 1,
    error: '401 token_expired: renew at https://[2001:db8::1]:8443/renew.',
  })
  expect((await readHealth(home, NOW + 1))[0].renew).toBe('https://[2001:db8::1]:8443')
  await record(home, 'p', {
    lastFail: NOW + 2,
    error: '401 token_expired: renew at <https://gateway.example>',
  })
  expect((await readHealth(home, NOW + 2))[0].renew).toBe('https://gateway.example')
  for (const renew of [
    'https://sample-key',
    'https://sample.key"part@gateway.example',
    `"https://sample.key',part/renew"`,
  ]) {
    await writeFile(
      healthPath(home),
      JSON.stringify({ providers: { p: { lastFail: NOW, renew } } }),
    )
    expect((await readHealth(home, NOW))[0].renew).toBeUndefined()
  }
})

it('reports a 402 streak as a billing failure, not a broken login', async () => {
  // OpenRouter's in_flight_budget_exhausted came back as 402 and the setup popover said "Log in again".
  const home = await temp()
  expect(failureKind('402 Payment Required')).toBe('billing')
  await record(home, 'p', { lastOk: NOW })
  for (let i = 1; i <= 3; i++) await record(home, 'p', { lastFail: NOW + i, error: '402' })
  expect(await readHealth(home, NOW + 4)).toMatchObject([
    { provider: 'p', state: 'failing', cause: 'billing', error: '402' },
  ])
})

it('keeps a 402 billing outage as billing when followed by a 429 or transient error', async () => {
  const dir = await temp()
  await record(dir, 'p', { lastOk: NOW })
  for (let i = 1; i <= 3; i++) await record(dir, 'p', { lastFail: NOW + i, error: '402' })
  await record(dir, 'p', { lastFail: NOW + 4, error: '429 rate_limit_error' })
  expect(await readHealth(dir, NOW + 5)).toMatchObject([
    { provider: 'p', state: 'failing', cause: 'billing' },
  ])

  await record(dir, 'p', { lastFail: NOW + 6, error: 'ETIMEDOUT' })
  expect(await readHealth(dir, NOW + 7)).toMatchObject([
    { provider: 'p', state: 'failing', cause: 'billing' },
  ])

  await record(dir, 'p', { lastOk: NOW + 8 })
  await record(dir, 'p', { lastFail: NOW + 9, error: 'ETIMEDOUT' })
  await record(dir, 'p', { lastFail: NOW + 10, error: 'ETIMEDOUT' })
  await record(dir, 'p', { lastFail: NOW + 11, error: '402' })
  expect(await readHealth(dir, NOW + 12)).toMatchObject([{ provider: 'p', state: 'ok' }])
})

it('never counts a refused request toward a failing streak', async () => {
  // A model router advertised `medium` thinking; the backend it picked takes only low, high or max and answered 400
  // invalid_request_error. Three such refusals in a day flagged the router's provider as failing.
  const home = await temp()
  const refused =
    '400 {"type":"error","error":{"type":"invalid_request_error","message":"DeepSeek V4.1 reasoning_effort must be low, high, xhigh, max, or an integer within [1, 100] in chat_template_kwargs"}}'
  expect(failureKind(refused)).toBe('request')
  expect(failureKind('400 context_length_exceeded')).toBe('request')
  // An auth code in a 400 is still a broken login.
  expect(failureKind('400 {"error":"invalid_grant"}')).toBe('auth')
  await record(home, 'p', { lastOk: NOW })
  for (let i = 1; i <= 4; i++)
    expect(
      await record(home, 'p', { lastFail: NOW + i * 5 * MINUTE, error: refused }),
    ).toMatchObject({
      to: 'ok',
    })
  expect(await readHealth(home, NOW + HOUR)).toMatchObject([
    { provider: 'p', state: 'ok', error: '400 invalid_request_error' },
  ])
})

it('reads the status of an OpenAI-routed refusal', () => {
  // pi-ai words an OpenAI SDK error as `OpenAI API error (400): …`; a gateway's capped call read as "request failed".
  expect(failureKind('OpenAI API error (400): 400 "BadRequestError"')).toBe('request')
})

it('counts a provider failing only after an auth error or a transient streak', async () => {
  const home = await temp()
  const states = async () => (await readHealth(home)).map((entry) => entry.state)
  const fail = (at: number, error: string) => record(home, 'p', { lastFail: at, error })
  await record(home, 'p', { lastOk: NOW })
  // One transient failure after a success stays ok, and so does a second.
  expect(await fail(NOW + 1, 'request failed')).toMatchObject({ from: 'ok', to: 'ok' })
  expect(await fail(NOW + 2, 'ETIMEDOUT')).toMatchObject({ to: 'ok' })
  // The third in a row flips it, with its error.
  expect(await fail(NOW + 3, 'request failed')).toEqual({
    provider: 'p',
    from: 'ok',
    to: 'failing',
    error: 'request failed',
  })
  // A success resets the count: two more failures stay ok.
  expect(await record(home, 'p', { lastOk: NOW + 4 })).toMatchObject({ to: 'ok' })
  await fail(NOW + 5, 'request failed')
  await fail(NOW + 6, 'request failed')
  expect(await states()).toEqual(['ok'])
  // A failure five minutes after the streak began, with no success between, flips it too.
  await record(home, 'p', { lastOk: NOW + 7 })
  await fail(NOW + 8, 'ETIMEDOUT')
  expect(await fail(NOW + 8 + 5 * MINUTE, 'ETIMEDOUT')).toMatchObject({ to: 'failing' })
  // Capacity errors never flip, however many, but stay the last error.
  await record(home, 'p', { lastOk: NOW + HOUR })
  for (let i = 1; i <= 5; i++) await fail(NOW + HOUR + i * MINUTE, '529 overloaded_error')
  expect(await readHealth(home)).toEqual([
    {
      provider: 'p',
      state: 'ok',
      lastOk: NOW + HOUR,
      lastFail: NOW + HOUR + 5 * MINUTE,
      error: '529 overloaded_error',
    },
  ])
  // A capacity error in a transient streak neither counts nor stretches its 5-minute window.
  await record(home, 'p', { lastOk: NOW + HOUR + 6 * MINUTE })
  await fail(NOW + HOUR + 7 * MINUTE, 'ETIMEDOUT')
  await fail(NOW + HOUR + 13 * MINUTE, '429 rate_limit_error')
  expect(await states()).toEqual(['ok'])
  // An auth error flips at once, and a later success clears it.
  expect(await fail(NOW + 2 * HOUR, '401 invalid_grant')).toMatchObject({ to: 'failing' })
  expect(await record(home, 'p', { lastOk: NOW + 3 * HOUR })).toMatchObject({
    from: 'failing',
    to: 'ok',
  })
})

it('counts a transient streak the same whatever order its writes arrive in', async () => {
  const home = await temp()
  for (const at of [NOW + 1, NOW + 2, NOW + 3])
    await record(home, 'p', { lastFail: at, error: 'ETIMEDOUT' })
  // A success older than all three, written last, leaves them counting.
  expect(await record(home, 'p', { lastOk: NOW })).toMatchObject({ from: 'failing', to: 'failing' })
  // One between them breaks the streak.
  expect(await record(home, 'p', { lastOk: NOW + 2 })).toMatchObject({ to: 'ok' })
})

it('merges each timestamp by its maximum and keeps the newest failure’s error', () => {
  expect(
    merge(
      { lastOk: 10, lastFail: 3, error: 'old', lastUsed: 10 },
      { lastOk: 4, lastFail: 8, error: 'new' },
    ),
  ).toEqual({ lastOk: 10, lastFail: 8, error: 'new', lastUsed: 10 })
  // An older failure arriving late does not replace the newer error.
  expect(merge({ lastFail: 8, error: 'new' }, { lastFail: 3, error: 'old' })).toEqual({
    lastFail: 8,
    error: 'new',
  })
})

it('summarises errors to a status, error codes and known keywords', () => {
  expect(
    sanitize('400 {"error":"invalid_grant","error_description":"Refresh token revoked"}'),
  ).toBe('400 invalid_grant revoked')
  expect(sanitize('429 rate_limit_error: Too many requests')).toBe('429 rate_limit_error')
  expect(sanitize('Request failed with status 401: Unauthorized')).toBe('401 unauthorized')
  expect(sanitize('fetch failed: ECONNREFUSED 127.0.0.1:443')).toBe('ECONNREFUSED')
  // A stall keeps the model that went silent, named by the response, and stays the same when read back.
  const model = 'anthropic/claude-opus-5-5'
  const stall = sanitize(`Model stream stalled: ${model} sent nothing for 300 s`, model)
  expect(stall).toBe(`stalled ${model}`)
  expect(sanitize(stall, model)).toBe(stall)
  expect(failureKind(stall)).toBe('transient')
  // Provider text that only looks like a stall keeps nothing but its codes.
  expect(sanitize('stalled sk-example-secret: status 401', model)).toBe('401')
  expect(failureKind('stalled sk-example-secret: status 401')).toBe('auth')
  expect(sanitize('stalled gateway.example/sk-example-secret', model)).toBe('request failed')
  expect(sanitize(`Model stream stalled: ${model} sent nothing for 300 s`)).toBe('request failed')
  expect(sanitize('Something odd happened')).toBe('request failed')
  expect(sanitize('a_b_c '.repeat(300))).toBe('request failed')
})

it('sanitises every credential format it can recognise, keeping provider error codes', () => {
  const secrets = [
    'authorization: bearer lowercaseSecret1',
    'Authorization: Basic dXNlcjpwYXNz',
    'refresh_token=rt.Abc123secret&x',
    '{"access_token":"opaqueSecret99"}',
    'api_key: plainSecret7',
    'x-api-key=keySecret8',
    'ghp_ghSecretValue1',
    'xoxb-slackSecret-2',
    'opaque 4f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c',
    'cookie=sessionSecret3',
    'Cookie: session=cookieSecret4; other=val_secret_x',
    'password: "my Secret pass phrase"',
    'Invalid key sk-ant-api03-SECRETsecret_42 with eyJhbGciOi.x.y',
    'token lower_case_secret_value',
    // Review findings: a numeric password on its own line, a token whose parts look like snake_case.
    'Login rejected\npassword:\n429\n',
    'Bad credentials ghp_abcd_efgh',
    'my_secret_pass_word leaked',
  ]
  const leaked = secrets.filter((text) =>
    /secret|dXNlcjpwYXNz|4f9a8b7c6d5e|eyJ|pass|ghp|abcd|429/i.test(sanitize(text)),
  )
  expect(leaked).toEqual([])
})

it('records real responses in the machine’s health file, merging concurrent writes', async () => {
  const home = await temp()
  expect(responseEntry(message('aborted'), NOW)).toBeUndefined()
  expect(responseEntry(message('stop'), NOW)).toEqual({ lastOk: NOW, lastUsed: NOW })
  expect(responseEntry(message('toolUse'), NOW)).toEqual({ lastOk: NOW, lastUsed: NOW })
  const failed = responseEntry(message('error', '401 invalid_grant for sk-live-123abc'), NOW + 1)!
  expect(failed).toMatchObject({ lastFail: NOW + 1, lastUsed: NOW + 1 })

  await Promise.all([
    record(home, 'anthropic', responseEntry(message('stop'), NOW)!),
    record(home, 'anthropic', failed),
    record(home, 'openai', { lastOk: NOW }),
  ])
  expect(await readHealth(home)).toEqual([
    {
      provider: 'anthropic',
      state: 'failing',
      cause: 'auth',
      lastOk: NOW,
      lastFail: NOW + 1,
      lastUsed: NOW + 1,
      error: '401 invalid_grant',
    },
    { provider: 'openai', state: 'ok', lastOk: NOW },
  ])
  expect(await readFile(healthPath(home), 'utf8')).not.toContain('sk-live')

  // A real stall names the model of the response that stalled, and survives a write and a read.
  const stalled = responseEntry(
    message('error', 'Model stream stalled: anthropic/claude-opus-5-5 sent nothing for 300 s'),
    NOW + 2,
  )!
  await record(home, 'anthropic', stalled, 'claude-opus-5-5')
  expect((await readHealth(home))[0].error).toBe('stalled anthropic/claude-opus-5-5')
})

it('reads only providers with a login here, so a removed login leaves no stale failure', async () => {
  const home = await temp('ultimate-health-logins-')
  await record(home, 'openai', { lastFail: NOW, error: 'invalid_grant' })
  await record(home, 'openai-codex', { lastOk: NOW })
  const services = apis()
  healthExtension(
    createTestExtensionHost({
      ...services,
      userHome: home,
      modelRuntime: {
        getProviderAuthStatus: (provider: string) => ({ configured: provider === 'openai-codex' }),
      },
      react: () => {},
      onOpen: () => {},
    }),
  )
  const providers = await services.need(HealthApi).providers()
  expect(providers.map((entry) => [entry.provider, entry.state])).toEqual([['openai-codex', 'ok']])
})

it("Ultimate's logout resets the provider's health through models.login-changed", async () => {
  const home = await temp('ultimate-health-logout-')
  await record(home, 'anthropic', { lastFail: NOW, error: 'invalid_grant' })
  await record(home, 'openai-codex', { lastFail: NOW, error: 'invalid_grant' })
  const prepared = await prepareHarness({
    home,
    ultimateRoot: home,
    userHome: home,
    faux: fauxProvider(),
  })
  const opened = await prepared.open()
  try {
    const events = eventHost(() => opened.harness, 'health')
    const logouts: string[] = []
    const recovered: string[] = []
    const automations = {
      matched: async () => {},
      recovered: async (_tx: unknown, provider: string) => void recovered.push(provider),
    }
    const host = createTestExtensionHost({
      userHome: home,
      ...apis(new Map([['automations', automations]])),
      harness: () => opened.harness,
      emit: events.emit,
      react: events.react,
      onOpen: () => {},
      modelRuntime: { logout: async (provider: string) => void logouts.push(provider) },
    })
    healthExtension(host)
    await events.start()
    await models.logout({ provider: 'anthropic' }, { host } as ActionContext)
    await until(events.settled)
    expect(logouts).toEqual(['anthropic'])
    expect((await readHealth(home)).map((entry) => entry.provider)).toEqual(['openai-codex'])
    // Every login change resets: the next logout reaches health as well.
    await models.logout({ provider: 'openai-codex' }, { host } as ActionContext)
    await until(events.settled)
    expect(await readHealth(home)).toEqual([])
    expect(
      (await events.eventLog.recent({ events: [LoginChanged] })).map((event) => event.data),
    ).toEqual([{ provider: 'openai-codex' }, { provider: 'anthropic' }])
    // Each reset flipped a failing provider to unknown: one event each, in the reactor's commit.
    expect(
      (await events.eventLog.recent({ events: [HealthChanged] })).map((event) => event.data),
    ).toEqual([
      { provider: 'openai-codex', state: 'unknown' },
      { provider: 'anthropic', state: 'unknown' },
    ])
    // A write is announced only when it flips the state.
    await announce(host, [await record(home, 'anthropic', { lastOk: NOW })])
    await announce(host, [await record(home, 'anthropic', { lastOk: NOW + 1 })])
    await announce(host, [
      await record(home, 'anthropic', { lastFail: NOW + 2, error: '401 key sk-secret' }),
    ])
    expect(
      (await events.eventLog.recent({ events: [HealthChanged], limit: 2 })).map(
        (event) => event.data,
      ),
    ).toEqual([
      { provider: 'anthropic', state: 'failing', error: '401' },
      { provider: 'anthropic', state: 'ok' },
    ])
    expect(await events.eventLog.recent({ events: [HealthChanged] })).toHaveLength(4)
    // Only the flip to ok lets automations continue fires that died from a provider error.
    await until(events.settled)
    expect(recovered).toEqual(['anthropic'])
  } finally {
    await opened.close()
  }
})
