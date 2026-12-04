const HOSTNAME = /^(?:(?:[a-z0-9-]+\.)+[a-z0-9-]+\.?|\[[0-9a-f:.]+\])$/

export function httpsOrigin(text: string) {
  const match = /https:\/\/([^\s"'<>\\/?#]*)[^\s"'<>\\]*/.exec(text)
  if (!match?.[1] || match[1].endsWith(':') || /^[^/?#]*@/.test(text.slice(match.index + 8)))
    return undefined
  const after = text.slice(match.index + match[0].length)
  const opening = text.slice(Math.max(0, match.index - 2), match.index).replace(/^[^\\]/, '')
  const ends = /^\\?["']$|^<$/.test(opening)
    ? after.startsWith(opening.replace('<', '>'))
    : /^(?: |$|["'](?:[\s,)\]}]|$))/.test(after)
  if (!ends) return undefined
  const url = match[0].replace(/[.,;:)]+$/, '')
  if (!URL.canParse(url)) return undefined
  const { username, password, hostname, origin } = new URL(url)
  return !username && !password && HOSTNAME.test(hostname) ? origin : undefined
}

export function expiredCredential(error: string): { renewAt?: string } | undefined {
  if (!/(?<![a-z0-9_])token_expired(?![a-z0-9_])/i.test(error)) return undefined
  const renewAt = httpsOrigin(error)
  return renewAt ? { renewAt } : {}
}
