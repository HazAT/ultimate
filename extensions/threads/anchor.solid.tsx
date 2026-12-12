import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { MessageSquareDashed } from '@lucide/solid'
import { createContext, createMemo, Errored, Loading, onCleanup, Show } from 'solid-js'
import { Shimmer } from '@/components/ai/shimmer.solid.tsx'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  createTranscriptFrame,
  EntryView,
  events,
  showSurface,
  switchConversation,
  Transcript,
  useCompact,
  useTranscript,
} from '@/sdk/solid'
import { featureAccent } from '../../lib/conversation-ref.web.ts'
import { offsetEntryId } from '../../lib/ids.shared.ts'

export const AnchorScope = createContext<boolean | null>(null)
export const USER_BUBBLE_BORDER =
  '[&_.is-user]:border-inherit [&_.is-user>div:first-child]:border-inherit [&_.is-user>div:first-child>div:first-child]:border-inherit!'

type Anchor = { entry: EntryRecord; entries: readonly EntryRecord[] }

function resolve(entries: readonly EntryRecord[], id: EntryId): Anchor | undefined {
  const entry = entries.find((item) => item.id === id)
  const message = entry?.model?.[0]
  if (!entry || message?.role !== 'toolResult') return entry && { entry, entries }
  const owner = entries.find((item) => {
    const call = item.model?.[0]
    return (
      item.kind === 'pi.assistant' &&
      call?.role === 'assistant' &&
      call.content.some((part) => part.type === 'toolCall' && part.id === message.toolCallId)
    )
  })
  return owner && { entry: owner, entries }
}

function shownBlocks(entry: EntryRecord, compact: ReturnType<ReturnType<typeof useCompact>>) {
  const message = entry.model?.[0]
  if (entry.kind !== 'pi.assistant' || message?.role !== 'assistant') return undefined
  const content = message.content
  const visible = (keep: (part: (typeof content)[number]) => boolean) =>
    content.flatMap((part, index) => (keep(part) ? [index] : []))
  if (message.stopReason !== 'toolUse') {
    const blocks = visible((part) => part.type !== 'thinking')
    return blocks.includes(content.length - 1) ? blocks : undefined
  }
  const kept = visible(
    (part) =>
      (part.type === 'text' && !!part.text.trim()) ||
      (part.type === 'toolCall' && (!compact || compact.keeps(part))),
  )
  return kept.length > 0 ? kept : visible((part) => part.type !== 'thinking')
}

export function ThreadAnchor(props: { source: ConversationId; id: EntryId; feature?: string }) {
  const transcript = useTranscript()
  const compact = useCompact()
  const loaded = createMemo(() => resolve(transcript(), props.id))
  const anchor = createMemo((): Anchor | null | Promise<Anchor | null> => {
    const { source, id } = props
    if (loaded()) return loaded()!
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    return api
      .history(source, offsetEntryId(id, 1), controller.signal)
      .then((page) => resolve(page.entries, id) ?? null)
  })
  const accent = () => (props.feature ? featureAccent(props.feature) : undefined)
  return (
    <div class="min-w-0" data-feature={props.feature} data-thread-anchor={String(props.id)}>
      <Errored fallback={() => <Missing id={props.id} source={props.source} />}>
        <Loading
          fallback={
            <Shimmer as="p" class="font-mono text-[0.6875rem]">
              {`loading message #${props.id}…`}
            </Shimmer>
          }
          on={[props.source, props.id]}
        >
          <Show when={anchor()} fallback={<Missing id={props.id} source={props.source} />}>
            {(found) => {
              const { frame } = createTranscriptFrame(() => found().entries)
              const isUser = () => found().entry.kind === 'pi.user'
              return (
                <div
                  class={cn(
                    'min-w-0',
                    accent() &&
                      (isUser()
                        ? [accent()!.border, USER_BUBBLE_BORDER]
                        : ['rounded-lg border px-3.5 py-2.5 [&>section]:mt-0', accent()!.border]),
                  )}
                  data-thread-anchor-frame=""
                >
                  <AnchorScope value={true}>
                    <Transcript value={frame}>
                      <EntryView
                        blocks={shownBlocks(found().entry, compact())}
                        entry={found().entry}
                      />
                    </Transcript>
                  </AnchorScope>
                </div>
              )
            }}
          </Show>
        </Loading>
      </Errored>
    </div>
  )
}

function Missing(props: { source: ConversationId; id: EntryId }) {
  return (
    <p
      class="flex min-w-0 items-center gap-2 rounded-lg border border-dashed border-border/70 px-3 py-2.5 font-mono text-[0.6875rem] text-muted-foreground"
      data-thread-anchor-missing
    >
      <MessageSquareDashed aria-hidden="true" class="size-3.5 shrink-0" />
      <span class="min-w-0 truncate">Message #{props.id} could not be shown here</span>
      <Button
        aria-label={`Open message #${props.id} in #${props.source}`}
        class="ml-auto h-auto shrink-0 p-0 font-mono text-[0.6875rem] font-normal text-foreground/80 hover:text-foreground"
        onClick={() => {
          events.emit('messages:open', {
            conversation: props.source,
            entry: props.id,
          })
          showSurface('agent')
          switchConversation(props.source)
        }}
        size={null}
        variant={null}
      >
        Open in #{props.source}
      </Button>
    </p>
  )
}

export function RepliesDivider(props: { count: number; feature?: string }) {
  const accent = () => (props.feature ? featureAccent(props.feature) : undefined)
  return (
    <div
      class="flex min-w-0 items-center gap-3 font-mono text-[0.6875rem] text-muted-foreground"
      data-feature={props.feature}
      data-thread-replies-divider={props.count}
      data-ui="transcript-meta"
    >
      <span class={cn('shrink-0', accent()?.text)}>
        {props.count === 1 ? '1 reply' : `${props.count} replies`}
      </span>
      <hr aria-hidden="true" class="h-px flex-1 border-0 border-t border-border/70" />
    </div>
  )
}
