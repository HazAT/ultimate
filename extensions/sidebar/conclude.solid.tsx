import type { ConversationId } from '@earendil-works/pi-durable'
import { createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { api, errorMessage, notify, plural, useSystem, writerNow, writingAs } from '@/sdk/solid'
import type { KeptWork } from '../conversations/types.ts'
import { PendingAction } from '../workspaces/refs.ts'

type Warning = {
  id: ConversationId
  work?: KeptWork[]
  failure?: string
  stops?: string
  keeps?: string
}

export function useConclude(options: {
  conclude: (id: ConversationId) => Promise<void>
  stops?: (id: ConversationId) => string | undefined
  keeps?: (id: ConversationId) => string | undefined
}) {
  const system = useSystem()
  const [warning, setWarning] = createSignal<Warning>()
  const [error, setError] = createSignal<string>()
  const unlanded = async (id: ConversationId) =>
    system()?.extensions.some((ext) => ext.name === 'workspaces' && ext.enabled)
      ? api.action(PendingAction, { ids: [id] })
      : []
  const ask = async (id: ConversationId) => {
    const who = writerNow()
    setError(undefined)
    const about = () => ({ id, stops: options.stops?.(id), keeps: options.keeps?.(id) })
    let work: KeptWork[]
    try {
      work = await unlanded(id)
    } catch (failure) {
      setWarning({ ...about(), failure: errorMessage(failure) })
      throw failure
    }
    const found = { ...about(), work }
    if (work.length || found.stops) setWarning(found)
    else await writingAs(who, () => options.conclude(id))
  }
  return {
    warning,
    error,
    cancel: () => setWarning(undefined),
    request: (id: ConversationId) =>
      ask(id).catch((failure: unknown) =>
        notify({ level: 'error', message: errorMessage(failure) }),
      ),
    confirm: async (id: ConversationId) => {
      try {
        await options.conclude(id)
        setWarning(undefined)
      } catch (failure) {
        setError(errorMessage(failure))
      }
    },
  }
}

function checkoutText({ id, work, failure }: Warning) {
  if (failure) return `Couldn't check #${id}'s checkout: ${failure}. Conclude anyway?`
  if (!work?.length) return undefined
  const details = work.map((item) => {
    const parts = [
      item.uncommitted > 0 && plural(item.uncommitted, 'uncommitted file'),
      item.unlanded > 0 && plural(item.unlanded, 'unlanded commit'),
    ].filter(Boolean)
    return `#${item.id}${item.id !== id ? ', a subagent,' : ''} has ${parts.join(' and ')}.`
  })
  return `${details.join(' ')} Its checkout is kept until that work lands or is discarded.`
}

export function ConcludeDialog(props: {
  of: ReturnType<typeof useConclude>
  finalFocus?: () => HTMLElement | null
}) {
  const description = () => {
    const warning = props.of.warning()
    return (
      warning && [warning.stops, checkoutText(warning), warning.keeps].filter(Boolean).join(' ')
    )
  }
  return (
    <Dialog
      open={!!props.of.warning()}
      onOpenChange={(open) => {
        if (!open) props.of.cancel()
      }}
    >
      <DialogContent
        class="gap-0 overflow-hidden p-0 sm:max-w-md"
        finalFocus={props.finalFocus}
        showCloseButton={false}
      >
        <div class="px-5 pt-5 pb-4">
          <DialogTitle class="text-[0.875rem] font-medium">
            Conclude #{props.of.warning()?.id}?
          </DialogTitle>
          <DialogDescription class="mt-2 text-[0.8125rem] leading-relaxed break-words">
            {description()}
          </DialogDescription>
          <Show when={props.of.error()}>
            {(error) => (
              <p class="mt-3 font-mono text-[0.75rem] break-words text-error">{error()}</p>
            )}
          </Show>
        </div>
        <div class="flex justify-end gap-2 border-t border-border/70 bg-sidebar px-5 py-3">
          <Button onClick={props.of.cancel} size="sm" variant="ghost">
            Cancel
          </Button>
          <Button
            class="group/conclude"
            size="sm"
            onClick={() => {
              const warning = props.of.warning()
              return warning && props.of.confirm(warning.id)
            }}
          >
            <span class="group-data-pending/conclude:hidden">Conclude</span>
            <span class="hidden group-data-pending/conclude:inline">Concluding…</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
