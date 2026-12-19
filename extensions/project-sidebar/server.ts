import { defineExtension } from '@earendil-works/pi-durable'
import type { RunningProject } from '../projects/refs.ts'
import { implementAction } from '../../lib/actions.ts'
import type { ActionContext } from '../../server/actions.ts'
import { ChangeAction, ListAction } from './refs.ts'
import { changeLayout, layoutPath, parseMutation, readLayout, snapshot } from './state.ts'
import type { Project } from './types.ts'

export default defineExtension({ name: 'project-sidebar' })
export const traceSealed = true
export const pollActions = ['list']

async function projects({ host, signal }: ActionContext): Promise<Project[]> {
  const [entries, running] = await Promise.all([
    host.projects(),
    host.invoke('projects', 'list', { local: true }, signal) as Promise<RunningProject[]>,
  ])
  const byRoot = new Map<string, Project>()
  for (const { root, current, name, running: lock } of entries) {
    if (!root) continue
    const previous = byRoot.get(root)
    if (previous?.current || (previous?.url && !current)) continue
    const live = running.find((item) =>
      current ? item.current : !item.current && item.url === lock?.url,
    )
    byRoot.set(root, {
      id: root,
      name,
      current,
      url: live?.url ?? lock?.url,
      busy: live?.busy,
      questions: live?.waiting,
      repo: live?.repo,
      tailnetPort: live?.tailnetPort,
    })
  }
  return [...byRoot.values()]
}

export const actions = {
  list: implementAction(ListAction, async (args, ctx) => {
    if (args !== null) throw new Error('Project listing takes null arguments')
    const [layout, known] = await Promise.all([
      readLayout(layoutPath(ctx.host.userHome)),
      projects(ctx),
    ])
    return snapshot(layout, known)
  }),
  change: implementAction(ChangeAction, async (args, ctx) => {
    if (ctx.by.source !== 'person') throw new Error('Only a person can edit the sidebar')
    const change = parseMutation(args)
    const known = await projects(ctx)
    const layout = await changeLayout(
      layoutPath(ctx.host.userHome),
      change,
      new Set(known.map(({ id }) => id)),
      ctx.signal,
    )
    return snapshot(layout, known)
  }),
}
