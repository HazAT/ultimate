import { expect, it } from 'vitest'
import {
  admit,
  createAccess,
  deviceOf,
  loopbackAuthority,
  loopbackOrigin,
  writerDevice,
} from '../server/request-security.ts'

it.each(['127.0.0.1', 'localhost', '[::1]', 'ultimate.localhost', 'preview.ultimate.localhost'])(
  'admits direct loopback host and origin %s on the listening port',
  async (host) => {
    expect(loopbackAuthority(`${host}:4799`, '4799')).toBe(true)
    expect(loopbackOrigin(`http://${host}:4799`, '4799')).toBe(true)
    expect(
      await admit(
        { headers: { host: `${host}:4799`, origin: `http://${host}:4799` } },
        '4799',
        new Set(),
      ),
    ).toBe(true)
  },
)

it.each([
  'evil.com:4799',
  'localhost.evil.com:4799',
  'ultimatelocalhost:4799',
  'ultimate.localhost:4800',
])('rejects foreign or wrong-port authority %s and its origin', async (host) => {
  expect(loopbackAuthority(host, '4799')).toBe(false)
  expect(loopbackOrigin(`http://${host}`, '4799')).toBe(false)
  expect(await admit({ headers: { host } }, '4799', new Set())).toBe(false)
  expect(
    await admit(
      { headers: { host: 'ultimate.localhost:4799', origin: `http://${host}` } },
      '4799',
      new Set(),
    ),
  ).toBe(false)
})

it('does not admit forwarded localhost subdomains', async () => {
  expect(
    await admit(
      { headers: { host: 'ultimate.localhost:4799', 'x-forwarded-for': '127.0.0.1' } },
      '4799',
      new Set(),
    ),
  ).toBe(false)
})

it('admits only a verified same-site iframe GET navigation to the tailnet UI root', async () => {
  const host = 'preview.example.ts.net:4799'
  const access = createAccess()
  access.allow({
    origin: `https://${host}`,
    verify: ({ headers }) =>
      headers['tailscale-user-login'] === 'owner@example.com'
        ? { login: 'owner@example.com' }
        : undefined,
  })
  const frame = {
    method: 'GET',
    url: '/',
    headers: {
      host,
      'x-forwarded-for': '100.64.0.2',
      'tailscale-user-login': 'owner@example.com',
      'sec-fetch-site': 'same-site',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'iframe',
    },
  }
  const check = (request: Parameters<typeof admit>[0]) => admit(request, '4799', access.rules)
  expect(await check(frame)).toBe(true)
  expect(await check({ ...frame, url: '/?conversation=2' })).toBe(true)
  expect(await check({ ...frame, url: '/api/models' })).toBe(false)
  expect(await check({ ...frame, method: 'POST' })).toBe(false)
  for (const headers of [
    { 'tailscale-user-login': undefined },
    { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-mode': 'no-cors' },
    { upgrade: 'websocket' },
  ]) {
    expect(await check({ ...frame, headers: { ...frame.headers, ...headers } })).toBe(false)
  }
})

it('labels a request by its browser, with the Tailscale login only behind Serve', () => {
  const iphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
  const linux = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/141.0 Safari/537.36'
  expect(deviceOf({ 'user-agent': iphone })).toEqual({ device: 'phone safari on ios' })
  expect(deviceOf({ 'x-ultimate-zone': 'Europe/Vienna' }).zone).toBe('Europe/Vienna')
  expect(deviceOf({ 'x-ultimate-zone': 'Not/AZone' })).toEqual({ device: 'desktop other' })
  expect(
    deviceOf({
      'user-agent': linux,
      'tailscale-user-login': 'me@example.com',
      'x-forwarded-for': '100.64.0.2',
    }),
  ).toEqual({ device: 'desktop chrome on linux', login: 'me@example.com', address: '100.64.0.2' })
  // A login header that no proxy set is a local client's claim, not Tailscale's.
  expect(deviceOf({ 'user-agent': linux, 'tailscale-user-login': 'me@example.com' })).toEqual({
    device: 'desktop chrome on linux',
  })
  expect(deviceOf({})).toEqual({ device: 'desktop other' })
})

it("names a writer's login only when the page says a person made the request", () => {
  const serve = { 'tailscale-user-login': 'me@example.com', 'x-forwarded-for': '100.64.0.2' }
  expect(writerDevice(serve).login).toBe('me@example.com')
  expect(writerDevice({ ...serve, 'x-ultimate-source': 'agent' })).toEqual({
    device: 'desktop other',
    address: '100.64.0.2',
  })
  expect(writerDevice({ ...serve, 'x-ultimate-source': 'app' }).login).toBeUndefined()
})

it('keeps only the tailnet address Serve forwarded', () => {
  const address = (forwarded: string) =>
    deviceOf({ 'x-forwarded-for': forwarded, 'tailscale-user-login': 'me@example.com' }).address
  // Without Serve's login the header is anyone's claim.
  expect(deviceOf({ 'x-forwarded-for': '100.64.0.2' })).toEqual({ device: 'desktop other' })
  expect(address('fd7a:115c:a1e0::1')).toBe('fd7a:115c:a1e0::1')
  // Should a proxy append, only the rightmost entry counts; a leftmost one is the client's own claim.
  expect(address('100.64.0.9, 100.100.1.2')).toBe('100.100.1.2')
  expect(address('100.64.0.9, 192.168.1.5')).toBeUndefined()
  for (const outside of ['127.0.0.1', '192.168.1.5', '100.128.0.1', '::1', 'not-an-ip', ''])
    expect(address(outside)).toBeUndefined()
})

it('refuses another site’s no-cors request to loopback, which carries no Origin, but lets it navigate', async () => {
  const host = '127.0.0.1:4799'
  const from = (site: string, mode: string, dest: string, url = '/api/events') =>
    admit(
      {
        method: 'GET',
        url,
        headers: { host, 'sec-fetch-site': site, 'sec-fetch-mode': mode, 'sec-fetch-dest': dest },
      },
      '4799',
      new Set(),
    )
  expect(await from('cross-site', 'no-cors', 'script')).toBe(false)
  expect(await from('same-site', 'no-cors', 'image')).toBe(false)
  expect(await from('cross-site', 'navigate', 'document', '/')).toBe(true)
  expect(await from('same-origin', 'cors', 'empty')).toBe(true)
})

it('carries the login a rule vouched for into this request’s device, verifying once', async () => {
  const origin = 'https://cockpit.example.com'
  let verified = 0
  const access = createAccess()
  access.allow({
    origin,
    verify: ({ headers }) => {
      verified++
      return headers['x-proof'] === 'good' ? { login: 'sam' } : undefined
    },
  })
  const proxied = { host: 'cockpit.example.com', origin, 'x-forwarded-for': '203.0.113.5' }
  const headers = { ...proxied, 'x-proof': 'good' }
  expect(await admit({ headers }, '4799', access.rules)).toBe(true)
  expect(await admit({ headers }, '4799', access.rules)).toBe(true)
  expect(verified).toBe(1)
  expect(deviceOf(headers)).toEqual({ device: 'desktop other', login: 'sam' })
  expect(writerDevice(headers).login).toBe('sam')
  // A page's agent bridge in Sam's browser is not Sam.
  expect(writerDevice({ ...headers, 'x-ultimate-source': 'agent' }).login).toBeUndefined()
  // The same text on another request object carries nothing until a rule vouches for that request.
  expect(deviceOf({ ...headers }).login).toBeUndefined()
  const refused = { ...proxied, 'x-proof': 'bad' }
  expect(await admit({ headers: refused }, '4799', access.rules)).toBe(false)
  expect(deviceOf(refused).login).toBeUndefined()
})

it('gives a rule’s login only when any Tailscale login on the request agrees', async () => {
  const origin = 'https://cockpit.example.com'
  const access = createAccess()
  access.allow({ origin, verify: () => ({ login: 'sam' }) })
  const base = { host: 'cockpit.example.com', origin, 'x-forwarded-for': '100.64.0.2' }
  const agreeing = { ...base, 'tailscale-user-login': 'sam' }
  const disagreeing = { ...base, 'tailscale-user-login': 'mallory@example.com' }
  expect(await admit({ headers: agreeing }, '4799', access.rules)).toBe(true)
  expect(await admit({ headers: disagreeing }, '4799', access.rules)).toBe(true)
  expect(deviceOf(agreeing)).toEqual({
    device: 'desktop other',
    login: 'sam',
    address: '100.64.0.2',
  })
  expect(deviceOf(disagreeing).login).toBeUndefined()
})

it('gives a loopback request no login, whatever it claims', async () => {
  const access = createAccess()
  access.allow({ origin: 'http://127.0.0.1:4799', verify: () => ({ login: 'sam' }) })
  const headers = {
    host: '127.0.0.1:4799',
    origin: 'http://127.0.0.1:4799',
    'tailscale-user-login': 'sam',
  }
  expect(await admit({ headers }, '4799', access.rules)).toBe(true)
  expect(deviceOf(headers).login).toBeUndefined()
})
