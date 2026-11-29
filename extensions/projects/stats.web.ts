import { plural } from '../../lib/plural.web.ts'
import type { RunningProject } from './refs.ts'

export function calmLine(project: RunningProject) {
  if (project.busy === undefined) return undefined
  return [
    `${project.busy} running`,
    project.idle !== undefined && `${project.idle} idle`,
    project.questions !== undefined && plural(project.questions, 'question'),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function problemLine(project: RunningProject) {
  const parts = [
    project.failed && `${project.failed} failed`,
    ...(project.failingProviders ?? []).map((provider) => `${provider} failing`),
    project.behind && `${project.behind} behind`,
    project.brokenExtensions && plural(project.brokenExtensions, 'broken extension'),
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : undefined
}
