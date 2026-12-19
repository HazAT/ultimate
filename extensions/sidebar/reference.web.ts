import type { ConversationId } from '@earendil-works/pi-durable'

export type MentionTrigger = {
  start: number
  end: number
  query: string
}

export type ReferenceCandidate = {
  id: ConversationId
  token: string
  title: string
  feature?: string
  standing?: string
  working: boolean
  inFlight: boolean
  concluded: boolean
  subagent: boolean
  latestAt: number
}

const triggerPattern = /(?<![\w/#&])#([^\s#]*)$/

export function mentionTrigger(
  text: string,
  selectionStart: number,
  selectionEnd = selectionStart,
): MentionTrigger | undefined {
  if (selectionStart !== selectionEnd || selectionStart < 1) return undefined
  const before = text.slice(0, selectionStart)
  const match = triggerPattern.exec(before)
  if (!match) return undefined
  return {
    start: selectionStart - match[0].length,
    end: selectionStart,
    query: match[1],
  }
}

export function triggerKey(trigger: MentionTrigger) {
  return `${trigger.start}:${trigger.query}`
}

export function referenceToken(id: ConversationId, standing?: string) {
  return standing ? `@${standing}` : `#${id}`
}

const tierOf = (candidate: ReferenceCandidate) => {
  if (candidate.working) return 0
  if (candidate.inFlight) return 1
  if (candidate.standing) return 2
  if (!candidate.concluded) return 3
  return 4
}

const matchScore = (candidate: ReferenceCandidate, query: string) => {
  if (!query) return 0
  const idText = String(candidate.id)
  if (idText === query || candidate.token.toLowerCase() === `#${query}`) return 0
  if (idText.startsWith(query)) return 1
  if (candidate.standing?.toLowerCase().startsWith(query)) return 1
  if (candidate.feature?.toLowerCase().startsWith(query)) return 2
  if (candidate.title.toLowerCase().startsWith(query)) return 2
  return 3
}

const matchesQuery = (candidate: ReferenceCandidate, query: string) => {
  if (!query) return true
  if (String(candidate.id).startsWith(query)) return true
  if (/^\d+$/.test(query)) return false
  return [candidate.title, candidate.feature ?? '', candidate.standing ?? '']
    .join(' ')
    .toLowerCase()
    .includes(query)
}

export function rankReferenceCandidates(
  candidates: readonly ReferenceCandidate[],
  rawQuery: string,
  currentId?: ConversationId,
  limit = 12,
): ReferenceCandidate[] {
  const query = rawQuery.trim().toLowerCase()
  const filtered = candidates.filter((candidate) => {
    if (candidate.id === currentId && (!query || !String(candidate.id).startsWith(query)))
      return false
    return matchesQuery(candidate, query)
  })
  return filtered
    .toSorted((a, b) => {
      if (a.working !== b.working) return a.working ? -1 : 1
      const scoreDiff = matchScore(a, query) - matchScore(b, query)
      if (scoreDiff !== 0) return scoreDiff
      const tierDiff = tierOf(a) - tierOf(b)
      if (tierDiff !== 0) return tierDiff
      return b.latestAt - a.latestAt || b.id - a.id
    })
    .slice(0, limit)
}

export function isReferenceClick(
  event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  mac: boolean,
) {
  if (event.button !== 0 || event.altKey || event.shiftKey) return false
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}
