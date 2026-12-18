import type { ConversationId } from '@earendil-works/pi-durable'
import type { JSX } from '@solidjs/web'
import { definePoint } from '../../web/src/sdk/types.ts'
import type { Item } from './refs.ts'

export type InboxItem = {
  key: string
  at: number
  conversation?: ConversationId
  tag: string
  title: string
  gist?: string
  pane: JSX.Element
}

export type InboxItemsValue = readonly InboxItem[] | undefined

export const InboxItems = definePoint<null, InboxItemsValue>('inbox.items')

export const TodoActions = definePoint<
  { item: Item; prompt: string; run: (action: Promise<unknown>) => Promise<unknown> },
  JSX.Element
>('inbox.todo-actions')
