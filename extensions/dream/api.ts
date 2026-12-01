/** Dream's contract: what it uses and what it tells others. Its documents and actions are in refs.ts. */
import type { Context } from '@earendil-works/chord/context'
import { defineApi } from '../../shared/extension-api.ts'

/**
 * The morning card checks @ultimate in a side chat, chapter seeds carry to-dos when available, and a built-in's fire
 * asks the user to dream in the Inbox; without inbox the ask waits unseen and only Dream starts one.
 */
export const wants = ['side-chat', 'todos', 'inbox']

export type DreamService = {
  /** How many Inbox items dream shows the user now: 1 while its ask is open and not snoozed, else 0. */
  waiting(ctx: Context): Promise<number>
}
/** Dream's Inbox items, for summaries that count what waits on the user; `want` it, since dream is optional. */
export const DreamApi = defineApi<DreamService>()('dream')
