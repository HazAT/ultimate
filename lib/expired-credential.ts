const HOST = /^(?:(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+\.?|\[[0-9a-f:.]+\])(?::\d+)?/iu
const CLEAN_END = /^(?:\s|[.,;:)]*\\?["'](?:[\s,.;:)\]}]|$)|[.,;:)]*\s)/

export function httpsOrigin(text: string) {
  const match = /https:\/\/([^/?#]*)/.exec(text)
  if (!match || match[1].includes('@')) return undefined
  const authority = match[1]
  const pathFollows = match.index + match[0].length < text.length
  const host = HOST.exec(authority)?.[0]
  const rest = authority.slice(host?.length)
  const clean = rest === '' || CLEAN_END.test(rest) || (!pathFollows && /^[.,;:)]+$/.test(rest))
  const bare = rest === '' && pathFollows ? host : host?.replace(/\.$/, '')
  return bare && clean && URL.canParse(`https://${bare}`)
    ? new URL(`https://${bare}`).origin
    : undefined
}

export function expiredCredential(error: string): { renewAt?: string } | undefined {
  if (!/(?<![a-z0-9_])token_expired(?![a-z0-9_])/i.test(error)) return undefined
  const renewAt = httpsOrigin(error)
  return renewAt ? { renewAt } : {}
}
