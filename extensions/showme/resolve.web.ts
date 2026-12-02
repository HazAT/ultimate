import { agentNameKey } from '../../web/src/sdk/agent.ts'
import type { UiComponent } from '../../web/src/sdk/agent.ts'

export type Target = { label: string; kind?: string; row?: string }
export type Resolved = { ref: string } | { broken: string }

const withoutNumbers = (text: string) => agentNameKey(text.replace(/\d+/g, ' '))
const ofKind = (component: UiComponent, kind: string | undefined) =>
  !kind || component.component === kind || component.component.endsWith(`-${kind}`)
const sameRow = (component: UiComponent, row: string | undefined) =>
  !!row && !!component.row && agentNameKey(component.row) === agentNameKey(row)

export function resolveTarget(components: readonly UiComponent[], target: Target): Resolved {
  const live = components.filter(
    (component) =>
      !component.offPage &&
      component.ref !== 'more' &&
      component.label &&
      (!target.row || sameRow(component, target.row)),
  )
  const passes = [
    (component: UiComponent) =>
      ofKind(component, target.kind) &&
      agentNameKey(component.label!) === agentNameKey(target.label),
    (component: UiComponent) =>
      !!target.kind &&
      component.component === target.kind &&
      withoutNumbers(component.label!) === withoutNumbers(target.label),
    (component: UiComponent) =>
      !!target.kind && ofKind(component, target.kind) && sameRow(component, target.row),
  ]
  for (const pass of passes) {
    const found = live.filter(pass)
    if (found.length === 1) return { ref: found[0].ref }
    if (found.length > 1)
      return {
        broken: `${found.length} controls are named ${target.label}${target.row ? ` on ${target.row}` : ''}`,
      }
  }
  return { broken: `no control named ${target.label}${target.kind ? ` (${target.kind})` : ''}` }
}
