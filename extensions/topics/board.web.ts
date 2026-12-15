import type { Topic, TopicsState } from './refs.ts'

const WEEK = 7 * 24 * 60 * 60_000

export type KindGroup = { kind: string; topics: Topic[] }
export type Board = { week: KindGroup[]; earlier: KindGroup[]; archived: Topic[]; total: number }

const byKind = (kinds: readonly string[], topics: readonly Topic[]) => {
  const order = [...kinds, ...topics.map((topic) => topic.kind).filter((k) => !kinds.includes(k))]
  return [...new Set(order)].flatMap((kind) => {
    const list = topics.filter((topic) => topic.kind === kind)
    return list.length ? [{ kind, topics: list }] : []
  })
}

export function boardOf(state: TopicsState | null | undefined, now: number): Board {
  const all = Object.values(state?.topics ?? {}).toSorted(
    (a, b) => b.movedAt - a.movedAt || a.id.localeCompare(b.id),
  )
  const live = all.filter((topic) => !topic.archived)
  const kinds = state?.kinds ?? []
  return {
    week: byKind(
      kinds,
      live.filter((topic) => movedThisWeek(topic, now)),
    ),
    earlier: byKind(
      kinds,
      live.filter((topic) => !movedThisWeek(topic, now)),
    ),
    archived: all.filter((topic) => topic.archived),
    total: all.length,
  }
}

export const movedThisWeek = (topic: Topic, now: number) => now - topic.movedAt < WEEK

export const previousKind = (topic: Topic) => topic.kindHistory.at(-1)?.kind
