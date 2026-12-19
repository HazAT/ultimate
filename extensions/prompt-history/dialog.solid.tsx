import type { ConversationId } from '@earendil-works/pi-durable'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import {
  fillComposer,
  formatAgo,
  formatTime,
  useConversationId,
  useConversations,
  useDialog,
} from '@/sdk/solid'
import type { Prompt } from './history.web.ts'
import { dayKey, dayLabel, search } from './match.web.ts'
import { Highlight, Hints } from './parts.solid.tsx'
import { DIALOG, forget, history, refresh, takeOrigin } from './store.web.ts'

const keyOf = (prompt: Prompt) => `${prompt.at}:${prompt.text}`
const ROW_CHARS = 300
const boxOf = (conversation: ConversationId | undefined) =>
  conversation === undefined
    ? undefined
    : (document.querySelector<HTMLTextAreaElement>(
        `textarea[data-conversation="${conversation}"]`,
      ) ?? undefined)

export function PromptHistory() {
  const [open, setOpen] = useDialog(DIALOG)
  const shown = useConversationId()
  const conversations = useConversations()
  const [query, setQuery] = createSignal('')
  const [selected, setSelected] = createSignal<string>()
  let origin: HTMLTextAreaElement | undefined
  let returnTo: HTMLTextAreaElement | undefined

  const matches = createMemo(() => (open() ? search(history(), query()) : []))
  const groups = createMemo(() => [
    ...Map.groupBy(matches(), (prompt) => dayKey(prompt.at)).values(),
  ])
  const active = createMemo(
    () => matches().find((prompt) => keyOf(prompt) === selected()) ?? matches()[0],
  )
  const titles = createMemo(
    () =>
      new Map<number, string | undefined>(
        conversations().map((each) => [each.id, each.title ?? each.label]),
      ),
  )
  const titleOf = (prompt: Prompt) =>
    titles().get(prompt.conversationId) || `#${prompt.conversationId}`

  createEffect(open, (isOpen) => {
    if (!isOpen) return
    refresh()
    setQuery('')
    setSelected(undefined)
    origin = takeOrigin()
    returnTo = undefined
  })

  const choose = (prompt: Prompt) => {
    const box = origin?.isConnected ? origin : undefined
    const conversation = box ? undefined : shown()
    if (!box && conversation !== undefined) fillComposer(conversation, prompt.text)
    returnTo = box ?? boxOf(conversation)
    setOpen(false)
    requestAnimationFrame(() => {
      const target = returnTo
      if (!target) return
      target.focus()
      if (box) {
        target.select()
        document.execCommand('insertText', false, prompt.text)
      } else target.setSelectionRange(target.value.length, target.value.length)
    })
  }

  const remove = (prompt: Prompt) => {
    const list = matches()
    const index = list.indexOf(prompt)
    const next = list[index + 1] ?? list[index - 1]
    forget(prompt)
    setSelected(next ? keyOf(next) : undefined)
  }

  return (
    <Dialog onOpenChange={setOpen} open={open()}>
      <DialogContent
        class="top-[14%] translate-y-0 gap-0 overflow-hidden p-0 font-mono sm:max-w-4xl"
        data-ui="prompt-history"
        finalFocus={() => returnTo ?? origin}
        showCloseButton={false}
      >
        <DialogTitle class="sr-only">Prompt history</DialogTitle>
        <DialogDescription class="sr-only">
          Search the prompts you sent; Enter puts the chosen one in the composer.
        </DialogDescription>
        <Command
          ref={(element: HTMLElement) =>
            element.addEventListener(
              'keydown',
              (event) => {
                if (event.key !== 'Escape' || event.isComposing) return
                event.preventDefault()
                event.stopPropagation()
                setOpen(false)
              },
              { capture: true },
            )
          }
          autoHighlight={false}
          filter={false}
          loop
          onAction={(value) => {
            const prompt = matches().find((each) => keyOf(each) === value)
            if (prompt) choose(prompt)
          }}
          onQueryChange={(next) => {
            setQuery(next)
            setSelected(undefined)
          }}
          onValueChange={(value) => setSelected(value ?? undefined)}
          query={query()}
          value={active() ? keyOf(active()) : null}
        >
          <CommandInput
            aria-label="Search past prompts"
            class="text-[13px]"
            placeholder="Search past prompts…"
          />
          <div class="flex max-h-[min(26rem,56vh)] min-h-56">
            <CommandList class="max-h-none w-[56%] shrink-0 border-r border-border/60">
              <Show
                when={matches().length > 0}
                fallback={
                  <p class="px-4 py-6 text-center text-[12px] text-muted-foreground">
                    {history().length
                      ? `No past prompt has “${query().trim()}”.`
                      : 'Prompts you send show up here.'}
                  </p>
                }
              >
                <For each={groups()} keyed={(day) => dayKey(day[0].at)}>
                  {(group) => (
                    <CommandGroup heading={dayLabel(group()[0].at)}>
                      <For each={group()} keyed={keyOf}>
                        {(prompt) => (
                          <CommandItem
                            class="text-[12.5px]"
                            label={prompt().text}
                            value={keyOf(prompt())}
                          >
                            <span class="min-w-0 flex-1 truncate">
                              <Highlight query={query()} text={prompt().text.slice(0, ROW_CHARS)} />
                            </span>
                            <span class="w-8 shrink-0 text-right text-[11px] text-muted-foreground/70 tabular-nums">
                              {formatAgo(prompt().at)}
                            </span>
                          </CommandItem>
                        )}
                      </For>
                    </CommandGroup>
                  )}
                </For>
              </Show>
            </CommandList>
            <Show when={active()}>
              {(prompt) => (
                <section
                  aria-label="Prompt preview"
                  class="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4"
                >
                  <div class="flex items-baseline justify-between gap-3 text-[11px] text-muted-foreground">
                    <span class="min-w-0 truncate font-medium">{titleOf(prompt())}</span>
                    <span class="shrink-0 tabular-nums">
                      {dayLabel(prompt().at)} {formatTime(prompt().at)}
                    </span>
                  </div>
                  <p class="font-sans text-[13.5px] leading-relaxed break-words whitespace-pre-wrap text-foreground">
                    <Highlight query={query()} text={prompt().text} />
                  </p>
                  <div class="mt-auto flex justify-end gap-2 pt-2">
                    <Button
                      class="font-mono text-[11.5px] font-normal text-muted-foreground"
                      onClick={() => remove(prompt())}
                      onMouseDown={(event: MouseEvent) => event.preventDefault()}
                      size="xs"
                      variant="ghost"
                    >
                      Delete
                    </Button>
                    <Button
                      class="font-mono text-[11.5px] font-normal"
                      onClick={() => choose(prompt())}
                      size="xs"
                      variant="outline"
                    >
                      Use prompt
                    </Button>
                  </div>
                </section>
              )}
            </Show>
          </div>
          <div class="flex items-center justify-between gap-3 border-t border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground/70">
            <span>
              {matches().length} {matches().length === 1 ? 'prompt' : 'prompts'}
            </span>
            <Hints
              keys={[
                ['↑↓', 'move'],
                ['↵', 'use'],
                ['esc', 'close'],
              ]}
            />
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
