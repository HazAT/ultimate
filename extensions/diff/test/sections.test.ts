import { expect, it } from 'vitest'
import type { DiffFile } from '../refs.ts'
import { sectionsOf, totalsOf } from '../sections.shared.ts'

const file = (path: string, additions: number, deletions: number, extra: Partial<DiffFile> = {}) =>
  ({
    path,
    status: 'modified',
    additions,
    deletions,
    ...extra,
  }) satisfies DiffFile

it('splits a mixed diff into Code, Tests and Markdown that add up to the whole', () => {
  const files = [
    file('extensions/open/README.md', 5, 0, { status: 'added' }),
    file('extensions/open/link.solid.tsx', 53, 0),
    file('extensions/open/test/web/link.test.solid.tsx', 72, 0),
    file('web/src/sdk/hooks.ts', 3, 2),
    file('docs/old.markdown', 0, 9, { status: 'deleted' }),
    file('src/__tests__/a.ts', 1, 1, {
      status: 'renamed',
      oldPath: 'src/a.spec.ts',
    }),
    file('assets/logo.png', 0, 0, { binary: true }),
    file('lib/contest/run.ts', 2, 2),
  ]
  const sections = sectionsOf(files)
  expect(
    sections.map((section) => ({
      label: section.label,
      paths: section.files.map((each) => each.path),
      additions: section.additions,
      deletions: section.deletions,
    })),
  ).toEqual([
    {
      label: 'Code',
      paths: [
        'extensions/open/link.solid.tsx',
        'web/src/sdk/hooks.ts',
        'assets/logo.png',
        'lib/contest/run.ts',
      ],
      additions: 58,
      deletions: 4,
    },
    {
      label: 'Tests',
      paths: ['extensions/open/test/web/link.test.solid.tsx', 'src/__tests__/a.ts'],
      additions: 73,
      deletions: 1,
    },
    {
      label: 'Markdown',
      paths: ['extensions/open/README.md', 'docs/old.markdown'],
      additions: 5,
      deletions: 9,
    },
  ])
  expect(sections.flatMap((section) => section.files)).toHaveLength(files.length)
  expect(totalsOf(sections)).toEqual(totalsOf(files))
})

it('leaves out empty sections', () => {
  expect(sectionsOf([file('a.ts', 1, 0)]).map((section) => section.label)).toEqual(['Code'])
  expect(sectionsOf([])).toEqual([])
})
