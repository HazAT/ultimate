import { Check, Play } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { api, errorMessage, events, showSurface, switchConversation, writingAs } from '@/sdk/solid'
import { StandingAction } from '../subagents/refs.ts'
import { DoneAction } from './refs.ts'
import type { Item } from './refs.ts'

const doneWord = { todo: 'Done', notice: 'Dismiss', failure: 'Dismiss' }

export function ItemActions(props: { item: Item }) {
  const [error, setError] = createSignal<string>()
  const run = (action: Promise<unknown>) => {
    setError(undefined)
    return action.catch((cause: unknown) => setError(errorMessage(cause)))
  }
  const start = async (item: Item, source: string) => {
    const id = await api.action(StandingAction, { name: 'ultimate' })
    events.emit('ultimate:sent', { conversationId: id })
    const text = `${item.owner === 'user' ? 'Help me with' : 'Work on'} to-do #${item.id}: ${item.text}`
    await writingAs(source, () => api.submit(text, 'followUp', id))
    writingAs(source, () => {
      showSurface('agent')
      switchConversation(id)
    })
  }
  return (
    <div class="flex flex-wrap items-center gap-2" data-board-actions={props.item.id}>
      <Button
        aria-label={`${doneWord[props.item.kind]} #${props.item.id}: ${props.item.text}`}
        onClick={() => run(api.action(DoneAction, { id: props.item.id }))}
        size="sm"
      >
        <Check class="size-3.5" /> {doneWord[props.item.kind]}
      </Button>
      <Show when={props.item.kind === 'todo'}>
        <Button
          aria-label={`${props.item.owner === 'user' ? 'Ask @ultimate to help with' : 'Have @ultimate work on'} #${props.item.id}`}
          onClick={(_, details) => run(start(props.item, details.source))}
          size="sm"
          variant="outline"
        >
          <Play class="size-3.5" />
          {props.item.owner === 'user' ? 'Ask @ultimate to help' : 'Have @ultimate work on it'}
        </Button>
      </Show>
      <Show when={error()}>
        <p role="alert" class="w-full font-mono text-[11px] text-error">
          {error()}
        </p>
      </Show>
    </div>
  )
}
