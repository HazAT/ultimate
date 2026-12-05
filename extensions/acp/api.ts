/** Run Antigravity through ACP from another extension, with tools from the calling conversation. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'

export type AcpStart = { cwd: string; caller: ConversationId; skipPermissions: boolean }
export type AcpTurnResult = { stopReason: string; response: string; error?: string }

export type AcpService = {
  /** Start a new ACP conversation in `cwd`, with `caller`'s tools and the requested CLI permission mode. */
  start(options: AcpStart): Promise<ConversationId>
  /** Send `text` as the owning agent and wait for the ACP turn's stop reason and answer. */
  prompt(id: ConversationId, text: string, caller: ConversationId): Promise<AcpTurnResult>
}

/** ACP sessions for agents. The composer uses the separate browser actions. */
export const AcpApi = defineApi<AcpService>()('acp')
