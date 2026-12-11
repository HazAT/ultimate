import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { constants, existsSync } from 'node:fs'
import { mkdir, open, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  ignoring,
  isMissing,
  isNoProcess,
  retriedLater,
  sqliteCode,
} from '../../lib/errors.shared.ts'
import { exec } from '../../lib/exec.ts'
import { alive, readOwner } from '../../lib/lock.ts'
import { identify } from '../../lib/process-group.ts'
import { projectHome } from '../../lib/project-paths.ts'
import { pace } from '../../lib/timers.shared.ts'
import type { InstanceDriverService, InstanceStartOptions, InstanceStopOptions } from './api.ts'

const isolatedEnv = [
  'ULTIMATE_HOME',
  'ULTIMATE_PROJECT',
  'ULTIMATE_PORT',
  'ULTIMATE_SUPERVISED',
  'ULTIMATE_GENERATION',
  'ULTIMATE_PUBLIC_URL',
  'ULTIMATE_PREVIOUS_BUILD',
  'ULTIMATE_INSTANCE_OWNER',
  'NODE_ENV',
]

export function supervisorEnv(extra?: Record<string, string>) {
  const env = { ...process.env, ...extra }
  for (const key of isolatedEnv) delete env[key]
  return env
}

async function supervisorReady(url: string, root: string, signal?: AbortSignal) {
  const probeSignal = AbortSignal.timeout(750)
  const response = await fetch(`${url}/api/events`, {
    headers: { Origin: url },
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, probeSignal]) : probeSignal,
  })
  if (
    response.status !== 200 ||
    !response.headers.get('content-type')?.startsWith('text/event-stream')
  ) {
    await response.body?.cancel()
    return undefined
  }
  const reader = response.body?.getReader()
  if (!reader) return undefined
  const decoder = new TextDecoder()
  let pending = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return undefined
      pending += decoder.decode(value, { stream: true })
      let end: number
      while ((end = pending.indexOf('\n\n')) !== -1) {
        const event = pending.slice(0, end)
        pending = pending.slice(end + 2)
        const prefix = 'event: system\ndata: '
        if (event.startsWith(prefix)) {
          const system = JSON.parse(event.slice(prefix.length)) as {
            project?: { root?: string }
            process?: { pid?: number }
          }
          return system?.project?.root === root ? { url, corePid: system.process?.pid } : undefined
        }
      }
      if (pending.length > 1024 * 1024) return undefined
    }
  } finally {
    await reader.cancel().catch(ignoring(() => probeSignal.aborted || signal?.aborted === true))
  }
}

export async function waitReady(
  { home, projectRoot }: Pick<InstanceStartOptions, 'home' | 'projectRoot'>,
  { signal, supervisor }: { signal?: AbortSignal; supervisor?: number } = {},
) {
  const end = Date.now() + 30_000
  const errorFile = join(home, 'launch.err')
  const checkSupervisor = async () => {
    if (supervisor === undefined || alive(supervisor)) return
    const error = await readFile(errorFile, 'utf8').catch(ignoring(isMissing))
    throw new Error(
      `Ultimate exited while starting ${projectRoot}: ${error?.trim() || `see ${join(home, 'supervisor.log')}`}`,
    )
  }
  while (Date.now() < end) {
    signal?.throwIfAborted()
    await checkSupervisor()
    const owner = await readOwner(join(home, 'ultimate.lock'))
    if (
      owner?.project === projectRoot &&
      owner.port &&
      alive(owner.pid) &&
      (supervisor === undefined || owner.pid === supervisor)
    ) {
      const ready = await supervisorReady(
        `http://127.0.0.1:${owner.port}`,
        projectRoot,
        signal,
      ).catch(retriedLater)
      await checkSupervisor()
      if (ready && alive(owner.pid)) return ready
    }
    await pace(100, signal)
  }
  throw new Error(
    `Ultimate did not become ready for ${projectRoot}; see ${join(home, 'supervisor.log')} and ${errorFile}`,
  )
}

export function requireDetachedHome({ home, projectRoot, env }: InstanceStartOptions) {
  if (home !== projectHome(projectRoot, env?.HOME || homedir()))
    throw new Error(
      `The detached driver cannot start ${projectRoot} with the non-default state directory ${home}; use a custom driver or start it from its original terminal`,
    )
}

async function startDetached(options: InstanceStartOptions) {
  requireDetachedHome(options)
  const { projectRoot, ultimateRoot, home, port, env } = options
  await mkdir(home, { recursive: true })
  const errorFile = await open(
    join(home, 'launch.err'),
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    0o600,
  )
  let pid: number
  try {
    const child = spawn(
      process.execPath,
      [
        join(ultimateRoot, 'bin', 'ultimate.ts'),
        projectRoot,
        '--no-open',
        ...(port === undefined ? [] : ['--port', String(port)]),
      ],
      {
        cwd: projectRoot,
        env: supervisorEnv(env),
        detached: true,
        stdio: ['ignore', 'ignore', errorFile.fd],
      },
    )
    await once(child, 'spawn')
    child.unref()
    pid = child.pid!
  } finally {
    await errorFile.close()
  }
  await waitReady(options, { supervisor: pid })
}

function lockHeld(dbPath: string) {
  if (!existsSync(dbPath)) return false
  using db = new DatabaseSync(dbPath)
  db.exec('PRAGMA busy_timeout = 0')
  try {
    db.exec('BEGIN EXCLUSIVE')
    db.exec('ROLLBACK')
    return false
  } catch (error) {
    if (sqliteCode(error) === 5) return true
    throw error
  }
}

async function isSupervisor(pid: number) {
  if (process.platform === 'linux') {
    const command = await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(ignoring(isMissing))
    if (!command) return false
    const [executable, script] = command.split('\0')
    return (
      /^node(?:js)?$/.test(basename(executable)) && /(?:^|\/)bin\/ultimate\.ts$/.test(script ?? '')
    )
  }
  if (process.platform === 'darwin') {
    const { stdout } = await exec('ps', ['-ww', '-o', 'args=', '-p', String(pid)])
    return /^(?:[^\s]+\/)?node(?:js)?\s+(?:[^\s]+\/)?bin\/ultimate\.ts(?:\s|$)/.test(stdout.trim())
  }
  return false
}

async function stopDetached({ home, projectRoot, pid }: InstanceStopOptions) {
  const path = join(home, 'ultimate.lock')
  const owner = await readOwner(path)
  const refusal = () =>
    new Error(
      `Cannot verify the Ultimate supervisor for ${projectRoot}; stop it from the terminal that launched it`,
    )
  if (
    !owner ||
    owner.pid <= 1 ||
    owner.project !== projectRoot ||
    (pid !== undefined && owner.pid !== pid)
  )
    throw refusal()
  const start = identify(owner.pid)
  if (!start || !(await isSupervisor(owner.pid))) throw refusal()
  const current = await readOwner(path)
  if (
    current?.pid !== owner.pid ||
    current.project !== projectRoot ||
    !lockHeld(path + '.db') ||
    identify(owner.pid) !== start
  )
    throw refusal()
  try {
    process.kill(owner.pid, 'SIGTERM')
  } catch (error) {
    if (!isNoProcess(error)) throw error
  }
  const end = Date.now() + 15_000
  while (alive(owner.pid)) {
    if (Date.now() >= end)
      throw new Error(
        `Ultimate supervisor ${owner.pid} did not exit; see ${join(home, 'supervisor.log')}`,
      )
    await pace(100)
  }
}

export const detachedDriver: InstanceDriverService = {
  name: 'detached',
  start: startDetached,
  stop: stopDetached,
}
