import type { ConversationId, EntryId, EntryRecord } from '@earendil-works/pi-durable'
import { createMemo, Errored, For, Loading, onCleanup, Show } from 'solid-js'
import { ToolImage } from '@/components/ai/tool.solid.tsx'
import { api, useTranscript } from '@/sdk/solid'
import { imagesOf } from '../../lib/entries.shared.ts'
import { offsetEntryId } from '../../lib/ids.shared.ts'

export function InputImages(props: { entry: EntryRecord }) {
  return <Thumbnails images={imagesOf(props.entry)} />
}

export function MessageImages(props: {
  conversation: ConversationId
  entry: EntryId
  label?: string
}) {
  const transcript = useTranscript()
  const loaded = createMemo(() =>
    transcript().find(
      (item) => item.conversationId === props.conversation && item.id === props.entry,
    ),
  )
  const entry = createMemo(() => {
    const { conversation, entry: id } = props
    if (loaded()) return loaded()
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    return api
      .history(conversation, offsetEntryId(id, 1), controller.signal, id)
      .then((page) => page.entries.find((item) => item.id === id))
  })
  return (
    <Errored fallback={null}>
      <Loading fallback={null} on={[props.conversation, props.entry]}>
        <Thumbnails images={imagesOf(entry())} label={props.label} />
      </Loading>
    </Errored>
  )
}

function Thumbnails(props: {
  images: readonly { data: string; mimeType: string }[]
  label?: string
}) {
  const alt = (index: number) =>
    props.label
      ? props.images.length > 1
        ? `${props.label} (${index + 1})`
        : props.label
      : `Forwarded image ${index + 1}`
  return (
    <Show when={props.images.length}>
      <div class="border-t border-border/60 px-3 py-2">
        <div class="flex flex-wrap gap-2">
          <For each={props.images} keyed={false}>
            {(image, index) => <ToolImage alt={alt(index)} image={image()} />}
          </For>
        </div>
        <Show when={props.label}>
          {(label) => (
            <p class="mt-1.5 truncate font-mono text-[11px] text-muted-foreground">{label()}</p>
          )}
        </Show>
      </div>
    </Show>
  )
}
