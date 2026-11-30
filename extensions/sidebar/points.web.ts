import type { ConversationId } from '@earendil-works/pi-durable'
import type { JSX } from '@solidjs/web'
import { definePoint } from '../../web/src/sdk/types.ts'

export const UnderUltimate = definePoint<{ conversation: ConversationId | undefined }, JSX.Element>(
  'sidebar.under-ultimate',
)
export const UnderRow = definePoint<{ conversation: ConversationId }, JSX.Element>(
  'sidebar.under-row',
)
export const RowEnd = definePoint<{ conversation: ConversationId }, JSX.Element>('sidebar.row-end')
export const Unlisted = definePoint<ConversationId | undefined, ReadonlySet<number>>(
  'sidebar.unlisted',
)
export const PreviewUp = definePoint<ConversationId | undefined, boolean>('sidebar.preview-up')
