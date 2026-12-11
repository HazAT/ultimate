import type { Harness } from '@earendil-works/pi-durable'
import { activeTasks } from '../lib/active-tasks.ts'
import { inProcess, settled } from '../lib/errors.shared.ts'
import { deadline } from '../lib/timers.shared.ts'
import type { ActiveTask, ConversationSummary, DrainingInfo } from '../shared/protocol.ts'

export const DEFAULT_DRAIN_TIMEOUT_MS = 90_000
export const DRAIN_TIMED_OUT = 'Restart drain timed out.'
export const SWAP_IN_PROGRESS = 'A core swap is already in progress.'
export const RESTART_ABORTED = 'Restart aborted.'

export interface DrainOptions {
  timeoutMs?: number
  reason?: string
  excludeTaskId?: number
  onTimeout?: 'abort' | 'force'
}

export interface RestartOptions {
  drain?: boolean | DrainOptions
  force?: boolean
  signal?: AbortSignal
}

type Approved = (generation: number) => Promise<void>
type Outcome = 'aborted' | 'timed-out' | 'drained' | 'forced'

type Entry = {
  info: DrainingInfo
  visible: boolean
  approvedRan: boolean
  joiners: Approved[]
  force: () => void
  done: Promise<string>
}

const sameTasks = (previous: ActiveTask[], tasks: ActiveTask[]) =>
  previous.length === tasks.length &&
  tasks.every((task, index) => {
    const other = previous[index]
    return (
      task.task === other.task &&
      task.conversationId === other.conversationId &&
      task.title === other.title &&
      task.what === other.what &&
      task.startedAt === other.startedAt
    )
  })

export function createDrainer({
  harness,
  conversations,
  canSwap,
  swap,
  hold,
  release,
  onChange,
}: {
  harness: () => Harness | undefined
  conversations: () => readonly Pick<ConversationSummary, 'id' | 'label' | 'title'>[]
  canSwap: () => boolean
  swap: (approved: Approved) => Promise<string>
  hold: (reason: string) => void
  release: (reason: string) => void
  onChange?: () => void
}) {
  let active: Entry | undefined

  function waitForTasks(
    opened: Harness,
    entry: Entry,
    options: DrainOptions,
    signal?: AbortSignal,
  ) {
    const result = Promise.withResolvers<Outcome>()
    let checking = false
    let dirty = false
    let finished = false
    const cleanup = () => {
      finished = true
      observation.detach()
      cancel()
      signal?.removeEventListener('abort', abort)
    }
    const finish = (outcome: Outcome) => {
      if (finished) return
      cleanup()
      result.resolve(outcome)
    }
    const abort = () => finish('aborted')
    const check = async () => {
      try {
        do {
          if (finished) return
          dirty = false
          const tasks = await activeTasks(opened, conversations(), options)
          if (finished) return
          if (dirty) continue
          if (tasks.length === 0) return finish('drained')
          if (!entry.visible || !sameTasks(entry.info.tasks, tasks)) {
            entry.visible = true
            entry.info = { ...entry.info, tasks }
            onChange?.()
          }
        } while (dirty)
      } catch (error) {
        if (finished) return
        cleanup()
        result.reject(error)
      } finally {
        checking = false
      }
    }
    const recheck = () => {
      if (finished) return
      dirty = true
      if (checking) return
      checking = true
      inProcess('restart drain progress belongs to this process', Promise.resolve().then(check))
    }
    const observation = opened.observeCommits({
      advance: (publication) => {
        if (publication.changes.some((change) => change.type === 'task')) recheck()
      },
      end: abort,
    })
    const cancel = deadline(options.timeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS, () =>
      finish(options.onTimeout === 'abort' ? 'timed-out' : 'forced'),
    )
    entry.force = () => finish('forced')
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    else recheck()
    return result.promise
  }

  const hide = (entry: Entry) => {
    if (!entry.visible) return
    entry.visible = false
    entry.info = { ...entry.info, tasks: [] }
    onChange?.()
  }

  return {
    current: () => (active?.visible ? active.info : undefined),
    async restart(this: void, approved: Approved, options?: RestartOptions): Promise<string> {
      const force = options?.force === true
      let drain = force ? false : (options?.drain ?? true)
      if (active) {
        if (!force || active.approvedRan) return SWAP_IN_PROGRESS
        active.joiners.push(approved)
        active.force()
        return active.done
      }
      if (!canSwap()) return 'Restart requires pnpm start (the supervisor).'
      if (options?.signal?.aborted) return RESTART_ABORTED
      const drainOptions = typeof drain === 'object' ? drain : {}
      const run = async () => {
        try {
          const opened = harness()
          if (drain && opened) {
            const outcome = await waitForTasks(opened, entry, drainOptions, options?.signal)
            if (outcome === 'aborted') return RESTART_ABORTED
            if (outcome === 'timed-out') return DRAIN_TIMED_OUT
          }
          hide(entry)
          return await swap(async (generation) => {
            entry.approvedRan = true
            await approved(generation)
            for (const joiner of entry.joiners) await settled(joiner(generation))
          })
        } finally {
          if (active === entry) active = undefined
          try {
            hide(entry)
          } finally {
            release('drain')
          }
        }
      }
      const entry: Entry = {
        info: {
          since: Date.now(),
          ...(drainOptions.reason ? { reason: drainOptions.reason } : {}),
          tasks: [],
        },
        visible: false,
        approvedRan: false,
        joiners: [],
        force: () => {
          drain = false
        },
        done: Promise.resolve().then(run),
      }
      active = entry
      hold('drain')
      return entry.done
    },
  }
}
