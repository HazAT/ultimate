import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import type { TextLinks, TextPart } from '../../sdk/types.ts'
const mentionPattern =
  /(?<![\w/#&])#(\d{3,})(?:\/(\d+))?(?![\w/])|(?<![\w/#&-])(?:card[ \t]#?|message[ \t])(\d+)(?![\w/]|[.,]\d)/gi

export const mentionHref = (conversation: string, entry?: string) =>
  `#conversation-${conversation}${entry ? `-${entry}` : ''}`

export const messageMentionHref = (message: string) => `#message-${message}`

export function parseMention(href: string) {
  const match = /^#conversation-(\d+)(?:-(\d+))?$/.exec(href)
  return match
    ? {
        conversation: parseConversationId(Number(match[1])),
        entry: match[2] ? parseEntryId(Number(match[2])) : undefined,
      }
    : undefined
}

export function parseMessageMention(href: string) {
  const match = /^#message-(\d+)$/.exec(href)
  return match ? Number(match[1]) : undefined
}

export const isMentionHref = (href: string) =>
  parseMention(href) !== undefined || parseMessageMention(href) !== undefined

const plain: TextLinks = (text) => [text]

export const splitMentions = (text: string, links = plain): TextPart[] =>
  links(text).flatMap((part) => (typeof part === 'string' ? mentionsIn(part) : [part]))

function mentionsIn(text: string) {
  const parts: TextPart[] = []
  let last = 0
  for (const match of text.matchAll(mentionPattern)) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    const [whole, conversation, entry, message] = match
    parts.push({
      href: message ? messageMentionHref(message) : mentionHref(conversation, entry),
      text: whole,
    })
    last = match.index + whole.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

type Node = { type: string; value?: string; children?: Node[]; url?: string }

export function remarkMentions(links = plain) {
  const visit = (node: Node) => {
    const preservesExistingLink = () => node.type === 'link' || node.type === 'linkReference'
    if (!node.children || preservesExistingLink()) return
    let insideHtmlLink = false
    node.children = node.children.flatMap((child) => {
      if (child.type === 'html' && child.value) {
        if (/^<a[\s>]/i.test(child.value)) insideHtmlLink = true
        if (/^<\/a\s*>/i.test(child.value)) insideHtmlLink = false
      }
      if (insideHtmlLink) return [child]
      if (child.type !== 'text' || !child.value) {
        visit(child)
        return [child]
      }
      const parts = splitMentions(child.value, links)
      if (parts.length === 1 && typeof parts[0] === 'string') return [child]
      return parts.map((part) =>
        typeof part === 'string'
          ? { type: 'text', value: part }
          : { type: 'link', url: part.href, children: [{ type: 'text', value: part.text }] },
      )
    })
  }
  return visit
}
