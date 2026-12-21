import {
  AppWindow,
  Bot,
  Check,
  CircleAlert,
  Info,
  ListTodo,
  MessageCircleQuestionMark,
  Send,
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
  focusComposer,
  insertIntoComposer,
  Provided,
  showSurface,
  switchConversation,
  writingAs,
} from '@/sdk/solid'
import { StandingAction } from '../subagents/refs.ts'
import { itemPrompt } from './items.web.ts'
import type { Look, Row } from './items.web.ts'
import { TodoActions } from './points.web.ts'
import { DoneAction } from './refs.ts'
import type { Item } from './refs.ts'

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

export function SendToUltimate(props: {
  label: string
  prompt: string
  run: (action: Promise<unknown>) => Promise<unknown>
}) {
  const [busy, setBusy] = createSignal(false)
  const send = async (source: string, text: string) => {
    if (busy()) return
    setBusy(true)
    try {
      const id = await writingAs(source, () => api.action(StandingAction, { name: 'ultimate' }))
      writingAs(source, () => {
        insertIntoComposer(id, `${text}\n`)
        showSurface('agent')
        switchConversation(id)
        requestAnimationFrame(focusComposer)
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      aria-label={props.label}
      class="text-muted-foreground"
      disabled={busy()}
      onClick={(_, details) => props.run(send(details.source, props.prompt))}
      size="sm"
      variant="ghost"
    >
      <Send class="size-3.5" />
      Send to @ultimate
    </Button>
  )
}

export function ItemActions(props: { item: Item; children?: JSX.Element }) {
  const [error, setError] = createSignal<string>()
  const run = (action: Promise<unknown>) => {
    setError(undefined)
    return action.catch((cause: unknown) => setError(errorMessage(cause)))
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
      <SendToUltimate
        label={`Send #${props.item.id} to @ultimate`}
        prompt={itemPrompt(props.item)}
        run={run}
      />
      <Show when={props.item.kind === 'todo'}>
        <Provided
          point={TodoActions}
          input={{ item: props.item, prompt: itemPrompt(props.item), run }}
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
