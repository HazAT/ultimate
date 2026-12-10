import { expect, it } from 'vitest'
import { compareVersion, parseVersion, pickLatestReleaseTag } from '../clone.ts'

it('parses npm-valid CalVer versions and rejects leading zeros or malformed strings', () => {
  expect(parseVersion('2026.12.0')).toEqual({ major: 2026, minor: 12, patch: 0 })
  expect(parseVersion('v2027.1.3-alpha.1')).toEqual({
    major: 2027,
    minor: 1,
    patch: 3,
    prerelease: 'alpha.1',
  })
  expect(parseVersion('2027.01.0')).toBeUndefined()
  expect(parseVersion('not-a-version')).toBeUndefined()
})

it('picks the highest numeric CalVer release tag and ignores prereleases, leading zeros, and non-version tags', () => {
  expect(
    pickLatestReleaseTag([
      'v2026.9.0',
      'v2026.12.2',
      'v2026.12.10',
      'v2027.1.0-rc.1',
      'v2027.01.0',
      'v2',
      'release-3',
    ]),
  ).toBe('v2026.12.10')
  expect(pickLatestReleaseTag(['v2026.12.0-alpha.0', 'v2027.01.0', 'v2'])).toBeUndefined()
  expect(compareVersion(parseVersion('2027.1.0')!, parseVersion('2026.12.10')!)).toBeGreaterThan(0)
})
