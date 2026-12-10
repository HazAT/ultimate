import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { BlockList, isIP } from 'node:net'
import type { Device, UiSource } from '../shared/events.ts'
import { SOURCE_HEADER, ZONE_HEADER } from '../shared/protocol.ts'
import { meansNone } from '../lib/errors.shared.ts'

export interface AccessRule {
  origin: string
  verify(request: {
    headers: IncomingHttpHeaders
  }):
    | { login: string; name?: string }
    | undefined
    | Promise<{ login: string; name?: string } | undefined>
}

export function createAccess(changed: () => void = () => {}) {
  const rules = new Set<AccessRule>()
  return {
    rules,
    origins: () => [...new Set([...rules].map((rule) => rule.origin))],
    allow(rule: AccessRule) {
      const url = new URL(rule.origin)
      if (!['https:', 'http:'].includes(url.protocol) || url.origin !== rule.origin)
        throw new Error('Access requires a full HTTP origin')
      rules.add(rule)
      changed()
      return () => {
        if (rules.delete(rule)) changed()
      }
    },
  }
}
export type Access = ReturnType<typeof createAccess>

const ruleVouchedLoginByRequestObject = new WeakMap<
  IncomingHttpHeaders,
  { rule: AccessRule; login: string }
>()

export async function admit(
  request: Pick<IncomingMessage, 'headers' | 'method' | 'url'>,
  port: string,
  rules: Set<AccessRule>,
) {
  const { host, origin } = request.headers
  const site = request.headers['sec-fetch-site']
  const anotherSitesNoCorsRequest =
    !origin &&
    (site === 'cross-site' || site === 'same-site') &&
    request.headers['sec-fetch-mode'] !== 'navigate'
  if (
    !proxied(request.headers) &&
    loopbackAuthority(host, port) &&
    (!origin || loopbackOrigin(origin, port)) &&
    !anotherSitesNoCorsRequest
  )
    return true
  const destination = request.headers['sec-fetch-dest']
  const viewOnlyRootNavigation =
    (site === 'cross-site' || site === 'same-site') &&
    request.method === 'GET' &&
    (request.url === '/' || request.url?.startsWith('/?') === true) &&
    request.headers['sec-fetch-mode'] === 'navigate' &&
    (destination === 'document' || (site === 'same-site' && destination === 'iframe')) &&
    request.headers.upgrade === undefined
  if (site !== undefined && site !== 'same-origin' && site !== 'none' && !viewOnlyRootNavigation)
    return false
  const prior = ruleVouchedLoginByRequestObject.get(request.headers)
  if (prior && rules.has(prior.rule)) return true
  for (const rule of rules) {
    if (host !== new URL(rule.origin).host || (origin && origin !== rule.origin)) continue
    try {
      const login = (await rule.verify(request))?.login
      if (typeof login === 'string' && login && rules.has(rule)) {
        ruleVouchedLoginByRequestObject.set(request.headers, { rule, login })
        return true
      }
    } catch (error) {
      meansNone(error)
    }
  }
  return false
}

const tailscaleCgnatAndUlaRanges = new BlockList()
tailscaleCgnatAndUlaRanges.addSubnet('100.64.0.0', 10, 'ipv4')
tailscaleCgnatAndUlaRanges.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6')

export function sourceOf(headers: IncomingHttpHeaders): UiSource {
  return {
    source:
      headers[SOURCE_HEADER] === 'agent'
        ? 'agent'
        : headers[SOURCE_HEADER] === 'app'
          ? 'app'
          : 'person',
  }
}

function zoneOf(header: string | string[] | undefined) {
  if (typeof header !== 'string' || header.length > 64 || !/^[\w+-]+(\/[\w+-]+)*$/.test(header))
    return undefined
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: header }).resolvedOptions().timeZone
  } catch (error) {
    return meansNone(error)
  }
}

export function deviceOf(headers: IncomingHttpHeaders): Device {
  const agent = headers['user-agent'] ?? ''
  const kind = /Mobi|iPhone|Android/.test(agent) ? 'phone' : 'desktop'
  const browser = /Edg\//.test(agent)
    ? 'edge'
    : /Firefox|FxiOS/.test(agent)
      ? 'firefox'
      : /Chrome|CriOS/.test(agent)
        ? 'chrome'
        : /Safari/.test(agent)
          ? 'safari'
          : 'other'
  const os = /Android/.test(agent)
    ? ' on android'
    : /iPhone|iPad|iPod/.test(agent)
      ? ' on ios'
      : /Mac OS X/.test(agent)
        ? ' on macos'
        : /Windows/.test(agent)
          ? ' on windows'
          : /CrOS/.test(agent)
            ? ' on chromeos'
            : /Linux/.test(agent)
              ? ' on linux'
              : ''
  const zone = zoneOf(headers[ZONE_HEADER])
  const device = { device: `${kind} ${browser}${os}`, ...(zone ? { zone } : {}) }
  const tailnet = headers['tailscale-user-login']
  const tailnetLogin =
    proxied(headers) && typeof tailnet === 'string' && tailnet ? tailnet : undefined
  const ruleLogin = ruleVouchedLoginByRequestObject.get(headers)?.login
  const login =
    ruleLogin && tailnetLogin && ruleLogin !== tailnetLogin
      ? undefined
      : (ruleLogin ?? tailnetLogin)
  if (!login) return device
  const address = tailnetLogin
    ? lastProxyVouchedTailnetAddress(headers['x-forwarded-for'])
    : undefined
  return { ...device, login, ...(address ? { address } : {}) }
}

export function writerDevice(headers: IncomingHttpHeaders): Device {
  const { login, ...device } = deviceOf(headers)
  return login && sourceOf(headers).source === 'person' ? { ...device, login } : device
}

function lastProxyVouchedTailnetAddress(header: string | string[] | undefined) {
  const address = [header ?? []].flat().join(',').split(',').at(-1)?.trim() ?? ''
  const family = isIP(address)
  if (!family) return undefined
  return tailscaleCgnatAndUlaRanges.check(address, family === 4 ? 'ipv4' : 'ipv6')
    ? address
    : undefined
}

export function proxied(headers: IncomingHttpHeaders) {
  return ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded'].some(
    (key) => headers[key] !== undefined,
  )
}

export function loopbackAuthority(authority: string | undefined, port: string) {
  if (!authority) return false
  const url = URL.parse(`http://${authority}`)
  return (
    url !== null &&
    (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.hostname.endsWith('.localhost')) &&
    (url.port || '80') === port &&
    !url.username &&
    !url.password &&
    url.pathname === '/'
  )
}
export function loopbackOrigin(origin: string, port: string) {
  const url = URL.parse(origin)
  return (
    url !== null && ['http:', 'https:'].includes(url.protocol) && loopbackAuthority(url.host, port)
  )
}
