import type { NarrateRequest } from './refs.ts'

const REDACTED = '[redacted]'
const KNOWN_TOKEN = /\b(?:sk-|gh[porsu]_|github_pat_|xox[abps]-|AKIA|eyJ)[\w+/=.-]+/gi
const OPAQUE_TOKEN = /[\w+/=-]{32,}|(?=[\w+/=-]*\d)(?=[\w+/=-]*[a-z])[\w+/=-]{20,}/gi
const CREDENTIAL_PAIR =
  /(?<![\w-])(?:[\w-]*(?:secret|token|password|passwd|pwd|pass|key|auth|cookie|credential|session)[\w-]*|--user|-u)["']?[^\S\n]*(?::[^\S\n]*[^\n]*|=\s*("(?:\\.|[^"\\])*"|\$?'(?:\\.|[^'\\])*'|(?:\\.|[^\s,;}&])+))/gi

export function scrubText(text: string): string {
  return text
    .replace(
      /-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g,
      REDACTED,
    )
    .replace(/:\/\/[^/\s"'<>]+@/g, '://')
    .replace(
      /\b(?:authorization|proxy-authorization|cookie|set-cookie)["']?\s*[:=][^\n]*/gi,
      REDACTED,
    )
    .replace(/\bDigest\s+\w+\s*=.*$/gim, REDACTED)
    .replace(/\b(?:Bearer|Basic|Digest|NTLM)\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, REDACTED)
    .replace(/(?:^|\s)(?:--user|-u)\s+(?:"[^"\n]*"|'[^'\n]*'|\S+)/g, ` ${REDACTED}`)
    .replace(CREDENTIAL_PAIR, REDACTED)
    .replace(KNOWN_TOKEN, REDACTED)
    .replace(OPAQUE_TOKEN, REDACTED)
}

export const proseOf = (text: string) =>
  scrubText(text)
    .replace(/\*\*|`|^#{1,6}\s+/gm, '')
    .replace(/\n\s*\n+/g, '\n')
    .trim()

const clean = (text: string) => scrubText(text).replace(/\s+/g, ' ').trim()
const cap = (text: string | undefined, limit: number) =>
  text === undefined ? undefined : clean(text).slice(0, limit) || undefined

export function sanitizeNarratorRequest(input: NarrateRequest): NarrateRequest {
  return {
    runKey: cap(input.runKey, 120) ?? '',
    phase: cap(input.phase, 32) ?? '',
    prompt: cap(input.prompt, 300),
    steps: input.steps.slice(-5).map(({ kind, name, summary, status, result }) => ({
      kind,
      name: cap(name, 40),
      summary: clean(summary).slice(0, 140),
      status,
      result: cap(result, 100),
    })),
    thinking:
      input.thinking === undefined ? undefined : clean(input.thinking).slice(-400) || undefined,
    previousLine: cap(input.previousLine, 100),
  }
}
