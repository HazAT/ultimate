import { Check, Copy } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  column,
  errorMessage,
  ROOT,
  useAction,
  useConversationId,
  useCopy,
  useDocOf,
  useSystem,
} from '@/sdk/solid'
import type { SolidComposerProps } from '@/sdk/solid'
import { StandingDoc } from '../subagents/refs.ts'
import { DismissAction, ShowAction } from './refs.ts'

const PI_ROAM_URL = 'https://github.com/HazAT/ultimate/tree/roam#install'

function CopyLine(props: { text: string }) {
  const { copied, copy } = useCopy()
  return (
    <Button
      aria-label={`Copy: ${props.text}`}
      class="mt-1 flex h-auto max-w-full items-center justify-start gap-2 rounded-sm bg-muted/60 px-2 py-1 text-left font-mono text-xs font-normal whitespace-normal text-foreground hover:bg-muted"
      onClick={() => copy(props.text)}
      size={null}
      variant={null}
    >
      <span class="min-w-0 break-words">{props.text}</span>
      <Show when={copied()} fallback={<Copy class="size-3 shrink-0 text-muted-foreground" />}>
        <Check class="size-3 shrink-0 text-success" />
      </Show>
    </Button>
  )
}

export function Farewell(props: { project: string; onDismiss: () => Promise<unknown> }) {
  const [error, setError] = createSignal<string>()
  const dismiss = async () => {
    const save = props.onDismiss
    setError(undefined)
    try {
      await save()
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }
  return (
    <section
      aria-label="Ultimate is moving to Pi Roam"
      class="flex max-h-[45dvh] flex-col rounded-md border border-border/80 bg-card/60 px-3 py-2.5 text-[0.8125rem] leading-relaxed text-foreground/80"
    >
      <div class="min-h-0 overflow-y-auto">
        <h2 class="font-medium text-foreground">Ultimate is moving to Pi Roam</h2>
        <p>
          Thanks for using Ultimate. Development continues on Pi Roam. This app will stay available
          on the <code class="font-mono text-xs text-foreground">durable</code> branch via{' '}
          <code class="font-mono text-xs whitespace-nowrap text-foreground">npx ultimate@1</code>.
        </p>
        <p class="mt-2">
          To bring this project along, install it from a terminal on the computer this app runs on:
        </p>
        <CopyLine text="npx ultimate@latest" />
        <p class="mt-2">Then open the project in Pi Roam and tell its @ultimate:</p>
        <CopyLine text={`Adopt the old project ${props.project}.`} />
        <p class="mt-1 text-xs text-muted-foreground">
          It takes over useful decisions and memories, not whole chats or code. Nothing here
          changes.
        </p>
      </div>
      <div class="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <a
          class="text-xs underline underline-offset-2 hover:text-foreground"
          href={PI_ROAM_URL}
          rel="noreferrer"
          target="_blank"
        >
          About Ultimate for Pi Roam ↗
        </a>
        <Button onClick={dismiss} size="xs" variant="outline">
          Keep using this app
        </Button>
      </div>
      <Show when={error()}>
        {(message) => (
          <p class="mt-1 shrink-0 text-xs text-destructive" role="alert">
            Could not save that, so this card stays: {message()}
          </p>
        )}
      </Show>
    </section>
  )
}

export function FarewellComposer(props: SolidComposerProps) {
  const show = useAction(ShowAction, null, { conversation: ROOT, focus: true })
  const standing = useDocOf(() => ROOT, StandingDoc)
  const conversation = useConversationId()
  const system = useSystem()
  const project = () =>
    show.data() && conversation() !== undefined && conversation() === standing()?.ultimate
      ? system()?.project.name
      : undefined
  const dismiss = async () => {
    await api.action(DismissAction)
    await show.refetch()
  }
  return (
    <>
      <Show when={project()}>
        {(name) => (
          <div class={cn(column(props.dock), 'pb-1.5')}>
            <Farewell onDismiss={dismiss} project={name()} />
          </div>
        )}
      </Show>
      {props.core}
    </>
  )
}
