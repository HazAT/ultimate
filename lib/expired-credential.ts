const HOSTNAME = /^(?:[a-z0-9-]+\.)+[a-z0-9-]+\.?$|^\[[0-9a-f:.]+\]$/

export function httpsOrigin(text: string) {
  const match = /https:\/\/([^ /?#]*)(.?)/.exec(text)
  if (!match || match[1].includes('@')) return undefined
  const authority = /^[^\s"'<>\\]*/.exec(match[1])![0]
  const pathFollows = authority === match[1] && /[/?#]/.test(match[2])
  const host = pathFollows ? authority : authority.replace(/[.,;:)]+$/, '')
  if (!URL.canParse(`https://${host}`)) return undefined
  const url = new URL(`https://${host}`)
  return HOSTNAME.test(url.hostname) ? url.origin : undefined
}

export function expiredCredential(error: string): { renewAt?: string } | undefined {
  if (!/(?<![a-z0-9_])token_expired(?![a-z0-9_])/i.test(error)) return undefined
  const renewAt = httpsOrigin(error)
  return renewAt ? { renewAt } : {}
}
