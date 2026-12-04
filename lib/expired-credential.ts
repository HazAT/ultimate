export function httpsOrigin(text: string) {
  const authority = /https:\/\/([^ /?#]*)/.exec(text.replaceAll(/[\t\n\r]/g, ''))?.[1] ?? ''
  const host = /^[^"'\\<>]*/.exec(authority)?.[0].replace(/[.,;:)]+$/, '')
  if (!host || !/[.[]/.test(host) || authority.includes('@') || !URL.canParse(`https://${host}`))
    return undefined
  return new URL(`https://${host}`).origin
}

export function expiredCredential(error: string): { renewAt?: string } | undefined {
  if (!/(?<![a-z0-9_])token_expired(?![a-z0-9_])/i.test(error)) return undefined
  const renewAt = httpsOrigin(error)
  return renewAt ? { renewAt } : {}
}
