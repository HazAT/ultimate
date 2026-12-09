/** The board: one list of what waits on the user, open questions indexed from Messages beside its own items. */
import type { Tx } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'
import type { Item } from './refs.ts'

export type BoardService = {
  /**
   * Add an open item in the caller's transaction and return it: a to-do for `owner`, or a failed run
   * (`kind: 'failure'`, naming its `conversation`; `owner: 'user'` when no agent was told of it).
   */
  add(tx: Tx, item: Pick<Item, 'kind' | 'text' | 'owner' | 'conversation'>): Promise<Item>
}
/** The board's items; core, so `need` it. */
export const BoardApi = defineApi<BoardService>()('board')

export const tier = 'core'
