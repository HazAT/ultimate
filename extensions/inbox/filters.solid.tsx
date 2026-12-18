import { Plus } from '@lucide/solid'
import { createSignal, For } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { api, errorMessage, useUiState } from '@/sdk/solid'
import { FILTER, OWNER, SELECTED, UNLOADED, asFilter, filtered, filters } from './items.web.ts'
import type { Entry, Filter, Selection } from './items.web.ts'
import { AddAction } from './refs.ts'
import type { Item } from './refs.ts'

const labels: Record<Filter, string> = {
  all: 'For you',
  question: 'Questions',
  todo: 'To-dos',
}

export function Filters(props: { all: readonly Entry[] }) {
  const [stored, setFilter] = useUiState<Filter>(FILTER, 'all')
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  const choose = (value: string) => {
    if (!value) return
    const next = asFilter(value)
    setFilter(next)
    if (selected()?.at === UNLOADED) setSelected(null)
  }
  return (
    <SegmentedControl
      aria-label="Show in the inbox"
      bind={[() => asFilter(stored()), choose]}
      class="w-full"
    >
      <For each={filters}>
        {(value) => (
          <SegmentedControlItem
            class="flex-1 justify-center gap-1 px-1.5 whitespace-nowrap"
            value={value}
          >
            {labels[value]}
            <span class="font-mono text-[0.6563rem] text-muted-foreground">
              {filtered(props.all, value).length || ''}
            </span>
          </SegmentedControlItem>
        )}
      </For>
    </SegmentedControl>
  )
}

export function AddTodo() {
  const [text, setText] = createSignal('')
  const [sending, setSending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [stored, setOwner] = useUiState<Item['owner']>(OWNER, 'user')
  const owner = (): Item['owner'] => (stored() === 'ultimate' ? 'ultimate' : 'user')
  const submit = async () => {
    const trimmed = text().trim()
    if (!trimmed || sending()) return
    setSending(true)
    setError(undefined)
    await api.action(AddAction, { text: trimmed, owner: owner() }).then(
      () => setText(''),
      (cause: unknown) => setError(errorMessage(cause)),
    )
    setSending(false)
  }
  return (
    <div>
      <Form class="flex items-center gap-1 rounded-md border border-border bg-background pl-1 focus-within:border-brand/60">
        <Button
          aria-label="Add the to-do"
          class="-ml-1 size-6 text-muted-foreground hover:text-foreground"
          disabled={sending()}
          onClick={submit}
          size="icon-xs"
          type="submit"
          variant="ghost"
        >
          <Plus class="size-3.5" />
        </Button>
        <Input
          aria-label="To-do text"
          class="h-8 flex-1 border-0 bg-transparent px-1 font-sans text-[0.8125rem] focus-visible:ring-0"
          disabled={sending()}
          maxlength={300}
          onValueChange={setText}
          placeholder="Add a to-do…"
          value={text()}
        />
        <SegmentedControl
          aria-label="To-do owner"
          bind={[owner, setOwner]}
          class="mr-1 rounded border-border/70 p-px"
        >
          <SegmentedControlItem class="h-5 rounded-[3px]" value="user">
            you
          </SegmentedControlItem>
          <SegmentedControlItem class="h-5 rounded-[3px]" value="ultimate">
            @ultimate
          </SegmentedControlItem>
        </SegmentedControl>
      </Form>
      <p role="alert" class="pt-1 font-mono text-[0.6875rem] break-words text-error empty:hidden">
        {error()}
      </p>
    </div>
  )
}
