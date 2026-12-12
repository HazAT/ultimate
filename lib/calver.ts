export type Version = { major: number; minor: number; patch: number; prerelease?: string }

const VERSION_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

export const RELEASE_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export const RELEASE_TAG_RE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function parseVersion(text: string | undefined): Version | undefined {
  const match = text && VERSION_RE.exec(text.trim())
  if (!match) return undefined
  return {
    major: +match[1],
    minor: +match[2],
    patch: +match[3],
    ...(match[4] ? { prerelease: match[4] } : {}),
  }
}

export const compareVersion = (a: Version, b: Version) =>
  a.major - b.major || a.minor - b.minor || a.patch - b.patch

export function pickLatestReleaseTag(tags: readonly string[]): string | undefined {
  let best: { tag: string; version: Version } | undefined
  for (const raw of tags) {
    const tag = raw.trim()
    const version = RELEASE_TAG_RE.test(tag) ? parseVersion(tag) : undefined
    if (version && (!best || compareVersion(version, best.version) > 0)) best = { tag, version }
  }
  return best?.tag
}

export function nextCalVer(latestTag: string | undefined, now = new Date()): string {
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth() + 1
  if (!latestTag) return `${year}.${month}.0`
  const latest = RELEASE_TAG_RE.test(latestTag) ? parseVersion(latestTag) : undefined
  if (!latest)
    throw new Error(
      `Invalid release tag ${latestTag}; expected vYYYY.M.PATCH with no leading zeros`,
    )
  if (year < latest.major || (year === latest.major && month < latest.minor))
    throw new Error(
      `UTC date ${year}.${month} is earlier than latest release ${latestTag}; check your clock or pass --version YYYY.M.PATCH`,
    )
  if (year === latest.major && month === latest.minor) return `${year}.${month}.${latest.patch + 1}`
  return `${year}.${month}.0`
}
