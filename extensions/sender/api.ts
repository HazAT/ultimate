/** Sender: names who wrote each message a person sent, for the model. Other extensions feed it names. */
import type { Context } from '@earendil-works/chord/context'
import type { Message } from '@earendil-works/pi-ai'
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'

/** A login's display name, or undefined when this source does not know it; may be async. Keep it fast: it runs before a model request. */
export type NameOf = (login: string) => string | undefined | Promise<string | undefined>

export type SenderService = {
  /**
   * Add a source of display names for logins (tailscale's tailnet users, a memory, a script) until the returned
   * function removes it. The newest source that knows a login wins. Each message's name is looked up once, when the
   * model first sees it, and kept, so earlier lines never change and the prompt cache holds.
   */
  names(source: NameOf): () => void
  /**
   * The messages a model request for this conversation carries: `messages` with the sender line before each message a
   * person wrote. A request that is not sent through the conversation's own turn (keep-warm's ping) calls it so its
   * prefix matches the turn's and shares its prompt cache. Returns `messages` itself when nothing changes.
   */
  attribute(
    id: ConversationId,
    messages: readonly Message[],
    ctx: Context,
  ): Promise<readonly Message[]>
}
/** The sender service; `want` it, sender is optional. */
export const SenderApi = defineApi<SenderService>()('sender')
