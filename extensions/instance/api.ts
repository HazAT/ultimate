/** Instance: running previews are listed here for extensions that use the preview of a conversation. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'

export type RunningPreview = { conversationId: ConversationId; url: string; tailnet?: string }

export type InstanceService = {
  /** List running previews that have served their UI and have a conversation owner. */
  running(): Promise<RunningPreview[]>
}

/** Preview lookup; optional, so `want` it. */
export const InstanceApi = defineApi<InstanceService>()('instance')
