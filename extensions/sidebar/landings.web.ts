import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { compareUrl } from '../../lib/compare.shared.ts'
import type { EventRecord } from '../../shared/events.ts'
import type { LandedData } from '../workspaces/refs.ts'

export type Landing = {
  sha: string
  base: string
  commits: number
  feature?: string
  title?: string
  from: ConversationId
  entry: EntryId
  at: number
  compare?: string
}

export type LandingGroup = { label: string; feature?: string; landings: Landing[] }

export function landingsOf(
  events: readonly EventRecord<LandedData>[],
  github: string | null | undefined,
): Landing[] {
  return events.map(({ data, at }) => ({
    sha: data.sha,
    base: data.base,
    commits: data.commitCount,
    ...(data.feature ? { feature: data.feature } : {}),
    ...(data.title ? { title: data.title } : {}),
    from: data.conversationId,
    entry: data.at,
    at: Date.parse(at),
    ...(github ? { compare: compareUrl(github, data.base, data.sha) } : {}),
  }))
}

export function groupLandings(landings: readonly Landing[]): LandingGroup[] {
  const groups = new Map<string, LandingGroup>()
  for (const landing of landings) {
    const label = landing.feature ?? landing.title ?? landing.sha.slice(0, 7)
    const group = groups.get(label)
    if (group) group.landings.push(landing)
    else groups.set(label, { label, feature: landing.feature, landings: [landing] })
  }
  return [...groups.values()]
}

export function groupRange(landings: readonly Landing[]) {
  const oldest = landings.at(-1)
  const rangeContainsOnlyThisFeature = landings.every(
    (landing, index) => index === 0 || landings[index - 1].base === landing.sha,
  )
  return rangeContainsOnlyThisFeature && oldest ? `${oldest.base}...${landings[0].sha}` : undefined
}
