/** Automations: durable triggers that wake subscribed conversations. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'
import type { Automation, AutomationListItem, CreateArgs } from './types.shared.ts'
export type { Automation, AutomationListItem, CreateArgs, Schedule } from './types.shared.ts'
export type { AutomationInput } from '../entries/refs.ts'
type Id = { id: string }
/** No arguments → all automations, each with its trigger in words. */
export const ListAction = actionRef<null, AutomationListItem[]>('automations', 'list')
/** Name, one trigger and subscribers → new automation. */
export const CreateAction = actionRef<CreateArgs, Automation>('automations', 'create')
/** Change name, trigger or subscribers (replaced whole). */
export const UpdateAction = actionRef<Id & Partial<CreateArgs>, Automation>('automations', 'update')
/** Stop firing until resumed. */
export const PauseAction = actionRef<Id, Automation>('automations', 'pause')
/** Fire again; a one-shot whose time passed is refused. */
export const ResumeAction = actionRef<Id, Automation>('automations', 'resume')
/** Fire now. */
export const RunAction = actionRef<Id, Id>('automations', 'run')
/** Delete a record; a built-in comes back when its feature next opens. */
export const DeleteAction = actionRef<Id, Id>('automations', 'delete')

/**
 * Set `compaction.nudge` in the user's settings (`~/.ultimate/settings.json`): a percent from 1 to 99, or false for
 * off; the `compaction-nudge` automation follows at once. A project's own `compaction.nudge` still wins. User-only.
 */
export const SetNudgeAction = actionRef<{ percent: number | false }, { ok: boolean }>(
  'automations',
  'setNudge',
)

/** A trigger fired; fire is its lifetime count. */
export const Fired = defineEvent<{ id: string; text: string; fire: number }>('automations.fired')
