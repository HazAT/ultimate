import { expect, it } from 'vitest'
import { parseGitStatus } from '../server/system.ts'

it('parses porcelain v2 status for normal, detached, unborn, clean and dirty repos', () => {
  expect(
    parseGitStatus(
      [
        '# branch.oid 23d4330a84604c3fbdb0bb58b0fb0d5d1d9741e4',
        '# branch.head main',
        '# branch.upstream origin/main',
        '# branch.ab +0 -0',
        '',
      ].join('\n'),
    ),
  ).toEqual({ branch: 'main', sha: '23d4330', dirty: false })

  expect(
    parseGitStatus(
      [
        '# branch.oid 23d4330a84604c3fbdb0bb58b0fb0d5d1d9741e4',
        '# branch.head feature/work',
        '1 .M N... 100644 100644 100644 1111111111111111111111111111111111111111 1111111111111111111111111111111111111111 server/system.ts',
        '',
      ].join('\n'),
    ),
  ).toEqual({ branch: 'feature/work', sha: '23d4330', dirty: true })

  expect(
    parseGitStatus(
      [
        '# branch.oid 23d4330a84604c3fbdb0bb58b0fb0d5d1d9741e4',
        '# branch.head main',
        '? untracked.txt',
        '',
      ].join('\n'),
    ),
  ).toEqual({ branch: 'main', sha: '23d4330', dirty: true })

  expect(
    parseGitStatus(
      [
        '# branch.oid 23d4330a84604c3fbdb0bb58b0fb0d5d1d9741e4',
        '# branch.head (detached)',
        '',
      ].join('\n'),
    ),
  ).toEqual({ branch: '', sha: '23d4330', dirty: false })

  expect(parseGitStatus(['# branch.oid (initial)', '# branch.head main', ''].join('\n'))).toEqual({
    branch: 'main',
    sha: '',
    dirty: false,
  })

  expect(
    parseGitStatus(['# branch.oid (initial)', '# branch.head main', '? README.md', ''].join('\n')),
  ).toEqual({ branch: 'main', sha: '', dirty: true })

  expect(parseGitStatus('')).toEqual({ branch: '', sha: '', dirty: false })
})
