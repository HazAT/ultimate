import { spawn } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import {
  compareVersion,
  nextCalVer,
  parseVersion,
  pickLatestReleaseTag,
  RELEASE_VERSION_RE,
} from '../lib/calver.ts'
import { ignoring, isExitCode, meansNone } from '../lib/errors.shared.ts'
import { exec } from '../lib/exec.ts'
import { defaultRemote, fetchOrigin } from '../lib/fast-forward.ts'
import type { Git } from '../lib/fast-forward.ts'
import { writeJson } from '../lib/json-file.ts'

export const MAX_RELEASE_NOTES_COMMITS = 50

const GITHUB_REMOTE_RE =
  /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/]+@)?github\.com(?:-[\w-]+)?[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/*$/i

export type ReleaseCommit = {
  sha: string
  short: string
  subject: string
}

export type ReleasePlan = {
  root: string
  branch: string
  originDefault: string
  head: string
  currentVersion?: string
  latestTag?: string
  latestCommit?: string
  version: string
  tag: string
  needsVersionCommit: boolean
  commits: ReleaseCommit[]
  totalCommits: number
  migrations: string[]
  warnings: string[]
  repo?: string
  notes: string
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function githubOwnerRepo(remote: string): string | undefined {
  const match = GITHUB_REMOTE_RE.exec(remote.trim())
  return match ? `${match[1]}/${match[2]}` : undefined
}

export function gitIn(root: string): Git {
  return async (...args) => {
    try {
      const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
      return (await exec('git', args, { cwd: root, env, timeout: 120_000 })).stdout.trim()
    } catch (error) {
      const { code, stderr = '' } = error as { code?: string | number; stderr?: string }
      throw Object.assign(
        new Error(`git ${args[0]} failed: ${stderr.trim() || errorText(error)}`, { cause: error }),
        { code },
      )
    }
  }
}

export function resolveVersion(
  latestTag: string | undefined,
  override: string | undefined,
  now = new Date(),
): string {
  if (!override) return nextCalVer(latestTag, now)
  const normalized = override.trim().replace(/^v/, '')
  if (!RELEASE_VERSION_RE.test(normalized))
    throw new Error(`Invalid --version "${override}"; expected YYYY.M.PATCH with no leading zeros`)
  if (latestTag) {
    const next = parseVersion(normalized)!
    const latest = parseVersion(latestTag)!
    if (compareVersion(next, latest) <= 0)
      throw new Error(
        `--version ${normalized} must be newer than latest release ${latestTag} (extensions/update selects the highest tag)`,
      )
  }
  return normalized
}

export function migrationWarnings(migrations: readonly string[], version: string): string[] {
  return migrations
    .filter((file) => !basename(file).startsWith(`${version}-`))
    .map(
      (file) =>
        `${file} does not start with ${version}- (extensions/update detects migrations by git diff, so it is not auto-renamed)`,
    )
}

export function formatReleaseNotes(options: {
  tag: string
  latestTag?: string
  repo?: string
  commits: readonly ReleaseCommit[]
  totalCommits: number
  migrations: readonly string[]
  extraNotes?: string
}): string {
  const sections: string[] = []
  const extra = options.extraNotes?.trim()
  if (extra) sections.push(extra)
  if (options.migrations.length) {
    const links = options.migrations.map((file) =>
      options.repo
        ? `[\`${file}\`](https://github.com/${options.repo}/blob/${options.tag}/${file})`
        : `\`${file}\``,
    )
    const label = options.migrations.length === 1 ? 'Migration guide' : 'Migration guides'
    sections.push(
      [
        '> [!IMPORTANT]',
        `> **${label} included:** ${links.join(', ')}`,
        '> Updating from Ultimate automatically pauses and hands this upgrade to **@ultimate**.',
      ].join('\n'),
    )
  }
  if (options.commits.length) {
    const lines = options.commits.map((commit) => `- ${commit.subject} (${commit.short})`)
    const remaining = options.totalCommits - options.commits.length
    if (remaining > 0)
      lines.push(
        `- … and ${remaining} ${options.latestTag ? 'more' : 'earlier'} ${remaining === 1 ? 'commit' : 'commits'}`,
      )
    sections.push(['## Changes', '', ...lines].join('\n'))
  }
  if (options.latestTag && options.repo)
    sections.push(
      `**Full Changelog**: https://github.com/${options.repo}/compare/${options.latestTag}...${options.tag}`,
    )
  return sections.join('\n\n')
}

async function readPackageJson(root: string): Promise<Record<string, unknown>> {
  const pkgPath = join(root, 'package.json')
  const parsed = JSON.parse(await readFile(pkgPath, 'utf8')) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error(`${pkgPath} must be a JSON object`)
  return parsed as Record<string, unknown>
}

function parseLogLines(output: string): ReleaseCommit[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, short, ...subject] = line.split('\t')
      return { sha, short, subject: subject.join('\t') }
    })
}

async function commitsForRelease(
  runGit: Git,
  latestCommit: string | undefined,
): Promise<{ commits: ReleaseCommit[]; totalCommits: number }> {
  const range = latestCommit ? `${latestCommit}..HEAD` : 'HEAD'
  const fetchCap = MAX_RELEASE_NOTES_COMMITS + 20
  const [nonMergeCountRaw, nonMergeLog] = await Promise.all([
    runGit('rev-list', '--count', '--no-merges', range),
    runGit('log', '--no-merges', `--max-count=${fetchCap}`, '--format=%H%x09%h%x09%s', range),
  ])
  const parsedNonMerge = parseLogLines(nonMergeLog)
  const filteredNonMerge = parsedNonMerge.filter(
    (commit) => !commit.subject.startsWith('release: v'),
  )
  if (filteredNonMerge.length) {
    const skipped = parsedNonMerge.length - filteredNonMerge.length
    const totalCommits = Math.max(filteredNonMerge.length, Number(nonMergeCountRaw) - skipped)
    return {
      commits: filteredNonMerge.slice(0, MAX_RELEASE_NOTES_COMMITS),
      totalCommits,
    }
  }
  const [allCountRaw, allLog] = await Promise.all([
    runGit('rev-list', '--count', range),
    runGit('log', `--max-count=${MAX_RELEASE_NOTES_COMMITS}`, '--format=%H%x09%h%x09%s', range),
  ])
  const commits = parseLogLines(allLog)
  return { commits, totalCommits: Math.max(commits.length, Number(allCountRaw)) }
}

async function migrationsForRelease(
  runGit: Git,
  latestCommit: string | undefined,
): Promise<string[]> {
  const output = latestCommit
    ? await runGit(
        'diff',
        '--name-only',
        '--diff-filter=A',
        `${latestCommit}..HEAD`,
        '--',
        'migrations/',
      )
    : await runGit('ls-files', '--', 'migrations/')
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((file) => file.endsWith('.md') && file !== 'migrations/README.md')
    .toSorted()
}

export async function planRelease(
  dir: string,
  options: { version?: string; notes?: string; now?: Date } = {},
): Promise<ReleasePlan> {
  const root = await realpath(await gitIn(dir)('rev-parse', '--show-toplevel'))
  const runGit = gitIn(root)
  if (await runGit('status', '--porcelain'))
    throw new Error('Working tree is not clean; commit or remove changes before releasing')
  await fetchOrigin(runGit)
  const { remote: originDefault, branch } = await defaultRemote(runGit)
  const current = await runGit('symbolic-ref', '--quiet', '--short', 'HEAD').catch(
    ignoring(isExitCode(1)),
  )
  if (current !== branch)
    throw new Error(
      `Releases run only from the default branch (${branch}), not ${current || 'a detached HEAD'}`,
    )
  const [ahead = 0, behind = 0] = (
    await runGit('rev-list', '--left-right', '--count', `HEAD...${originDefault}`)
  )
    .split(/\s+/)
    .map(Number)
  if (behind > 0)
    throw new Error(
      `${branch} is ${behind} ${behind === 1 ? 'commit' : 'commits'} behind ${originDefault}; pull before releasing`,
    )
  if (ahead > 0)
    throw new Error(
      `${branch} has ${ahead} unpushed ${ahead === 1 ? 'commit' : 'commits'} ahead of ${originDefault}; push or land them before releasing`,
    )
  const head = await runGit('rev-parse', 'HEAD')
  const remoteTags = new Set(
    (await runGit('ls-remote', '--tags', 'origin'))
      .split('\n')
      .filter(Boolean)
      .map((line) =>
        line
          .split('\t')[1]
          ?.replace(/^refs\/tags\//, '')
          .replace(/\^\{\}$/, ''),
      )
      .filter((name): name is string => Boolean(name)),
  )
  const mergedPublishedTags = (await runGit('tag', '--merged', originDefault, '-l', 'v*'))
    .split('\n')
    .map((line) => line.trim())
    .filter((name) => Boolean(name) && remoteTags.has(name))
  const latestTag = pickLatestReleaseTag(mergedPublishedTags)
  const latestCommit = latestTag
    ? await runGit('rev-parse', `refs/tags/${latestTag}^{commit}`)
    : undefined
  if (latestCommit && latestCommit === head)
    throw new Error(`Nothing new to release: HEAD is already tagged ${latestTag}`)
  const version = resolveVersion(latestTag, options.version, options.now)
  const tag = `v${version}`
  if (remoteTags.has(tag))
    throw new Error(
      `Tag ${tag} already exists on origin; refusing to overwrite a published release`,
    )
  if (
    await runGit('rev-parse', '--verify', '--quiet', `refs/tags/${tag}`).catch(
      ignoring(isExitCode(1)),
    )
  )
    throw new Error(`Tag ${tag} already exists locally; refusing to re-tag`)
  const pkg = await readPackageJson(root)
  const currentVersion = typeof pkg.version === 'string' ? pkg.version.trim() : undefined
  const remoteUrl = await runGit('remote', 'get-url', 'origin').catch(meansNone)
  const repo = remoteUrl ? githubOwnerRepo(remoteUrl) : undefined
  const [{ commits, totalCommits }, migrations] = await Promise.all([
    commitsForRelease(runGit, latestCommit),
    migrationsForRelease(runGit, latestCommit),
  ])
  const warnings = migrationWarnings(migrations, version)
  const notes = formatReleaseNotes({
    tag,
    latestTag,
    repo,
    commits,
    totalCommits,
    migrations,
    extraNotes: options.notes,
  })
  return {
    root,
    branch,
    originDefault,
    head,
    currentVersion,
    latestTag,
    latestCommit,
    version,
    tag,
    needsVersionCommit: currentVersion !== version,
    commits,
    totalCommits,
    migrations,
    warnings,
    repo,
    notes,
  }
}

function runPnpmCheck(root: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', ['check'], { cwd: root, stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', (code, signal) => {
      if (code === 0) resolve()
      else
        reject(
          new Error(
            `pnpm check failed (${signal ? `signal ${signal}` : `exit ${code ?? 'unknown'}`}); fix check errors before releasing`,
          ),
        )
    })
  })
}

export async function applyRelease(
  plan: ReleasePlan,
  options: { runChecks?: (root: string) => Promise<void> } = {},
): Promise<{ tag: string; commit: string; committed: boolean }> {
  const runGit = gitIn(plan.root)
  await (options.runChecks ?? runPnpmCheck)(plan.root)
  if (await runGit('status', '--porcelain'))
    throw new Error('Working tree changed during checks; aborting release')
  let wrotePackageJson = false
  let committed = false
  let tagged = false
  try {
    if (plan.needsVersionCommit) {
      const pkg = await readPackageJson(plan.root)
      await writeJson(join(plan.root, 'package.json'), { ...pkg, version: plan.version })
      wrotePackageJson = true
      await runGit('add', 'package.json')
      await runGit('commit', '-m', `release: ${plan.tag}`)
      committed = true
    }
    const commit = await runGit('rev-parse', 'HEAD')
    await runGit('tag', '-a', '--cleanup=verbatim', plan.tag, '-m', plan.notes)
    tagged = true
    await runGit(
      'push',
      '--atomic',
      'origin',
      `refs/heads/${plan.branch}:refs/heads/${plan.branch}`,
      `refs/tags/${plan.tag}`,
    )
    return { tag: plan.tag, commit, committed }
  } catch (error) {
    const rollbackErrors: string[] = []
    if (tagged)
      await runGit('tag', '-d', plan.tag).catch((rollbackError: unknown) =>
        rollbackErrors.push(`delete tag ${plan.tag}: ${errorText(rollbackError)}`),
      )
    if (committed)
      await runGit('reset', '--hard', plan.head).catch((rollbackError: unknown) =>
        rollbackErrors.push(`reset ${plan.branch} to ${plan.head}: ${errorText(rollbackError)}`),
      )
    else if (wrotePackageJson)
      await runGit('checkout', '--', 'package.json').catch((rollbackError: unknown) =>
        rollbackErrors.push(`restore package.json: ${errorText(rollbackError)}`),
      )
    if (rollbackErrors.length)
      throw new Error(
        `${errorText(error)}\nRollback also failed (${rollbackErrors.join('; ')}); inspect git status and tags manually.`,
        { cause: error },
      )
    throw error
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      'dry-run': { type: 'boolean' },
      yes: { type: 'boolean' },
      version: { type: 'string' },
      notes: { type: 'string' },
    },
    allowPositionals: true,
  })
  if (positionals.length)
    throw new Error(
      'Usage: pnpm release [--dry-run] [--yes] [--version YYYY.M.PATCH] [--notes "..."]',
    )
  const root = process.env.INIT_CWD ?? process.cwd()
  const plan = await planRelease(root, { version: values.version, notes: values.notes })
  const versionLine = plan.needsVersionCommit
    ? `${plan.currentVersion ?? '(none)'} -> ${plan.version} (updates package.json)`
    : `${plan.version} (package.json already matches; no bump commit)`
  console.log(`Release ${plan.tag}`)
  console.log(`  branch     ${plan.branch} @ ${plan.head.slice(0, 7)}`)
  console.log(`  previous   ${plan.latestTag ?? '(initial release)'}`)
  console.log(`  version    ${versionLine}`)
  console.log(`  commits    ${plan.totalCommits}`)
  if (plan.migrations.length) console.log(`  migrations ${plan.migrations.join(', ')}`)
  if (plan.warnings.length) {
    console.log('\nWarnings:')
    for (const warning of plan.warnings) console.log(`  ! ${warning}`)
  }
  console.log('\nRelease notes:\n')
  console.log(plan.notes)
  if (values['dry-run']) {
    console.log('\nDry run — nothing committed, tagged, or pushed (pnpm check runs on release).')
    return
  }
  if (!values.yes) {
    if (!process.stdin.isTTY)
      throw new Error(
        'Refusing to release non-interactively without --yes; run in a terminal or pass --yes after explicit user approval',
      )
    const prompt = createInterface({ input: process.stdin, output: process.stdout })
    const answer = await prompt.question(
      `\nRun pnpm check and push ${plan.tag} to origin/${plan.branch}? [y/N] `,
    )
    prompt.close()
    if (!/^y(es)?$/i.test(answer.trim())) return console.log('Nothing changed.')
  }
  const result = await applyRelease(plan)
  console.log(`\nPushed ${result.tag} (${result.commit.slice(0, 7)}) to origin/${plan.branch}.`)
  if (plan.repo)
    console.log(
      `GitHub Actions will create the release at https://github.com/${plan.repo}/releases/tag/${result.tag}`,
    )
}

if (import.meta.main)
  await main().catch((error: unknown) => {
    console.error(errorText(error))
    process.exit(1)
  })
