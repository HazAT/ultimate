import { createMemo, Show } from 'solid-js'
import { cn, ROOT, showSurface, useDocOf, useExtensionUiState } from '@/sdk/solid'
import { featureAccent } from '../../lib/conversation-ref.web.ts'
import { KindChange, KindIcon } from './kind.solid.tsx'
import { previousKind } from './board.web.ts'
import { TopicsDoc } from './refs.ts'
import type { Topic } from './refs.ts'

export function useOpenTopic() {
  return useExtensionUiState<string | null>('open', null)
}

export function useOpenArea() {
  const [, setOpen] = useOpenTopic()
  return (id: string) => {
    setOpen(id)
    showSurface('topics')
  }
}

export function useTopic(id: () => string | undefined) {
  const state = useDocOf(() => ROOT, TopicsDoc)
  return createMemo(() => {
    const key = id()
    return key === undefined ? undefined : state()?.topics[key]
  })
}

export const accentOf = (topic: Pick<Topic, 'name'> | undefined, fallback: string) =>
  featureAccent(topic?.name ?? fallback)

export function AreaName(props: { topic: Topic | undefined; id: string; class?: string }) {
  const accent = () => accentOf(props.topic, props.id)
  return (
    <span class={cn('flex min-w-0 items-center gap-1.5', props.class)}>
      <span class={cn('min-w-0 truncate font-sans font-medium', accent().text)}>
        {props.topic?.name ?? props.id}
      </span>
      <Show when={props.topic}>
        {(topic) => (
          <span class="flex shrink-0 items-center gap-1 text-muted-foreground">
            <KindIcon kind={topic().kind} />
            <Show when={previousKind(topic())} fallback={topic().kind}>
              {(from) => <KindChange from={from()} to={topic().kind} />}
            </Show>
          </span>
        )}
      </Show>
    </span>
  )
}
