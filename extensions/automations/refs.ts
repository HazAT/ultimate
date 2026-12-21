/** Automations: durable triggers that wake subscribed conversations. Browser-safe. */
import { actionRef, docRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'
import type { Automation, AutomationListItem, CreateArgs, ShownPrompt } from './types.shared.ts'
export type {
  Automation,
  AutomationListItem,
  CreateArgs,
  Fire,
  Prompt,
  Schedule,
  ShownPrompt,
} from './types.shared.ts'
export type { AutomationInput } from '../entries/refs.ts'
type Id = { id: string }
/** No arguments → all automations, each with its trigger in words. */
export const ListAction = actionRef<null, AutomationListItem[]>('automations', 'list')
/** Name, one trigger and subscribers → new automation. */
export const CreateAction = actionRef<CreateArgs, Automation>('automations', 'create')
/** Change name, trigger or subscribers (replaced whole); the built-in compaction-nudge keeps `condition.of: '@ultimate'`. */
export const UpdateAction = actionRef<Id & Partial<CreateArgs>, Automation>('automations', 'update')
/** Stop firing until resumed. */
export const PauseAction = actionRef<Id, Automation>('automations', 'pause')
/** Fire again; a one-shot whose time passed is refused. */
export const ResumeAction = actionRef<Id, Automation>('automations', 'resume')
/** Fire now. */
export const RunAction = actionRef<Id, Id>('automations', 'run')
/** Delete a record; a built-in comes back when its feature next opens. */
export const DeleteAction = actionRef<Id, Id>('automations', 'delete')

/** Close the prompt `id` (its automation's id) in the action's conversation, after its button sent or on Later. */
export const DismissAction = actionRef<Id, null>('automations', 'dismiss')
/** The prompts automations show above a conversation's composer, oldest first, one per automation. */
export const PromptsDoc = docRef<{ prompts: ShownPrompt[] }>('automations.prompts')

/** A trigger fired; fire is its lifetime count. */
export const Fired = defineEvent<{ id: string; text: string; fire: number }>('automations.fired')
