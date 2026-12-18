import type { DiffFile } from './refs.ts'

export type Section = {
  label: 'Code' | 'Tests' | 'Markdown'
  files: DiffFile[]
  additions: number
  deletions: number
}

export const totalsOf = (files: readonly { additions: number; deletions: number }[]) =>
  files.reduce(
    (sum, file) => ({
      additions: sum.additions + file.additions,
      deletions: sum.deletions + file.deletions,
    }),
    { additions: 0, deletions: 0 },
  )

const labelOf = (path: string): Section['label'] => {
  if (/\.(md|mdx|markdown)$/i.test(path)) return 'Markdown'
  if (/(^|\/)(test|tests|__tests__|e2e)\/|\.(test|spec)\.[^/]+$/i.test(path)) return 'Tests'
  return 'Code'
}

export function sectionsOf(files: readonly DiffFile[]): Section[] {
  return (['Code', 'Tests', 'Markdown'] as const).flatMap((label) => {
    const mine = files.filter((file) => labelOf(file.path) === label)
    return mine.length ? [{ label, files: mine, ...totalsOf(mine) }] : []
  })
}
