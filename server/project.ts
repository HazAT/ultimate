import { basename, join } from 'node:path'
import { readFile, readdir, realpath, writeFile, rename } from 'node:fs/promises'
import type { ConversationSummary } from '../shared/protocol.ts'
import { alive, readOwner } from '../lib/lock.ts'
import { debounce } from '../lib/timers.shared.ts'
import { ignoring, isMissing, rebuiltOnOpen, meansNone, settled } from '../lib/errors.shared.ts'
import { readSettings, userSettingsPath } from '../lib/settings.ts'

export type ProjectConversation = Pick<
  ConversationSummary,
  'id' | 'title' | 'label' | 'cwd' | 'inputAt' | 'answerAt'
>
export interface ProjectInfo {
  root?: string
  name: string
  home: string
  openedAt?: number
  current: boolean
  running?: { pid: number; url: string }
  conversations: ProjectConversation[]
}

export async function writeProject(home: string, root: string, name: string) {
  await atomicJson(join(home, 'project.json'), JSON.stringify({ root, name, openedAt: Date.now() }))
}
export async function atomicJson(path: string, value: string) {
  const temporary = `${path}.${process.pid}.tmp`
  await writeFile(temporary, value + '\n')
  await rename(temporary, path)
}
async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return undefined
  }
}
export async function projects(userHome: string, currentHome: string): Promise<ProjectInfo[]> {
  const directory = join(userHome, '.ultimate/projects')
  const entries =
    (await readdir(directory, { withFileTypes: true }).catch(ignoring(isMissing))) ?? []
  const homes = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(directory, entry.name))
  const real = await Promise.all(homes.map((home) => realpath(home)))
  const here = homes[real.indexOf(await realpath(currentHome))] ?? currentHome
  if (!homes.includes(here)) homes.push(here)
  const listed = await Promise.all(
    homes.toSorted().map(async (home) => {
      const project = await readJson<{ root: string; name: string; openedAt: number }>(
        join(home, 'project.json'),
      )
      const lock = await readOwner(join(home, 'ultimate.lock')).catch(meansNone)
      return {
        ...project,
        name: project?.name ?? basename(home),
        home,
        current: home === here,
        ...(lock?.port && alive(lock.pid)
          ? { running: { pid: lock.pid, url: `http://127.0.0.1:${lock.port}` } }
          : {}),
        conversations:
          (await readJson<ProjectConversation[]>(join(home, 'conversations.json'))) ?? [],
      }
    }),
  )
  const order = await projectOrder(userHome)
  const rank = (project: ProjectInfo) => {
    const index = order.indexOf(project.name)
    return index === -1 ? order.length : index
  }
  return listed.toSorted((a, b) => rank(a) - rank(b))
}

async function projectOrder(userHome: string) {
  const reportedInvalidSettingsMeanUnset = () => ({}) as Record<string, unknown>
  const settings = await readSettings(userSettingsPath(userHome)).catch(
    reportedInvalidSettingsMeanUnset,
  )
  const order = (settings.projects as { order?: unknown } | undefined)?.order
  return Array.isArray(order) ? order.filter((name) => typeof name === 'string') : []
}

export function conversationIndex(home: string) {
  let latest = '[]'
  let written: string | undefined
  let serializedSnapshots = Promise.resolve()
  const publicIndexDebounceMs = 1000
  const schedule = debounce(publicIndexDebounceMs, () => {
    rebuiltOnOpen(
      'the next summary change rebuilds conversations.json',
      flush().catch((error: unknown) => console.error('Conversation index:', error)),
    )
  })
  const flush = () => {
    schedule.cancel()
    const next = serializedSnapshots.then(async () => {
      if (latest === written) return
      const value = latest
      await atomicJson(join(home, 'conversations.json'), value)
      written = value
    })
    serializedSnapshots = settled(next)
    return next
  }
  return {
    update(summaries: ConversationSummary[]) {
      latest = JSON.stringify(
        summaries
          .filter(
            (item) => item.parentConversationId === undefined && item.ownerTaskId === undefined,
          )
          .map(({ id, title, label, cwd, inputAt, answerAt }) => ({
            id,
            title,
            label,
            cwd,
            inputAt,
            answerAt,
          })),
      )
      schedule()
    },
    flush,
  }
}
