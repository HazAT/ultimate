import type { ConversationId } from '@earendil-works/pi-durable'
import { ArrowUpRight } from '@lucide/solid'
import { cn } from 'cn'
import { createEffect, createMemo, createSignal, Show, useContext } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  ComposerRedirect,
  composerDraft,
  defineWebExtension,
  renderEntry,
  ROOT,
  showSurface,
  switchConversation,
  useConversationId,
  useDocOf,
  UserView,
} from '@/sdk/solid'
import type { ComposerTarget, SolidComposerProps, SolidEntryProps } from '@/sdk/solid'
import { ConversationRef } from '../conversations/ui.solid.tsx'
import { SideChatSessionDoc } from '../side-chat/ui.solid.tsx'
import { StandingDoc } from '../subagents/ui.solid.tsx'
import { addressedToUltimate, InputEntry, SentEntry } from './entries.shared.ts'
import { SendAction } from './refs.ts'
import type { ToUltimateInput, ToUltimateSent } from './refs.ts'
import type { EntryRecord } from '@earendil-works/pi-durable'

function useDraftText(id: () => ConversationId | undefined) {
  const [text, setText] = createSignal('')
  createEffect(id, (shown) => {
    const read = () => setText(shown === undefined ? '' : composerDraft(shown).text)
    read()
    return shown === undefined ? undefined : composerDraft(shown).subscribe(read)
  })
  return text
}

function useAddressed() {
  const id = useConversationId()
  const standing = useDocOf(() => ROOT, StandingDoc)
  const sides = useDocOf(() => ROOT, SideChatSessionDoc)
  const text = useDraftText(id)
  return createMemo(() => {
    const shown = id()
    const ultimate = standing()?.ultimate
    return (
      shown !== undefined &&
      ultimate !== undefined &&
      shown !== ultimate &&
      !sides()?.forks?.includes(shown) &&
      addressedToUltimate(text())
    )
  })
}

const targets = new WeakSet<ComposerTarget>()

function open(id: ConversationId) {
  showSurface('agent')
  switchConversation(id)
}

function ToUltimateComposer(props: SolidComposerProps) {
  const id = useConversationId()
  const outer = useContext(ComposerRedirect)
  const addressed = useAddressed()
  const on = () => addressed() && !outer()
  let key = crypto.randomUUID()
  const target = createMemo((): ComposerTarget | undefined => {
    if (!on()) return outer()
    const ours: ComposerTarget = {
      placeholder: '',
      name: '@ultimate',
      images: true,
      send: async (text, images) => {
        await api.action(SendAction, { key, text, images: [...images] }, { conversationId: id() })
        key = crypto.randomUUID()
      },
    }
    targets.add(ours)
    return ours
  })
  return (
    <div
      class={cn(
        '[&_form]:transition-[border-color] [&_form]:duration-300 motion-reduce:[&_form]:transition-none',
        on() &&
          '[&_form]:border-dashed [&_form]:border-brand/60 [&_form]:focus-within:border-brand/80',
      )}
    >
      <ComposerRedirect value={target}>{props.core}</ComposerRedirect>
    </div>
  )
}

function Hint() {
  const target = useContext(ComposerRedirect)
  const ours = () => {
    const current = target()
    return current !== undefined && targets.has(current)
  }
  return (
    <Show when={ours()}>
      <span class="min-w-0 truncate text-muted-foreground/70" data-ui="to-ultimate-hint">
        <span class="text-brand pointer-coarse:hidden">↵ </span>sends to @ultimate, not here
      </span>
    </Show>
  )
}

function SentLine(props: { entry: EntryRecord & { data: ToUltimateSent } }) {
  const first = () => props.entry.data.text.split('\n')[0]
  const images = () => props.entry.data.images ?? 0
  return (
    <div
      class="mt-3 flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-muted-foreground first:mt-0"
      data-to-ultimate-sent={props.entry.id}
    >
      <ArrowUpRight aria-hidden="true" class="size-3 shrink-0 text-brand" />
      <span class="shrink-0">Sent to @ultimate:</span>
      <span class="min-w-0 truncate text-foreground/80" title={props.entry.data.text}>
        {first()}
      </span>
      <Show when={images()}>
        <span class="shrink-0">
          · {images()} image{images() === 1 ? '' : 's'}
        </span>
      </Show>
      <Button
        aria-label={`Open @ultimate, where this went (entry ${props.entry.id})`}
        class="shrink-0 rounded-sm font-mono text-[11px] font-normal text-brand hover:underline"
        onClick={() => open(props.entry.data.to)}
        size={null}
        variant={null}
      >
        open
      </Button>
    </div>
  )
}

function InputBubble(props: {
  entry: EntryRecord & { data: ToUltimateInput }
  core: SolidEntryProps['core']
}) {
  const message = () => {
    const first = props.entry.model?.[0]
    return first?.role === 'user' ? first : undefined
  }
  return (
    <div class="mt-3 first:mt-0" data-to-ultimate-input={props.entry.id}>
      <div class="flex justify-end">
        <Button
          aria-label={`Open #${props.entry.data.from}, where you typed this (entry ${props.entry.id})`}
          class="flex max-w-full min-w-0 items-center gap-1 rounded-sm px-0.5 font-mono text-[11px] font-normal text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => open(props.entry.data.from)}
          size={null}
          title={`Open #${props.entry.data.from}, where you typed this`}
          variant={null}
        >
          <span class="shrink-0">typed in</span>
          <ConversationRef id={props.entry.data.from} />
        </Button>
      </div>
      <Show when={message()} fallback={props.core}>
        {(typed) => <UserView entry={props.entry} message={typed()} text={props.entry.data.text} />}
      </Show>
    </div>
  )
}

export default defineWebExtension({
  slots: { 'composer.top': [Hint] },
  composer: ToUltimateComposer,
  entries: {
    [InputEntry.kind]: renderEntry(InputEntry, InputBubble),
    [SentEntry.kind]: renderEntry(SentEntry, SentLine),
  },
  compact: {
    when: (conversation, docs) =>
      (docs[StandingDoc.kind] as { ultimate?: number } | null | undefined)?.ultimate ===
      conversation.id,
    docs: [StandingDoc.kind],
    thread: (row) => InputEntry.is(row.entry) || 'hidden',
  },
})
