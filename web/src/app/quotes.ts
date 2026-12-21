import { codeIn, projectPattern, projectReference, projectText } from '../components/ai/mentions.ts'
import type { ProjectReference } from '../components/ai/mentions.ts'
import { splitAttachments } from './attachments.ts'
import { skillInput } from './user-text.ts'

export type Quote = { source: ProjectReference; by: string; body: string; text: string }

const header = new RegExp(`^> Quoted from ${projectPattern.source} · (?<by>\\S.*)$`)

export function quoteText(source: ProjectReference, by: string, body: string) {
  const lines = body.split(/\r?\n/).map((line) => (line ? `> ${line}` : '>'))
  return [`> Quoted from ${projectText(source)} · ${by}`, ...lines].join('\n')
}

export function visibleText(text: string) {
  const visible = splitAttachments(text).text
  return (skillInput(visible)?.request ?? visible).trim()
}

export function splitQuotes(text: string): (string | Quote)[] {
  if (!text.includes('> Quoted from project:')) return text ? [text] : []
  const parts: (string | Quote)[] = []
  const normalized = text.replaceAll('\r\n', '\n')
  const inCode = codeIn(normalized)
  const lines = normalized.split('\n')
  let plain: string[] = []
  let offset = 0
  const starts = lines.map((line) => (offset += line.length + 1) - line.length - 1)
  for (let at = 0; at < lines.length; at++) {
    const match = inCode(starts[at]) ? null : header.exec(lines[at])
    if (!match?.groups?.conversation || !/^>( |$)/.test(lines[at + 1] ?? '')) {
      plain.push(lines[at])
      continue
    }
    const first = at
    while (/^>( |$)/.test(lines[at + 1] ?? '') && !header.test(lines[at + 1])) at++
    if (plain.length) parts.push(`${plain.join('\n')}\n`)
    plain = at + 1 < lines.length ? [''] : []
    const quoted = lines.slice(first, at + 1)
    parts.push({
      source: projectReference(match.groups),
      by: match.groups.by,
      body: quoted
        .slice(1)
        .map((line) => line.slice(2))
        .join('\n'),
      text: quoted.join('\n'),
    })
  }
  if (plain.length) parts.push(plain.join('\n'))
  return parts
}

export function takeQuotes(text: string): { quotes: Quote[]; text: string } {
  const parts = splitQuotes(text)
  const quotes = parts.filter((part) => typeof part !== 'string')
  if (!quotes.length) return { quotes, text }
  const typed = parts.filter((part) => typeof part === 'string').map((part) => part.trim())
  return { quotes, text: typed.filter(Boolean).join('\n\n') }
}

export function withQuotes(text: string, quotes: readonly Quote[]) {
  const quoted = quotes.map((quote) => quote.text)
  const skillsStartTheMessage = text.startsWith('/skill:')
  return (skillsStartTheMessage ? [text, ...quoted] : [...quoted, text])
    .filter(Boolean)
    .join('\n\n')
}
