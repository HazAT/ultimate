import type { ConversationId } from '@earendil-works/pi-durable'
import type { JSX } from '@solidjs/web'
import { definePoint } from '../../web/src/sdk/types.ts'
import type { Message, Reply } from '../messages/refs.ts'
import type { Item } from './refs.ts'

export type InboxItem = {
  key: string
  at: number
  quiet?: true
  conversation?: ConversationId
  tag: string
  title: string
  gist?: string
  pane: JSX.Element
}

export type InboxSource = {
  key: string
  label: string
  offline?: { since: number }
  urgent?: boolean
  messages: Message[]
  items: Item[]
  titles: Record<number, string>
  open(target: { conversation?: ConversationId; key?: string }): string | undefined
  answer(messageId: number, reply: Reply, keepalive?: boolean): Promise<unknown>
  dismiss(messageId: number): Promise<unknown>
  done(id: number): Promise<unknown>
  ask(text: string): Promise<{ conversation: ConversationId }>
}

export const InboxItems = definePoint<null, InboxItem[]>('inbox.items')

export const InboxSources = definePoint<null, InboxSource[]>('inbox.sources')
