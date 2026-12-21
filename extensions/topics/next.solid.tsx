import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { createEffect, createMemo, onSettled, Show, useContext } from 'solid-js'
import type { Accessor } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import {
  api,
  ComposerRedirect,
  errorMessage,
  insertIntoComposer,
  notify,
  useConversation,
  useDoc,
  usePageVisible,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import { isInput } from '../../lib/entries.shared.ts'
import { NextDoc, NextSeenAction } from './refs.ts'

function useNextPrompt() {
  const conversation = useConversation()
  const next = useDoc(NextDoc)
  return createMemo(() => {
    const suggestion = next()?.suggestion
    const { busy, entries } = conversation()
    if (!suggestion || busy) return undefined
    const { after, text } = suggestion
    const overtaken = entries.some(
      (entry) => entry.id > after && (isInput(entry) || entry.kind === 'pi.assistant'),
    )
    return overtaken ? undefined : { after, text }
  })
}

export function nextPlaceholder(
  _input: Accessor<{ conversation: ConversationId; busy: boolean }>,
): Accessor<string | undefined> {
  const next = useNextPrompt()
  return () => next()?.text
}

export function AcceptNext() {
  const conversation = useConversation()
  const next = useNextPrompt()
  const redirect = useContext(ComposerRedirect)
  const visible = usePageVisible()
  const offered = createMemo(() => {
    const id = conversation().id
    const suggestion = redirect() ? undefined : next()
    return id !== undefined && suggestion ? { conversation: id, ...suggestion } : undefined
  })
  let anchor: HTMLSpanElement | undefined
  const count = (seen: { conversation: ConversationId; after: EntryId; accepted?: true }) =>
    api.action(NextSeenAction, seen).catch((error: unknown) =>
      notify({
        level: 'error',
        message: `The suggestion was not counted: ${errorMessage(error)}`,
      }),
    )
  const editor = () =>
    anchor?.closest('[data-ui="composer"]')?.querySelector<HTMLTextAreaElement>('textarea')

  createEffect(
    () => (visible() ? offered() : undefined),
    (shown) => {
      if (!shown || editor()?.value || writerNow() === 'agent') return
      const { conversation: id, after } = shown
      void writingAs('app', () => count({ conversation: id, after }))
    },
  )

  const accept = () => {
    const suggestion = offered()
    if (!suggestion) return
    const { conversation: id, after, text } = suggestion
    insertIntoComposer(id, text)
    editor()?.focus()
    void count({ conversation: id, after, accepted: true })
  }

  onSettled(() => {
    const composer = anchor?.closest<HTMLElement>('[data-ui="composer"]')
    const onKeyDown = (event: KeyboardEvent) => {
      const plainTab =
        event.key === 'Tab' &&
        !(event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.isComposing)
      const field = editor()
      if (!plainTab || event.target !== field || field?.value || !offered()) return
      event.preventDefault()
      accept()
    }
    composer?.addEventListener('keydown', onKeyDown, { capture: true })
    return () => composer?.removeEventListener('keydown', onKeyDown, { capture: true })
  })

  return (
    <span
      class="hidden shrink-0 group-has-[:placeholder-shown]/keel:contents"
      ref={(element) => {
        anchor = element
      }}
    >
      <Show when={offered()}>
        <Button
          aria-label="Use the suggested prompt"
          class="h-7 shrink-0 gap-1.5 rounded-md px-2 font-mono text-[0.7188rem] font-normal text-muted-foreground hover:text-foreground pointer-coarse:h-9"
          onClick={(_event, { source }) => writingAs(source, accept)}
          size={null}
          data-claims-tab
          title="Put the suggested prompt in the box; it is not sent"
          variant="ghost"
        >
          <Kbd class="h-4 px-1 font-mono text-[0.625rem] pointer-coarse:hidden">⇥ Tab</Kbd>
          use suggestion
        </Button>
      </Show>
    </span>
  )
}
