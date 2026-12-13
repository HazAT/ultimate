import {
  AppWindow,
  Bot,
  Check,
  CircleAlert,
  Info,
  ListTodo,
  MessageCircleQuestionMark,
  Play,
  Siren,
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
  formatTime,
  showSurface,
  switchConversation,
  writingAs,
} from '@/sdk/solid'
import { StandingAction } from '../subagents/refs.ts'
import type { Look, Place } from './items.web.ts'
import type { InboxSource } from './points.web.ts'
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

export function UrgentMark(props: { class?: string }) {
  return (
    <span class={cn('inline-flex shrink-0 items-center gap-1 text-destructive', props.class)}>
      <Siren aria-hidden="true" class="size-3" />
      urgent
    </span>
  )
}

export function SourceName(props: { place: Place; class?: string }) {
  return (
    <span
      class={cn('inline-flex max-w-full min-w-0 items-center gap-1.5', props.class)}
      data-inbox-source={props.place.label}
    >
      <span class="shrink-0 text-foreground/70">{props.place.label}</span>
      <Show when={props.place.title}>
        {(title) => (
          <span class="min-w-0 truncate" title={title()}>
            {title()}
          </span>
        )}
      </Show>
      <Show when={props.place.conversation}>
        {(id) => <span class="shrink-0 text-muted-foreground/70">#{id()}</span>}
      </Show>
    </span>
  )
}

export const readOnlyOf = (source: InboxSource | undefined) =>
  source?.offline && `${source.label} is offline since ${formatTime(source.offline.since)}`

async function askUltimate(text: string, source: string) {
  const id = await api.action(StandingAction, { name: 'ultimate' })
  events.emit('ultimate:sent', { conversationId: id })
  await writingAs(source, () => api.submit(text, 'followUp', id))
  writingAs(source, () => {
    showSurface('agent')
    switchConversation(id)
  })
}

export const opensNewTab = (event: MouseEvent) => event.metaKey || event.ctrlKey || event.shiftKey

export async function askSource(source: InboxSource, text: string, newTab: boolean) {
  const asked = source.ask(text)
  const tab = newTab && source.open({}) ? window.open('', '_blank') : null
  if (tab) tab.opener = null
  try {
    const href = source.open({ conversation: (await asked).conversation })
    if (href && tab) tab.location.href = href
    else if (href) window.open(href, '_self')
  } catch (error) {
    tab?.close()
    throw error
  }
}

export function ItemActions(props: { item: Item; source?: InboxSource; children?: JSX.Element }) {
  const [error, setError] = createSignal<string>()
  const run = (action: Promise<unknown>) => {
    setError(undefined)
    return action.catch((cause: unknown) => setError(errorMessage(cause)))
  }
  const whose = () => (props.source ? `${props.source.label}'s ` : '')
  const done = () => {
    const { id } = props.item
    return run(props.source ? props.source.done(id) : api.action(DoneAction, { id }))
  }
  const start = (item: Item, writer: string, newTab: boolean) => {
    const verb = item.owner === 'user' ? 'Help me with' : 'Work on'
    if (!props.source) return askUltimate(`${verb} to-do #${item.id}: ${item.text}`, writer)
    const from = item.conversation === undefined ? '' : ` (from #${item.conversation})`
    return askSource(
      props.source,
      `${verb} to-do #${item.id} in your Inbox${from}: ${item.text}`,
      newTab,
    )
  }
  const helper = () => (props.source ? `${props.source.label}'s @ultimate` : '@ultimate')
  return (
    <div class="flex flex-wrap items-center gap-2" data-inbox-actions={props.item.id}>
      <Button
        aria-label={`${doneWord[props.item.kind]} ${whose()}#${props.item.id}: ${props.item.text}`}
        disabled={!!readOnlyOf(props.source)}
        onClick={done}
        size="sm"
        variant="outline"
      >
        <Check class="size-3.5" /> {doneWord[props.item.kind]}
      </Button>
      <Show when={props.item.kind === 'todo'}>
        <Button
          aria-label={`${props.item.owner === 'user' ? `Ask ${helper()} to help with` : `Have ${helper()} work on`} #${props.item.id}`}
          class="text-muted-foreground"
          onClick={(event, details) => run(start(props.item, details.source, opensNewTab(event)))}
          size="sm"
          variant="ghost"
        >
          <Play class="size-3.5" />
          {props.source
            ? `Ask ${helper()}`
            : props.item.owner === 'user'
              ? 'Ask @ultimate to help'
              : 'Have @ultimate work on it'}
        </Button>
      </Show>
      <span class="ml-auto empty:hidden">{props.children}</span>
      <Show when={readOnlyOf(props.source)}>
        {(why) => <p class="w-full font-mono text-[0.6875rem] text-muted-foreground">{why()}</p>}
      </Show>
      <Show when={error()}>
        <p role="alert" class="w-full font-mono text-[0.6875rem] text-error">
          {error()}
        </p>
      </Show>
    </div>
  )
}
