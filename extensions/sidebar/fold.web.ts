export type Group = 'working' | 'waiting' | 'failed' | 'done'

export type FoldLine =
  | { kind: 'row'; id: number; depth: number; fold?: { count: number; open: boolean } }
  | { kind: 'group'; group: Group; count: number; open: boolean }

const mostPressingFirst: readonly { group: Group; openByDefault: boolean }[] = [
  { group: 'working', openByDefault: true },
  { group: 'waiting', openByDefault: true },
  { group: 'failed', openByDefault: false },
  { group: 'done', openByDefault: false },
]

export const groupKey = (group: Group) => `group:${group}`

export function foldLines(
  root: number,
  children: (id: number) => readonly number[] | undefined,
  stateOf: (id: number) => Group | undefined,
  opened: ReadonlySet<string>,
): FoldLine[] {
  const rank = new Map(mostPressingFirst.map(({ group }, index) => [group, index]))
  const states = new Map<number, Group | undefined>()
  const own = (id: number) => {
    if (!states.has(id)) states.set(id, stateOf(id))
    return states.get(id)
  }
  const memo = new Map<number, Group>()
  const groupOf = (id: number): Group => {
    let known = memo.get(id)
    if (known === undefined) {
      known = (children(id) ?? []).reduce<Group>(
        (most, child) => {
          const group = groupOf(child)
          return rank.get(group)! < rank.get(most)! ? group : most
        },
        own(id) ?? 'done',
      )
      memo.set(id, known)
    }
    return known
  }
  const isStill = (id: number): boolean => own(id) === 'done' && (children(id) ?? []).every(isStill)
  const size = (id: number): number =>
    (children(id) ?? []).reduce((sum, child) => sum + 1 + size(child), 0)
  const lines: FoldLine[] = []
  const walk = (ids: readonly number[], depth: number) => {
    for (const child of ids) {
      const count = size(child)
      const fold =
        count > 0 && isStill(child) ? { count, open: opened.has(String(child)) } : undefined
      lines.push({ kind: 'row', id: child, depth, fold })
      if (!fold || fold.open) walk(children(child) ?? [], depth + 1)
    }
  }
  const top = children(root) ?? []
  for (const { group, openByDefault } of mostPressingFirst) {
    const members = top.filter((id) => groupOf(id) === group)
    if (members.length === 0) continue
    const flipped = opened.has(groupKey(group))
    const open = openByDefault !== flipped
    lines.push({ kind: 'group', group, count: members.length, open })
    if (open) walk(members, 1)
  }
  return lines
}
