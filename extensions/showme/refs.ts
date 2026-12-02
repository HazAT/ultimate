/** ShowMe in the browser: each question's recording and the action to repair a broken replay. Browser-safe. */
import type { JsonValue } from '@earendil-works/chord/json'
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

export type ShowMeStep = {
  say: string
  do?:
    | { label: string; kind?: string; row?: string; action: string; args?: JsonValue[] }
    | { send: string }
  expect?: { label: string; is?: Record<string, JsonValue> }
}

export type ShowMeScript = {
  status: 'recording' | 'ready' | 'stuck' | 'broken' | 'repairing'
  previewUrl: string
  previewTailnet?: string
  steps?: ShowMeStep[]
  found?: false
  stuck?: string
  broken?: { step: number; reason: string }
  changed?: boolean
}

/** A branch's recordings by message id, including the preview URL and the current recording or repair status. */
export const ScriptsDoc = docRef<Record<number, ShowMeScript>>('showme.scripts')

/** `{ conversation, message, step, reason }` → `{ started }`: repair the replay of `message` at zero-based `step`. */
export const RepairAction = actionRef<
  { conversation: ConversationId; message: number; step: number; reason: string },
  { started: boolean }
>('showme', 'repair')
