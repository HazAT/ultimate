#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MIN_NODE_MAJOR = 26
const MIN_GIT_MAJOR = 2
const MIN_GIT_MINOR = 54
const DEFAULT_REPO = 'https://github.com/HazAT/ultimate.git'
const APP_BRANCH = 'durable'
const RELEASE_TAG_RE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP']

const NPX_ENV_EXACT = new Set([
  'INIT_CWD',
  'npm_command',
  'npm_execpath',
  'npm_node_execpath',
  'npm_config_cache',
  'npm_config_global_prefix',
  'npm_config_init_module',
  'npm_config_local_prefix',
  'npm_config_node_gyp',
  'npm_config_npm_version',
  'npm_config_prefix',
  'npm_config_user_agent',
])

export const USAGE = `Usage: ultimate [dir] [--port N] [--no-open]

Starts Ultimate for the project in dir (default: the current directory), or opens a window of it when it already runs.
On first run, clones Ultimate into ~/.ultimate/clone at the latest release tag.

  --port N       serve on port N (default: ULTIMATE_PORT, the project's settings port, or the first free from 4747)
  --no-open      do not open a window (also ULTIMATE_NO_OPEN=1)
  --nightly      first run only: track the app's branch (durable, or origin's default branch) instead of release tags
  --ref <ref>    first run only: check out a specific branch, tag, or commit
  -v, --version  print Ultimate and CLI versions
  -h, --help     print this help

Environment:
  ULTIMATE_CLONE  override the Ultimate clone directory (default: ~/.ultimate/clone)
  ULTIMATE_REPO   override the Git repository URL to clone`

export function checkPlatform(platform = process.platform) {
  if (platform === 'win32')
    throw new Error(
      'Ultimate supports Linux and macOS (native Windows is not supported). Run Ultimate inside WSL (https://learn.microsoft.com/windows/wsl) instead.',
    )
}

export function checkNodeVersion(version = process.versions.node) {
  const major = Number(String(version).split('.')[0])
  if (!Number.isFinite(major) || major < MIN_NODE_MAJOR)
    throw new Error(
      `Ultimate requires Node ${MIN_NODE_MAJOR} or newer (found v${version}). Install Node ${MIN_NODE_MAJOR} (https://nodejs.org, mise, nvm, or fnm) and re-run.`,
    )
}

export function parseGitVersion(output) {
  const match = /git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(String(output))
  return match
    ? { major: Number(match[1]), minor: Number(match[2]), raw: `${match[1]}.${match[2]}` }
    : undefined
}

export function pickLatestReleaseTag(tags) {
  let best
  for (const raw of tags) {
    const tag = raw.trim()
    const match = RELEASE_TAG_RE.exec(tag)
    if (!match) continue
    const version = [Number(match[1]), Number(match[2]), Number(match[3])]
    const newer =
      !best ||
      (version[0] - best.version[0] ||
        version[1] - best.version[1] ||
        version[2] - best.version[2]) > 0
    if (newer) best = { tag, version }
  }
  return best?.tag
}

export function parseCliArgs(argv) {
  let help = false
  let version = false
  let nightly = false
  let ref
  const forwardArgs = []
  const takeRef = (value) => {
    if (!value || value.startsWith('-'))
      throw new Error('Option --ref requires a branch, tag, or commit argument.')
    ref = value
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      forwardArgs.push(...argv.slice(i))
      break
    }
    if (arg === '-h' || arg === '--help') help = true
    else if (arg === '-v' || arg === '--version') version = true
    else if (arg === '--nightly') nightly = true
    else if (arg === '--ref') takeRef(argv[++i])
    else if (arg.startsWith('--ref=')) takeRef(arg.slice('--ref='.length))
    else forwardArgs.push(arg)
  }
  if (nightly && ref) throw new Error('Choose either --nightly or --ref, not both.')
  return { help, version, nightly, ref, forwardArgs }
}

export function sanitizePnpmEnv(env = process.env) {
  const clean = {}
  for (const [key, value] of Object.entries(env)) {
    if (
      value === undefined ||
      NPX_ENV_EXACT.has(key) ||
      key.startsWith('npm_lifecycle_') ||
      key.startsWith('npm_package_')
    )
      continue
    clean[key] = value
  }
  return clean
}

const expandHome = (path, home) =>
  path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path

const isPlainObject = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function readTextIfPresent(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return undefined
    throw error
  }
}

function readPackageVersion(dir) {
  const raw = readTextIfPresent(join(dir, 'package.json'))
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw)
    return typeof parsed?.version === 'string' && parsed.version.trim()
      ? parsed.version.trim()
      : undefined
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
}

export function persistNightlyChannel(userHome, stderr = process.stderr) {
  const settingsDir = join(userHome, '.ultimate')
  const settingsPath = join(settingsDir, 'settings.json')
  const existing = readTextIfPresent(settingsPath)
  let settings = {}
  if (existing !== undefined) {
    try {
      const parsed = JSON.parse(existing)
      if (!isPlainObject(parsed)) {
        stderr.write(
          `Warning: could not update ${settingsPath} (expected a JSON object); switch to nightly in Settings → Update.\n`,
        )
        return false
      }
      settings = parsed
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      stderr.write(
        `Warning: could not update ${settingsPath} (${detail}); switch to nightly in Settings → Update.\n`,
      )
      return false
    }
  }
  if (settings.update !== undefined && !isPlainObject(settings.update)) return false
  if (settings.update?.channel !== undefined) return false
  const next = { ...settings, update: { ...settings.update, channel: 'nightly' } }
  mkdirSync(settingsDir, { recursive: true })
  const tempPath = `${settingsPath}.${process.pid}.tmp`
  try {
    writeFileSync(tempPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    renameSync(tempPath, settingsPath)
  } finally {
    if (existsSync(tempPath)) rmSync(tempPath, { force: true })
  }
  return true
}

function installOwed(cloneDir) {
  const wanted = readTextIfPresent(join(cloneDir, 'pnpm-lock.yaml'))
  return (
    wanted !== undefined &&
    wanted !== readTextIfPresent(join(cloneDir, 'node_modules', '.pnpm', 'lock.yaml'))
  )
}

function checkGit(env, stderr) {
  const result = spawnSync('git', ['--version'], { encoding: 'utf8', env })
  if (result.error || result.status !== 0)
    throw new Error(
      'git is required to install Ultimate. Install Git 2.54 or newer (https://git-scm.com) and re-run.',
    )
  const version = parseGitVersion(result.stdout)
  if (
    version &&
    (version.major < MIN_GIT_MAJOR ||
      (version.major === MIN_GIT_MAJOR && version.minor < MIN_GIT_MINOR))
  )
    stderr.write(
      `Warning: Git ${version.raw} found; Git ${MIN_GIT_MAJOR}.${MIN_GIT_MINOR} or newer is recommended for commit attribution.\n`,
    )
}

function checkPnpm(env) {
  const result = spawnSync('pnpm', ['--version'], { encoding: 'utf8', env })
  if (result.error || result.status !== 0)
    throw new Error(
      "pnpm is required to install Ultimate's dependencies. Install pnpm (npm install -g pnpm, brew install pnpm, or https://pnpm.io/installation) and re-run.",
    )
}

function runSubprocess(command, args, options) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, options)
    const forwarders = SIGNALS.map((signal) => {
      const listener = () => {
        if (child.exitCode === null && child.signalCode === null) child.kill(signal)
      }
      process.on(signal, listener)
      return [signal, listener]
    })
    const detach = () => {
      for (const [signal, listener] of forwarders) process.off(signal, listener)
    }
    child.on('error', (error) => {
      detach()
      rejectPromise(error)
    })
    child.on('exit', (code, signal) => {
      detach()
      resolvePromise({ code, signal })
    })
  })
}

async function bootstrapClone({ cloneDir, repoUrl, nightly, ref, env, stderr }) {
  if (repoUrl.startsWith('-')) throw new Error(`Invalid repository URL: ${repoUrl}`)
  const parentDir = dirname(cloneDir)
  mkdirSync(parentDir, { recursive: true })
  const stagingDir = join(parentDir, `.clone-tmp-${process.pid}-${Date.now()}`)
  const gitEnv = { ...env, GIT_TERMINAL_PROMPT: '0' }
  const gitCapture = (...args) =>
    spawnSync('git', args, { cwd: stagingDir, encoding: 'utf8', env: gitEnv })
  const gitOk = (...args) => gitCapture(...args).status === 0
  const gitMust = (...args) => {
    const result = gitCapture(...args)
    if (result.error) throw result.error
    if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || '').trim()
      throw new Error(`git ${args[0]} failed${detail ? `: ${detail}` : ` (exit ${result.status})`}`)
    }
    return result.stdout.trim()
  }
  const checkoutBranch = (branch, target, upstream) => {
    gitMust('checkout', '-q', '-B', branch, target)
    gitMust('branch', '--set-upstream-to', upstream, branch)
  }
  const findAppBranch = () => {
    if (gitOk('rev-parse', '--verify', '--quiet', `refs/remotes/origin/${APP_BRANCH}^{commit}`))
      gitMust('remote', 'set-head', 'origin', APP_BRANCH)
    let head = gitCapture('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD')
    if (head.status !== 0) {
      gitCapture('remote', 'set-head', 'origin', '--auto')
      head = gitCapture('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD')
    }
    const remote = head.status === 0 ? head.stdout.trim() : ''
    return remote ? { remote, branch: remote.replace(/^origin\//, '') } : undefined
  }

  let moved = false
  try {
    stderr.write(`Cloning Ultimate into ${cloneDir}...\n`)
    const cloned = await runSubprocess(
      'git',
      ['clone', '--no-checkout', '--', repoUrl, stagingDir],
      { env: gitEnv, stdio: ['ignore', 'inherit', 'inherit'] },
    )
    if (cloned.signal) return { interrupted: cloned.signal }
    if (cloned.code !== 0)
      throw new Error(`git clone failed (exit ${cloned.code}). Check network access and re-run.`)

    const clonedBranch = gitCapture('symbolic-ref', '--quiet', '--short', 'HEAD').stdout.trim()
    const origin = findAppBranch()
    if (ref) {
      if (gitOk('rev-parse', '--verify', '--quiet', `refs/remotes/origin/${ref}^{commit}`)) {
        checkoutBranch(ref, `refs/remotes/origin/${ref}`, `origin/${ref}`)
      } else if (gitOk('rev-parse', '--verify', '--quiet', `refs/tags/${ref}^{commit}`)) {
        const tagCommit = `refs/tags/${ref}^{commit}`
        if (origin && gitOk('merge-base', '--is-ancestor', tagCommit, origin.remote))
          checkoutBranch(origin.branch, tagCommit, origin.remote)
        else gitMust('checkout', '-q', '--detach', tagCommit)
      } else if (gitOk('rev-parse', '--verify', '--quiet', `${ref}^{commit}`)) {
        gitMust('checkout', '-q', '--detach', `${ref}^{commit}`)
      } else {
        throw new Error(
          `Ref "${ref}" was not found in ${repoUrl}. Check the branch, tag, or commit SHA and re-run.`,
        )
      }
      stderr.write(`Checked out ${ref}.\n`)
    } else {
      if (!origin)
        throw new Error(
          `Repository ${repoUrl} has no default branch (origin/HEAD). Pass --ref <branch> or check the repository.`,
        )
      if (nightly) {
        checkoutBranch(origin.branch, origin.remote, origin.remote)
        stderr.write(`Checked out ${origin.branch} (nightly).\n`)
      } else {
        const latestTag = pickLatestReleaseTag(
          gitMust('tag', '--merged', origin.remote, '-l', 'v*').split('\n'),
        )
        if (latestTag) {
          checkoutBranch(origin.branch, `refs/tags/${latestTag}^{commit}`, origin.remote)
          stderr.write(`Checked out ${latestTag}.\n`)
        } else {
          stderr.write(
            `No stable vYYYY.M.PATCH release tag found on ${origin.remote} yet; checking out ${origin.branch} instead.\n`,
          )
          checkoutBranch(origin.branch, origin.remote, origin.remote)
        }
      }
    }

    if (!existsSync(join(stagingDir, 'bin', 'ultimate.ts')))
      throw new Error(
        `${ref ? `Ref "${ref}"` : origin.remote} in ${repoUrl} is not the Ultimate app (missing bin/ultimate.ts), so nothing was installed. ${ref ? 'Leave out --ref for the latest release, or pass' : 'Pass --ref with'} a branch, tag, or commit of the app.`,
      )
    const checkedOut = gitCapture('symbolic-ref', '--quiet', '--short', 'HEAD').stdout.trim()
    if (clonedBranch && origin && clonedBranch !== origin.branch && clonedBranch !== checkedOut)
      gitMust('branch', '-q', '-D', clonedBranch)

    try {
      renameSync(stagingDir, cloneDir)
      moved = true
    } catch (error) {
      if (existsSync(cloneDir))
        throw new Error(
          `${cloneDir} was created while bootstrapping; re-run \`npx ultimate@1\` to use the installed checkout.`,
          { cause: error },
        )
      throw error
    }
    return { interrupted: undefined }
  } finally {
    if (!moved && existsSync(stagingDir)) rmSync(stagingDir, { recursive: true, force: true })
  }
}

export async function runCli(
  argv = process.argv.slice(2),
  {
    env = process.env,
    platform = process.platform,
    nodeVersion = process.versions.node,
    home = env.HOME || homedir(),
    stdout = process.stdout,
    stderr = process.stderr,
    execPath = process.execPath,
  } = {},
) {
  const parsed = parseCliArgs(argv)
  const cloneDir = resolve(
    env.ULTIMATE_CLONE ? expandHome(env.ULTIMATE_CLONE, home) : join(home, '.ultimate', 'clone'),
  )
  const userHome = env.ULTIMATE_USER_HOME ? resolve(expandHome(env.ULTIMATE_USER_HOME, home)) : home

  if (parsed.help) {
    stdout.write(`${USAGE}\n`)
    return { code: 0, signal: null }
  }

  if (parsed.version) {
    const cliVersion = readPackageVersion(dirname(fileURLToPath(import.meta.url))) ?? 'unknown'
    const cloneVersion = readPackageVersion(cloneDir)
    if (cloneVersion)
      stdout.write(`ultimate ${cloneVersion} (clone: ${cloneDir}, cli: ${cliVersion})\n`)
    else if (existsSync(join(cloneDir, 'bin', 'ultimate.ts')))
      stdout.write(`ultimate (clone: ${cloneDir}, cli: ${cliVersion})\n`)
    else
      stdout.write(
        `ultimate cli ${cliVersion} (not installed yet; run \`npx ultimate@1\` to bootstrap ${cloneDir})\n`,
      )
    return { code: 0, signal: null }
  }

  checkPlatform(platform)
  checkNodeVersion(nodeVersion)

  const pnpmEnv = sanitizePnpmEnv(env)
  let pnpmChecked = false
  const ensurePnpm = () => {
    if (pnpmChecked) return
    checkPnpm(pnpmEnv)
    pnpmChecked = true
  }

  if (existsSync(cloneDir)) {
    if (parsed.nightly || parsed.ref)
      throw new Error(
        `${cloneDir} already exists; --nightly and --ref only apply during initial setup. Switch channels in Settings → Update, or set ULTIMATE_CLONE to a fresh directory.`,
      )
  } else {
    checkGit(env, stderr)
    ensurePnpm()
    const boot = await bootstrapClone({
      cloneDir,
      repoUrl: env.ULTIMATE_REPO || DEFAULT_REPO,
      nightly: parsed.nightly,
      ref: parsed.ref,
      env,
      stderr,
    })
    if (boot.interrupted) return { code: null, signal: boot.interrupted }
    if (parsed.nightly) persistNightlyChannel(userHome, stderr)
  }

  if (!existsSync(join(cloneDir, 'bin', 'ultimate.ts')))
    throw new Error(
      `${cloneDir} exists but is not an Ultimate checkout (missing bin/ultimate.ts). Move or remove it, or set ULTIMATE_CLONE to another path.`,
    )

  if (installOwed(cloneDir)) {
    ensurePnpm()
    stderr.write(`Installing dependencies in ${cloneDir}...\n`)
    const installed = await runSubprocess('pnpm', ['install', '--frozen-lockfile'], {
      cwd: cloneDir,
      env: pnpmEnv,
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    if (installed.signal) return { code: null, signal: installed.signal }
    if (installed.code !== 0)
      throw new Error(
        `pnpm install --frozen-lockfile failed (exit ${installed.code}). Fix the error above and re-run \`npx ultimate@1\`.`,
      )
  }

  return runSubprocess(execPath, [join(cloneDir, 'bin', 'ultimate.ts'), ...parsed.forwardArgs], {
    env,
    stdio: 'inherit',
  })
}

function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch (error) {
    if (error && error.code === 'ENOENT') return false
    throw error
  }
}

if (isMain()) {
  try {
    const result = await runCli()
    if (result.signal) process.kill(process.pid, result.signal)
    process.exit(result.code ?? 1)
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
