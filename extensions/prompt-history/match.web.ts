const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean)

export function search<T extends { text: string }>(items: readonly T[], query: string): T[] {
  const words = wordsOf(query)
  if (!words.length) return [...items]
  return items.filter((item) => {
    const text = item.text.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export const HIGHLIGHT_MAX = 10_000

export function ranges(text: string, query: string, max = HIGHLIGHT_MAX): [number, number][] {
  if (text.length > max) return []
  const lower = text.toLowerCase()
  const found: [number, number][] = []
  for (const word of wordsOf(query)) {
    let at = lower.indexOf(word)
    while (at !== -1) {
      found.push([at, at + word.length])
      at = lower.indexOf(word, at + word.length)
    }
  }
  found.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const range of found) {
    const last = merged.at(-1)
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([range[0], range[1]])
  }
  return merged
}

export function dayKey(at: number) {
  const date = new Date(at)
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

export function dayLabel(at: number, now = Date.now()) {
  const start = (time: number) => new Date(time).setHours(0, 0, 0, 0)
  const days = Math.round((start(now) - start(at)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return new Date(at).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
}
