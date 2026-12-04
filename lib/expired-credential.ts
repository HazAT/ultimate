export function httpsOrigin(text: string) {
  const url = /https:\/\/[^\s"'<>\\]*[^\s"'<>\\.,;:)]/.exec(text)?.[0]
  return url && URL.canParse(url) ? new URL(url).origin : undefined
}

export function expiredCredential(error: string): { renewAt?: string } | undefined {
  if (!/(?<![a-z0-9_])token_expired(?![a-z0-9_])/i.test(error)) return undefined
  const renewAt = httpsOrigin(error)
  return renewAt ? { renewAt } : {}
}
