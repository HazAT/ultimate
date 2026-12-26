import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'

export type ProjectReference = {
  project: string
  machine?: string
  conversation?: number
  entry?: number
}

export const projectPattern =
  /project:(?:"(?<quoted>[^"\n]+)"|(?<project>[\w.-]*\w))(?:@(?:"(?<quotedMachine>[^"\n]+)"|(?<machine>[\w.-]*\w)))?(?: · conversation #(?<conversation>\d+) · message #(?<entry>\d+))?/

const mentionPattern = new RegExp(
  String.raw`(?<![\w/#&\x60-])${projectPattern.source}|(?<![\w/#&])#(?<id>\d{3,})(?:\/(?<at>\d+))?(?![\w/])|(?<![\w/#&-])(?:card[ \t]#?|message[ \t])(?<message>\d+)(?![\w/]|[.,]\d)`,
  'gi',
)
const codePattern = /^(`{3,}(?=[^`\n]*$)|~{3,})[\s\S]*?(?:^\1[`~]*[ \t]*$|$(?![\s\S]))|`[^`\n]+`/gm

export function codeIn(text: string) {
  const spans = [...text.matchAll(codePattern)]
  return (at: number) => {
    let low = 0
    let high = spans.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (spans[middle].index <= at) low = middle + 1
      else high = middle
    }
    const span = spans[low - 1]
    return span !== undefined && at < span.index + span[0].length
  }
}

export function projectReference(groups: Record<string, string | undefined>): ProjectReference {
  const { quoted, project, quotedMachine, machine, conversation, entry } = groups
  const machineName = quotedMachine ?? machine
  return {
    project: (quoted ?? project)!,
    ...(machineName && { machine: machineName }),
    ...(conversation && { conversation: Number(conversation), entry: Number(entry) }),
  }
}

export function projectText({ project, machine, conversation, entry }: ProjectReference) {
  const name = /^[\w.-]*\w$/.test(project) ? project : `"${project}"`
  const at = machine ? `@${/^[\w.-]*\w$/.test(machine) ? machine : `"${machine}"`}` : ''
  return `project:${name}${at}${conversation ? ` · conversation #${conversation} · message #${entry}` : ''}`
}

export const projectHref = (reference: ProjectReference) =>
  `#${new URLSearchParams({ project: projectText(reference) })}`

const wholeProject = new RegExp(`^${projectPattern.source}$`)

export function parseProject(href: string) {
  if (!href.startsWith('#project=')) return undefined
  const match = wholeProject.exec(new URLSearchParams(href.slice(1)).get('project')!)
  return match ? projectReference(match.groups!) : undefined
}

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
  parseMention(href) !== undefined ||
  parseMessageMention(href) !== undefined ||
  parseProject(href) !== undefined

export function splitMentions(text: string) {
  const parts: (string | { href: string; text: string })[] = []
  let last = 0
  const inCode = codeIn(text)
  for (const match of text.matchAll(mentionPattern)) {
    const [whole] = match
    const { id, at, message, quoted, project } = match.groups!
    const named = quoted ?? project
    if (named && inCode(match.index)) continue
    if (match.index > last) parts.push(text.slice(last, match.index))
    parts.push({
      href: named
        ? projectHref(projectReference(match.groups!))
        : message
          ? messageMentionHref(message)
          : mentionHref(id, at),
      text: whole,
    })
    last = match.index + whole.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

type Node = { type: string; value?: string; children?: Node[]; url?: string }

export function remarkMentions() {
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
      const parts = splitMentions(child.value)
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
