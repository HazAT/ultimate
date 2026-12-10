import { expect, it } from 'vitest'
import { compareSemver, isMajorBump, parseSemver, pickLatestReleaseTag } from '../clone.ts'

it('parses semver versions and detects only true major bumps', () => {
  expect(parseSemver('2.0.0')).toEqual({ major: 2, minor: 0, patch: 0 })
  expect(parseSemver('v2.1.3-alpha.1')).toEqual({
    major: 2,
    minor: 1,
    patch: 3,
    prerelease: 'alpha.1',
  })
  expect(parseSemver('not-a-version')).toBeUndefined()

  expect(isMajorBump('2.0.0-alpha.0', '2.0.0')).toBe(false)
  expect(isMajorBump('2.0.0', '2.1.0')).toBe(false)
  expect(isMajorBump('2.1.0', '3.0.0')).toBe(true)
  expect(isMajorBump(undefined, '2.0.0')).toBe(false)
})

it('picks the highest numeric vX.Y.Z release tag and ignores prereleases and non-semver tags', () => {
  expect(
    pickLatestReleaseTag([
      'v2.9.0',
      'v2.10.0',
      'v3.0.0-alpha.0',
      'v2.11.0-rc.1',
      'v2',
      'release-3',
      'v1.99.9',
    ]),
  ).toBe('v2.10.0')
  expect(pickLatestReleaseTag(['v2.0.0-alpha.0', 'v2'])).toBeUndefined()
  expect(compareSemver(parseSemver('2.10.0')!, parseSemver('2.9.0')!)).toBeGreaterThan(0)
})
