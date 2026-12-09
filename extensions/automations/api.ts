/** Automations: keep built-in automations in place and feed them domain events. */
import type { Tx } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'
import type { EventRecord, EventToken } from '../../shared/events.ts'
import type { Automation, Definition } from './types.shared.ts'
export type AutomationsService = {
  /**
   * In `tx`, create or update the built-in automation `def.key` (its id) to match `def`. Leaving out `enabled` keeps
   * whether the user paused it; a new one starts enabled. Call it at open or in the commit that changes what it follows.
   */
  ensure(tx: Tx, def: Definition): Promise<Automation>
  /** In `tx`, delete the automation `key`, if any. */
  remove(tx: Tx, key: string): Promise<void>
  /** The record of `id` as `tx` sees it, a plain copy, or undefined once deleted. */
  read(tx: Tx, id: string): Promise<Automation | undefined>
  /**
   * List the owner's `event` as an event trigger, with what it means and its filter fields, until the returned function
   * removes it. Take the service with `need` at setup, call this in `onOpen` and defer the returned function there. The
   * owner reacts to the event and passes each one to `matched`.
   */
  trigger(trigger: Trigger): () => void
  /** In the owner's reactor transaction, fire every enabled automation whose event trigger matches `event`. */
  matched(tx: Tx, event: EventRecord): Promise<void>
}
/** An owner's event trigger: its token, what it means and its filter fields. */
export type Trigger = { event: EventToken; description: string; fields: Record<string, string> }
/** The automations service. */
export const AutomationsApi = defineApi<AutomationsService>()('automations')
export const tier = 'core'
export { Fired } from './refs.ts'
/**
 * A built-in automation its feature keeps in place: `key` is its id. `enabled` sets it on or off; left out, it keeps
 * the user's choice, and a new one starts enabled unless `startPaused`.
 */
export type { Definition } from './types.shared.ts'
