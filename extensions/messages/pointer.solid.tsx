import type { EntryRecord } from '@earendil-works/pi-durable'
import { MessageCircleQuestion, SquareArrowOutUpRight } from '@lucide/solid'
import { Show, createMemo } from 'solid-js'
import { plainLine } from '@/components/markdown/plain.ts'
import { Button } from '@/components/ui/button.solid.tsx'
import { Card, ROOT, cn, useConversation, useDocOf } from '@/sdk/solid'
import { openMessage, useAccentOf } from './card-parts.solid.tsx'
import { closedWord, openQuestion } from './data.web.ts'
import { AnsweredEntry, AskedEntry } from './entries.shared.ts'
import { MessagesDoc } from './refs.ts'
import type { QuestionNotice } from './refs.ts'
import { Address } from './ui.solid.tsx'

export function QuestionPointer(props: { entry: EntryRecord }) {
  return (
    <Show when={AskedEntry.is(props.entry) && props.entry.data}>
      {(asked) => <Pointer asked={asked()} />}
    </Show>
  )
}

function Pointer(props: { asked: QuestionNotice }) {
  const conversation = useConversation()
  const log = useDocOf(() => ROOT, MessagesDoc)
  const outcome = createMemo(() => {
    const id = props.asked.message
    const entry = conversation().entries.findLast(
      (e) => AnsweredEntry.is(e) && e.data.message === id,
    )
    return AnsweredEntry.is(entry) ? entry.data : undefined
  })
  const message = () => log()?.messages.find((item) => item.id === props.asked.message)
  const open = () => {
    const asked = message()
    return !outcome() && !!asked && openQuestion(asked)
  }
  const accent = useAccentOf(() => props.asked.from)
  const state = () => {
    const result = outcome()
    const asked = message()
    if (asked?.state === 'answered')
      return result?.via && !result.dismissed ? 'answered for you' : 'answered'
    if (result)
      return `${result.dismissed ? 'dismissed' : 'answered'}${result.via ? ' for you' : ''}`
    return asked && (closedWord(asked) ?? (asked.state === 'dismissed' ? 'dismissed' : undefined))
  }
  const text = () =>
    plainLine(
      (state() ? (message()?.questions?.[0]?.text ?? outcome()?.summary) : props.asked.summary) ??
        '',
    )
  return (
    <Card attention={open()} data-message-pointer={props.asked.message}>
      <header class="flex min-w-0 items-center gap-2 px-3 py-2 font-mono text-[0.6875rem] text-muted-foreground">
        <MessageCircleQuestion
          class={cn(
            'size-3.5 shrink-0',
            open() ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
          )}
        />
        <span
          class={cn('flex min-w-0 max-w-24 shrink-0 overflow-hidden sm:max-w-48', accent().name)}
        >
          <Address id={props.asked.from} />
        </span>
        <Button
          aria-label={`Open question ${props.asked.message} from #${props.asked.from}`}
          class="h-auto min-w-0 flex-1 justify-start gap-2 p-0 text-left text-[0.6875rem] font-normal hover:text-foreground"
          onClick={() =>
            openMessage(props.asked.from, props.asked.call ? { call: props.asked.call } : undefined)
          }
          size={null}
          variant={null}
        >
          <Show when={state()}>
            <span class="shrink-0">
              {state() === 'replaced' ? 'superseded' : state()}
              {text() && ' ·'}
            </span>
          </Show>
          <Show when={text()}>
            <span class="min-w-0 flex-1 truncate">{text()}</span>
          </Show>
          <span class="ml-auto flex shrink-0 items-center gap-1">
            <SquareArrowOutUpRight class="size-3" />
            Open
          </span>
        </Button>
      </header>
    </Card>
  )
}
