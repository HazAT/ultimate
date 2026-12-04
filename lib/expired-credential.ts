export function httpsOrigin(text: string) {
  const host = /https:\/\/([^\s/?#"<>]*)/.exec(text)?.[1]?.replace(/[.,;:)\]'\\]+$/, '')
  return host && /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/i.test(host) && URL.canParse(`https://${host}`)
    ? new URL(`https://${host}`).origin
    : undefined
}

export function expiredCredential(error: string): { renewAt?: string } | undefined {
  if (!/(?<![a-z0-9_])token_expired(?![a-z0-9_])/i.test(error)) return undefined
  const renewAt = httpsOrigin(error)
  return renewAt ? { renewAt } : {}
}
