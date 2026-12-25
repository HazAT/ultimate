import type { JsonObject } from '@earendil-works/pi-durable'
import { exec as execWithClosedInput } from '../../lib/exec.ts'

type Seconds = number
export type SetupCommand = { command: string; timeout?: Seconds }

export const defaultSetupTimeoutSeconds: Seconds = 120

const parseSetupCommand = (value: unknown): SetupCommand | undefined => {
  if (typeof value === 'string') return { command: value }
  if (!value || typeof value !== 'object') return undefined
  const { command, timeout } = value as { command?: unknown; timeout?: unknown }
  if (typeof command !== 'string') return undefined
  if (timeout === undefined) return { command }
  return typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0
    ? { command, timeout }
    : undefined
}

export function setupCommands(settings: JsonObject): SetupCommand[] {
  const entries =
    (settings as { isolates?: { worktree?: { setup?: unknown } } }).isolates?.worktree?.setup ?? []
  const commands = Array.isArray(entries) ? entries.map(parseSetupCommand) : undefined
  if (!commands?.every(Boolean))
    throw new Error(
      'isolates.worktree.setup must be an array of commands; each entry is a command string or { "command", "timeout" } with timeout in seconds',
    )
  return commands as SetupCommand[]
}

export async function setup(
  source: string,
  path: string,
  settings: JsonObject,
  signal: AbortSignal,
) {
  for (const { command, timeout = defaultSetupTimeoutSeconds } of setupCommands(settings)) {
    signal.throwIfAborted()
    try {
      await execWithClosedInput('sh', ['-c', command], {
        cwd: path,
        env: { ...process.env, ULTIMATE_SOURCE: source },
        signal,
        timeout: timeout * 1000,
        killSignal: 'SIGKILL',
        maxBuffer: 1024 * 1024,
      })
    } catch (error) {
      const output = error as Error & { stdout?: string; stderr?: string }
      throw new Error(
        `Worktree setup failed: ${command}\n${`${output.stdout ?? ''}${output.stderr ?? ''}${output.message}`.slice(-4000)}`,
        { cause: error },
      )
    }
  }
}
