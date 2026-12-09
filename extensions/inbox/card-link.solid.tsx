import { Check } from '@lucide/solid'
import { createMemo, Match, Show, Switch } from 'solid-js'
import { parseMessageMention } from '@/components/ai/mentions'
import type { LinkRenderer } from '@/sdk/solid'
import {
  events,
  ROOT,
  showSurface,
  switchConversation,
  useConversations,
  useDocOf,
} from '@/sdk/solid'
import { MessagesDoc } from '../messages/refs.ts'
import { cardMention, lead } from './items.web.ts'
import type { CardMention } from './items.web.ts'

const stateWords = {
  waiting: 'waits on you',
  answered: 'answered',
  dismissed: 'dismissed',
  replaced: 'replaced by a newer question',
  closed: 'closed when its conversation was concluded',
}

function open(event: MouseEvent, card: CardMention) {
  event.preventDefault()
  event.stopPropagation()
  if (card.state === 'waiting') {
    events.emit('inbox:open', { message: card.message.id })
    return
  }
  if (card.message.call)
    events.emit('messages:open', { conversation: card.from, call: card.message.call })
  showSurface('agent')
  switchConversation(card.from)
}

export const CardLink: LinkRenderer = (props) => {
  const log = useDocOf(() => ROOT, MessagesDoc)
  const conversations = useConversations()
  const mention = createMemo(() => {
    const id = parseMessageMention(props.href)
    return id === undefined ? undefined : cardMention(log()?.messages ?? [], id)
  })
  const title = (card: CardMention) => {
    const branch = conversations().find((row) => row.id === card.from)?.title
    const state = card.state && ` · ${stateWords[card.state]}`
    return `Card ${card.message.id} from #${card.from}${branch ? ` ${branch}` : ''}${state ?? ''}\n${lead(card.message.text).title}`
  }
  return (
    <Show when={mention()} fallback={props.core}>
      {(link) => (
        <a
          class="text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
          data-message-mention={link().message.id}
          data-state={link().state}
          href={
            link().state === 'waiting'
              ? `?inbox=message:${link().message.id}`
              : `?conversation=${link().from}`
          }
          onClick={(event) => open(event, link())}
          title={title(link())}
        >
          {props.children}
          <Switch>
            <Match when={link().state === 'waiting'}>
              <span class="ml-1 inline-block size-1.5 rounded-full bg-amber-400 align-middle" />
            </Match>
            <Match when={link().state}>
              <Check class="ml-0.5 inline size-3 align-[-1px] text-muted-foreground" />
            </Match>
          </Switch>
        </a>
      )}
    </Show>
  )
}
