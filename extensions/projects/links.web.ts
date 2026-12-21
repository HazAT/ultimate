import type { ProjectReference } from '@/sdk/solid'
import type { ProjectAddress, RunningProject } from './refs.ts'

export type Page = { hostname: string; protocol: string }

export const onLoopback = ({ hostname }: Page) =>
  /^(127\.0\.0\.1|localhost|\[::1\])$|\.localhost$/.test(hostname)

const port = (url: string) => {
  const { port: explicit, protocol } = new URL(url)
  return explicit || (protocol === 'https:' ? '443' : '80')
}

export function target(project: RunningProject, page: Page) {
  if (project.current) return undefined
  const home = '/?conversation='
  if (project.machine || onLoopback(page)) return project.url + home
  return project.tailnetPort
    ? `${page.protocol}//${page.hostname}:${project.tailnetPort}${home}`
    : undefined
}

export const shownPort = (project: RunningProject, page: Page) =>
  project.machine || onLoopback(page)
    ? `:${port(project.url)}`
    : project.tailnetPort
      ? `:${project.tailnetPort}`
      : '—'

export const referenced = (
  { project, machine }: ProjectReference,
  projects: readonly RunningProject[],
  here: ProjectAddress,
) => {
  const elsewhere = machine === here.machine ? undefined : machine
  return projects.filter((item) => item.name === project && item.machine === elsewhere)
}

export function referenceHref(
  { conversation, entry }: ProjectReference,
  project: RunningProject,
  page: Page,
) {
  const home = project.current ? '/?conversation=' : target(project, page)
  return home && (conversation ? `${home}${conversation}&entry=${entry}` : home)
}

export function reach(
  reference: ProjectReference,
  projects: readonly RunningProject[],
  here: ProjectAddress,
  page: Page,
): { project: RunningProject; href: string } | { why: string } {
  const { machine } = reference
  const elsewhere = machine !== undefined && machine !== here.machine
  if (elsewhere && projects.some((item) => item.machine === machine && item.offline))
    return { why: 'offline' }
  const [project, sameName] = referenced(reference, projects, here)
  if (sameName) return { why: 'several projects have this name' }
  if (!project) return { why: elsewhere ? 'not found' : 'not running' }
  const href = referenceHref(reference, project, page)
  return href ? { project, href } : { why: 'not on the tailnet' }
}
