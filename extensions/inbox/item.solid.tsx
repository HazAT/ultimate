import {
  AppWindow,
  Bot,
  Check,
  CircleAlert,
  Info,
  ListTodo,
  MessageCircleQuestionMark,
  Play,
} from '@lucide/solid'
import { Dynamic } from '@solidjs/web'
import type { JSX } from '@solidjs/web'
import { createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  errorMessage,
  events,
  Provided,
  showSurface,
  switchConversation,
  writingAs,
} from '@/sdk/solid'
import { StandingAction } from '../subagents/refs.ts'
import type { Look, Row } from './items.web.ts'
import { TodoActions } from './points.web.ts'
import { DoneAction } from './refs.ts'
import type { Item } from './refs.ts'

const todoPrompt = (item: Item) =>
  `${item.owner === 'user' ? 'Help me with' : 'Work on'} to-do #${item.id}: ${item.text}`

const doneWord = { todo: 'Done', notice: 'Dismiss', failure: 'Dismiss' }

export const looks: Record<Look, { icon: typeof Info; tone: string; rule: string; word: string }> =
  {
    question: {
      icon: MessageCircleQuestionMark,
      tone: 'text-brand',
      rule: 'border-l-brand/50',
      word: 'question',
    },
    preview: {
      icon: AppWindow,
      tone: 'text-brand',
      rule: 'border-l-brand/50',
      word: 'preview',
    },
    notice: {
      icon: Info,
      tone: 'text-warning',
      rule: 'border-l-warning/60',
      word: 'notice',
    },
    failure: {
      icon: CircleAlert,
      tone: 'text-destructive',
      rule: 'border-l-destructive/60',
      word: 'run failed',
    },
    todo: {
      icon: ListTodo,
      tone: 'text-brand',
      rule: 'border-l-brand/50',
      word: 'to-do · you',
    },
    delegated: {
      icon: Bot,
      tone: 'text-muted-foreground',
      rule: 'border-l-border',
      word: 'to-do · @ultimate',
    },
  }

export function openBranch({
  conversation,
  message,
  call,
}: Pick<Row, 'conversation' | 'message' | 'call'>) {
  if (conversation === undefined) return
  if (call !== undefined) events.emit('messages:open', { conversation, call })
  else if (message !== undefined) events.emit('messages:open', { conversation, message })
  showSurface('agent')
  switchConversation(conversation)
}

export function LookIcon(props: { look: Look | undefined; class?: string }) {
  return (
    <Show when={props.look}>
      {(look) => (
        <Dynamic
          aria-hidden="true"
          class={cn('size-3.5 shrink-0', looks[look()].tone, props.class)}
          component={looks[look()].icon}
        />
      )}
    </Show>
  )
}

export function ItemActions(props: { item: Item; children?: JSX.Element }) {
  const [error, setError] = createSignal<string>()
  const run = (action: Promise<unknown>) => {
    setError(undefined)
    return action.catch((cause: unknown) => setError(errorMessage(cause)))
  }
  const start = async (item: Item, source: string) => {
    const id = await api.action(StandingAction, { name: 'ultimate' })
    events.emit('ultimate:sent', { conversationId: id })
    await writingAs(source, () => api.submit(todoPrompt(item), 'followUp', id))
    writingAs(source, () => {
      showSurface('agent')
      switchConversation(id)
    })
  }
  return (
    <div class="flex flex-wrap items-center gap-2" data-inbox-actions={props.item.id}>
      <Button
        aria-label={`${doneWord[props.item.kind]} #${props.item.id}: ${props.item.text}`}
        onClick={() => run(api.action(DoneAction, { id: props.item.id }))}
        size="sm"
        variant="outline"
      >
        <Check class="size-3.5" /> {doneWord[props.item.kind]}
      </Button>
      <Show when={props.item.kind === 'todo'}>
        <Button
          aria-label={`${props.item.owner === 'user' ? 'Ask @ultimate to help with' : 'Have @ultimate work on'} #${props.item.id}`}
          class="text-muted-foreground"
          onClick={(_, details) => run(start(props.item, details.source))}
          size="sm"
          variant="ghost"
        >
          <Play class="size-3.5" />
          {props.item.owner === 'user' ? 'Ask @ultimate to help' : 'Have @ultimate work on it'}
        </Button>
        <Provided
          point={TodoActions}
          input={{ item: props.item, prompt: todoPrompt(props.item), run }}
        />
      </Show>
      <span class="ml-auto empty:hidden">{props.children}</span>
      <Show when={error()}>
        <p role="alert" class="w-full font-mono text-[0.6875rem] text-error">
          {error()}
        </p>
      </Show>
    </div>
  )
}
