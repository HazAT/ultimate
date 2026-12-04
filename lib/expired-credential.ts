const HOST = /^(?:(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+\.?|\[[0-9a-f:.]+\])(?::\d+)?/iu
const CLOSING_QUOTE = /^[.,;:)]*\\?["'](?:[\s,.;:}\])]|$)/

export function httpsOrigin(text: string) {
  const [, authority = '', path] = /https:\/\/([^/?#]*)([/?#]?)/.exec(text) ?? []
  const host = HOST.exec(authority)?.[0].replace(path ? '' : /\.$/, '')
  const after = authority.slice(host?.length)
  const ends =
    /^\\?["'](?:,\\?"|[}\]])/.test(after) ||
    (!after.includes('@') &&
      (after === '' || CLOSING_QUOTE.test(after) || (/^[.,;:)]*(?:\s|$)/.test(after) && !path)))
  return host && ends && URL.canParse(`https://${host}`)
    ? new URL(`https://${host}`).origin
    : undefined
}

export function expiredCredential(error: string): { renewAt?: string } | undefined {
  if (!/(?<![a-z0-9_])token_expired(?![a-z0-9_])/i.test(error)) return undefined
  const renewAt = httpsOrigin(error)
  return renewAt ? { renewAt } : {}
}
