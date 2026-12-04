export function httpsOrigin(text: string) {
  const authority = /https:\/\/([^\s/?#]*)/.exec(text)?.[1] ?? ''
  const host = /^(?:\[[0-9a-f:.]+\]|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?/i.exec(authority)?.[0]
  const end = authority.slice(host?.length)
  return host &&
    /^(?:$|["'\\<>),;.:])/.test(end) &&
    !end.includes('@') &&
    URL.canParse(`https://${host}`)
    ? new URL(`https://${host}`).origin
    : undefined
}

export function expiredCredential(error: string): { renewAt?: string } | undefined {
  if (!/(?<![a-z0-9_])token_expired(?![a-z0-9_])/i.test(error)) return undefined
  const renewAt = httpsOrigin(error)
  return renewAt ? { renewAt } : {}
}
