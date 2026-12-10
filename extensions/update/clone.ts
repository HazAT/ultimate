import { stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { Git } from '../../lib/fast-forward.ts'
import { defaultRemote, fetchOrigin, standing } from '../../lib/fast-forward.ts'
import { readJson, writeJson } from '../../lib/json-file.ts'
import { meansNone } from '../../lib/errors.shared.ts'
import { corePath, packagePath } from '../../lib/layers.ts'
import { acquireLock } from '../../lib/lock.ts'
import type { Channel, Layers, MigrationInfo, UpdateState } from './refs.ts'

export const FETCH_EVERY = 60 * 60_000
export const MIGRATION_GUIDE_CAP = 24_000

export type Semver = { major: number; minor: number; patch: number; prerelease?: string }

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
const RELEASE_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/

export function parseSemver(text: string | undefined): Semver | undefined {
  const m = text && SEMVER_RE.exec(text.trim())
  if (!m) return undefined
  return { major: +m[1], minor: +m[2], patch: +m[3], ...(m[4] ? { prerelease: m[4] } : {}) }
}

export const compareSemver = (a: Semver, b: Semver) =>
  a.major - b.major || a.minor - b.minor || a.patch - b.patch

export function isMajorBump(from: string | undefined, to: string | undefined) {
  const a = parseSemver(from)
  const b = parseSemver(to)
  return a !== undefined && b !== undefined && b.major > a.major
}

export function pickLatestReleaseTag(tags: readonly string[]): string | undefined {
  let best: { tag: string; semver: Semver } | undefined
  for (const raw of tags) {
    const tag = raw.trim()
    const semver = RELEASE_TAG_RE.test(tag) ? parseSemver(tag) : undefined
    if (semver && (!best || compareSemver(semver, best.semver) > 0)) best = { tag, semver }
  }
  return best?.tag
}

export async function latestReleaseTag(git: Git, originDefault: string) {
  const tag = pickLatestReleaseTag(
    (await git('tag', '--merged', originDefault, '-l', 'v*')).split('\n'),
  )
  return tag ? { tag, commit: await git('rev-parse', `refs/tags/${tag}^{commit}`) } : undefined
}

const validVersion = (value: unknown) =>
  typeof value === 'string' && parseSemver(value) ? value.trim() : undefined

export const readVersion = async (root: string) =>
  validVersion(
    (await readJson<{ version?: unknown }>(join(root, 'package.json'), {}).catch(meansNone))
      ?.version,
  )

export async function versionAtRef(git: Git, ref: string) {
  const raw = await git('show', `${ref}:package.json`).catch(meansNone)
  if (!raw) return undefined
  try {
    return validVersion((JSON.parse(raw) as { version?: unknown }).version)
  } catch (error) {
    return meansNone(error)
  }
}

export async function migrationsInRange(
  git: Git,
  target: string,
  fromVersion: string | undefined,
  toVersion: string | undefined,
): Promise<MigrationInfo | undefined> {
  const files = (
    await git('diff', '--name-only', '--diff-filter=A', `HEAD...${target}`, '--', 'migrations/')
  )
    .split('\n')
    .map((line) => line.trim())
    .filter((file) => file.endsWith('.md') && file !== 'migrations/README.md')
    .toSorted()
  const majorBump = isMajorBump(fromVersion, toVersion)
  return files.length || majorBump
    ? { files, ...(majorBump ? { majorBump: true as const } : {}) }
    : undefined
}

export async function readMigrationGuides(
  git: Git,
  target: string,
  files: readonly string[],
  cap = MIGRATION_GUIDE_CAP,
) {
  const guides: { path: string; body: string }[] = []
  let remaining = cap
  let truncated = false
  for (const path of files) {
    if (remaining <= 0) {
      truncated = true
      break
    }
    const raw = await git('show', `${target}:${path}`)
    const body = raw.length > remaining ? raw.slice(0, remaining) : raw
    guides.push({ path, body })
    remaining -= body.length
    if (raw.length > body.length) {
      truncated = true
      break
    }
  }
  return { guides, truncated }
}

const aheadOf = async (git: Git, ref: string) =>
  Number((await git('rev-list', '--left-right', '--count', `HEAD...${ref}`)).split(/\s+/)[0] ?? 0)

export type ChannelTarget =
  | { kind: 'ref'; ref: string; label: string; latestTag?: string; targetTag?: string }
  | { kind: 'waiting-for-release'; latestTag: string; originDefault: string }
  | { kind: 'no-releases'; originDefault: string }

export async function resolveChannelTarget(
  git: Git,
  originDefault: string,
  channel: Channel,
  devCheckout = false,
): Promise<ChannelTarget> {
  const latest = await latestReleaseTag(git, originDefault)
  const tagField = latest ? { latestTag: latest.tag } : {}
  if (devCheckout || channel === 'nightly')
    return { kind: 'ref', ref: originDefault, label: originDefault, ...tagField }
  if (!latest) return { kind: 'no-releases', originDefault }
  if ((await aheadOf(git, originDefault)) > 0)
    return { kind: 'ref', ref: originDefault, label: originDefault, latestTag: latest.tag }
  if ((await aheadOf(git, latest.commit)) > 0)
    return { kind: 'waiting-for-release', latestTag: latest.tag, originDefault }
  return {
    kind: 'ref',
    ref: latest.commit,
    label: latest.tag,
    latestTag: latest.tag,
    targetTag: latest.tag,
  }
}

export function layersOf(repositoryRelativePaths: string[]): Layers {
  const layers = { core: false, bin: false, lockfile: false, live: false }
  for (const file of repositoryRelativePaths)
    if (corePath(file)) layers.core = true
    else if (file.startsWith('bin/')) layers.bin = true
    else if (packagePath(file)) layers.lockfile = true
    else layers.live = true
  return layers
}

export async function gitPath(git: Git, root: string, name: string) {
  const path = await git('rev-parse', '--git-path', name)
  return isAbsolute(path) ? path : join(root, path)
}

export async function fetchedAt(git: Git, root: string) {
  return stat(await gitPath(git, root, 'FETCH_HEAD')).then(
    (info) => info.mtimeMs,
    () => undefined,
  )
}

export async function fetchIfDue(git: Git, root: string, now: number, force = false) {
  const cloneFetchMtimeMs = await fetchedAt(git, root)
  const cloneFetchStillFresh =
    !force && cloneFetchMtimeMs !== undefined && now - cloneFetchMtimeMs < FETCH_EVERY
  if (cloneFetchStillFresh) return undefined
  return fetchOrigin(git).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
}

export async function withLock<T>(
  cloneWideLockFile: string,
  work: () => Promise<T>,
  waitMs = 0,
): Promise<T | undefined> {
  let heldCloneLock: Awaited<ReturnType<typeof acquireLock>>
  try {
    heldCloneLock = await acquireLock(cloneWideLockFile, { pid: process.pid }, waitMs)
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Ultimate core already owns'))
      return undefined
    throw error
  }
  try {
    return await work()
  } finally {
    await heldCloneLock.close()
  }
}

export type CloneState = Omit<
  UpdateState,
  'root' | 'summary' | 'merge' | 'error' | 'compare' | 'install' | 'restart' | 'updated' | 'preview'
> & { head: string; remoteHead?: string; diverged?: true }

export async function cloneState(
  git: Git,
  root: string,
  options: { channel?: Channel; devCheckout?: boolean } = {},
): Promise<CloneState> {
  const channel = options.channel ?? 'stable'
  const devCheckout = options.devCheckout === true
  const [head, at, version, origin] = await Promise.all([
    git('rev-parse', 'HEAD'),
    fetchedAt(git, root),
    readVersion(root),
    defaultRemote(git),
  ])
  const resolved = await resolveChannelTarget(git, origin.remote, channel, devCheckout)
  const state =
    resolved.kind === 'ref'
      ? await standing(git, resolved.ref, resolved.label)
      : await standing(git)
  const onWrongBranch = Boolean(state.refused?.startsWith('The checkout is on '))
  const behind = resolved.kind === 'ref' ? state.behind : 0
  const refused =
    resolved.kind === 'ref' ? state.refused : state.diverged ? undefined : state.refused
  const diverged = resolved.kind === 'ref' ? state.diverged : undefined
  const result = {
    head,
    branch: state.branch,
    ...(version ? { version } : {}),
    channel,
    ...(devCheckout ? { devCheckout: true as const } : {}),
    ...('latestTag' in resolved && resolved.latestTag ? { latestTag: resolved.latestTag } : {}),
    ...(resolved.kind === 'ref' && resolved.targetTag ? { targetTag: resolved.targetTag } : {}),
    ...(resolved.kind === 'waiting-for-release' && !onWrongBranch
      ? { waitingForRelease: true as const }
      : {}),
    ...(resolved.kind === 'no-releases' && !onWrongBranch ? { noReleases: true as const } : {}),
    behind,
    ahead: state.ahead,
    commits: [] as UpdateState['commits'],
    ...(refused ? { refused } : {}),
    ...(diverged ? { diverged } : {}),
    ...(at !== undefined ? { fetchedAt: at } : {}),
  }
  if (!behind) return result
  const range = `HEAD..${state.remote}`
  const [log, files, remoteHead] = await Promise.all([
    git('log', '-5', '--format=%h%x09%s', range),
    git('diff', '--name-only', 'HEAD', state.remote),
    git('rev-parse', state.remote),
  ])
  const targetVersion = await versionAtRef(git, remoteHead)
  const migration = await migrationsInRange(git, remoteHead, version, targetVersion)
  return {
    ...result,
    remoteHead,
    ...(targetVersion ? { targetVersion } : {}),
    ...(migration ? { migration } : {}),
    commits: log
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, ...subject] = line.split('\t')
        return { sha, subject: subject.join('\t') }
      }),
    layers: layersOf(files.split('\n').filter(Boolean)),
  }
}

export const SUMMARY_INPUT_CAP = 12_000

export const SUMMARY_COMMITS = 200

export const updateMessages = (git: Git, range: string) =>
  git('log', `--max-count=${SUMMARY_COMMITS}`, '--format=%s%n%n%b', range)

export const SUMMARY_SYSTEM = `You summarize an update to Ultimate, a coding agent app, for its user.
You get the commit messages of the update, newest first. Answer with 2 to 4 lines, one per notable change, most
useful first, each under 90 characters, in plain language about what the user gets ("Review surface: comment on diff
lines and send them to an agent"). Group small fixes into one line. No bullets, numbering, commit hashes or preamble.`

export function summaryLines(text: string) {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 4)
}

export async function summaryFor(
  file: string,
  range: string,
  commitMessages: () => Promise<string>,
  askWhenNotPolling?: (input: string) => Promise<string | undefined>,
): Promise<string[] | undefined> {
  const cached = await readJson<{ range?: string; lines?: string[] }>(file, {})
  if (cached.range === range) return cached.lines?.length ? cached.lines : undefined
  if (!askWhenNotPolling) return undefined
  const text = await askWhenNotPolling((await commitMessages()).slice(0, SUMMARY_INPUT_CAP)).catch(
    meansNone,
  )
  const attemptedSummaryLines = text === undefined ? [] : summaryLines(text)
  await writeJson(file, { range, lines: attemptedSummaryLines })
  return attemptedSummaryLines.length ? attemptedSummaryLines : undefined
}
