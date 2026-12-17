import { CheckIcon, CircleIcon, X } from '@lucide/solid'
import { createEffect, createMemo, createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import {
  api,
  errorMessage,
  runCommand,
  uncoveredComposer,
  useAgent,
  useCommands,
  useConversationId,
  useDialog,
  useModels,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import { DEFAULT_FAMILY, RECOMMENDED_MODELS } from '../../lib/families.shared.ts'
import { nextTurn } from '../../lib/timers.shared.ts'
import { SetDefaultAction } from '../models/refs.ts'
import {
  modelDialogs,
  refreshFamilies,
  runsOn,
  useFamilies,
  usePicks,
} from '../models/ui.solid.tsx'
import { FirstRunDoneAction } from './refs.ts'
import { modelTitle } from './model-title.web.ts'

const row =
  'grid grid-cols-[auto_1fr_auto] items-center gap-3 p-4 max-[30rem]:grid-cols-[auto_1fr] max-[30rem]:gap-y-2'
const rowButton = 'max-[30rem]:col-start-2 max-[30rem]:justify-self-start'

const plan = (label: string) => {
  const name = label.replace(/^Claude Code\s*/, '')
  return name && name !== 'CLI' ? `, ${name[0].toUpperCase()}${name.slice(1)} plan` : ''
}

export function FirstRun(props: {
  open: boolean
  onDone: (skipped: boolean) => void | Promise<void>
}) {
  const models = useModels()
  const conversationId = useConversationId()
  const agent = useAgent()
  const commands = useCommands()
  const families = useFamilies()
  const named = (name: string | undefined) =>
    models()?.models.find((m) => `${m.provider}/${m.id}` === name)
  const own = () => {
    const model = agent().model
    return model && `${model.provider}/${model.modelId}`
  }
  const picks = usePicks()
  const openingPickCount = createMemo<number | undefined>((previous) =>
    props.open ? (previous ?? picks()) : undefined,
  )
  const pickedInDialog = () => openingPickCount() !== undefined && openingPickCount() !== picks()
  const fallback = () => families()?.families.find((family) => family.name === DEFAULT_FAMILY)
  const unconfiguredModelSuggestion = () => {
    const family = fallback()
    return family && !runsOn(family)
      ? (RECOMMENDED_MODELS.map(named).find((m) => m?.available) ??
          models()?.models.find((m) => m.available))
      : undefined
  }
  const defaultToSave = createMemo(() =>
    pickedInDialog() ? named(own()) : unconfiguredModelSuggestion(),
  )
  const model = createMemo(() => defaultToSave() ?? named(own()))
  const connected = () => models()?.providers.some((p) => p.status.configured)
  const opus = () =>
    models()?.models.find((m) => m.provider === 'claude-code' && m.id === 'claude-opus-5-5')
  const claudeCode = () =>
    models()?.providers.find((p) => p.id === 'claude-code' && p.status.configured)?.status.label
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  let body: HTMLDivElement | undefined
  let opener: string | undefined
  const next = createMemo(() =>
    !connected() ? 'auth.login' : !model()?.available ? 'model.pick' : 'continue',
  )
  const [login] = useDialog(modelDialogs.login)
  const [picker] = useDialog(modelDialogs.picker)
  const covered = createMemo(() => login() || picker())
  const primary = () =>
    body?.querySelector<HTMLButtonElement>(`[data-onboarding-command="${next()}"]`)
  createEffect(
    () => ({ covered: covered(), next: next(), open: props.open }),
    (state, before) => {
      if (!before || !state.open || state.covered || before.covered || before.next === state.next)
        return undefined
      const active = document.activeElement
      const here = !active || active === document.body || body?.contains(active)
      if (!here) return undefined
      const command = state.next
      return nextTurn(() =>
        body?.querySelector<HTMLButtonElement>(`[data-onboarding-command="${command}"]`)?.focus(),
      )
    },
  )
  const finish = async (skipped: boolean) => {
    if (busy()) return
    const source = writerNow()
    const save = defaultToSave()
    setBusy(true)
    try {
      if (!skipped && save) {
        await api.action(
          SetDefaultAction,
          { model: `${save.provider}/${save.id}` },
          { conversationId: conversationId() },
        )
        await refreshFamilies()
      }
      const done = props.onDone
      await writingAs(source, () => api.action(FirstRunDoneAction))
      await writingAs(source, () => done(skipped))
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }
  const has = (id: string) => commands().some((command) => command.id === id)
  return (
    <Dialog
      open={props.open && !covered()}
      closeOnOutsidePress={false}
      onOpenChange={(isOpen) => {
        if (!isOpen && !covered()) void finish(true)
      }}
    >
      <DialogContent
        inline
        class="gap-5 sm:max-w-xl"
        data-showme-dismiss
        ref={body}
        showCloseButton={false}
        initialFocus={() => {
          const id = opener
          opener = undefined
          return (
            (id && body?.querySelector<HTMLButtonElement>(`[data-onboarding-command="${id}"]`)) ||
            primary()
          )
        }}
        finalFocus={() => (props.open ? null : uncoveredComposer())}
      >
        <header>
          <span class="font-mono text-xs tracking-[0.3em] text-brand">ULTIMATE</span>
          <DialogTitle class="mt-5 text-[1.375rem]">Get ready</DialogTitle>
          <DialogDescription class="mt-2">
            Two steps and Ultimate can start working in this folder.
          </DialogDescription>
        </header>
        <ul
          aria-live="polite"
          class="divide-y divide-border rounded-lg border border-border bg-card"
        >
          <li class={row}>
            <Show when={connected()} fallback={<CircleIcon class="size-4 text-muted-foreground" />}>
              <CheckIcon class="size-4 text-success" />
            </Show>
            <span class="min-w-0 text-sm">
              Connect a model provider
              <Show when={claudeCode()}>
                {(label) => (
                  <span class="mt-1 block text-xs text-muted-foreground">
                    Found your Claude Code login{plan(label())}. Ultimate uses it, nothing to set
                    up.
                  </span>
                )}
              </Show>
            </span>
            <Show when={has('auth.login')}>
              <Button
                class={rowButton}
                size="sm"
                variant="outline"
                data-onboarding-command="auth.login"
                onClick={() => {
                  opener = 'auth.login'
                  runCommand(opener)
                }}
              >
                {connected() ? 'Manage' : 'Connect'}
              </Button>
            </Show>
          </li>
          <li class={row}>
            <Show
              when={model()?.available}
              fallback={<CircleIcon class="size-4 text-muted-foreground" />}
            >
              <CheckIcon class="size-4 text-success" />
            </Show>
            <span class="min-w-0 text-sm">
              Choose a model
              <span class="mt-1 block truncate font-mono text-xs text-muted-foreground">
                {model() ? modelTitle(model()!, models()?.providers ?? []) : 'No model chosen yet'}
              </span>
              <span class="mt-1 block text-xs text-muted-foreground">
                <Show
                  when={model() && model()!.contextWindow < 1_000_000}
                  fallback="1M+ context recommended for @ultimate."
                >
                  {Math.round(model()!.contextWindow / 1000)}k context. @ultimate works best with
                  1M+.
                </Show>
              </span>
              <Show when={defaultToSave()}>
                <span class="mt-1 block text-xs text-muted-foreground">
                  @ultimate, new conversations and branches start on it, thinking high.
                </span>
              </Show>
              <Show when={model()?.provider !== 'claude-code' || model()?.id !== 'claude-opus-5-5'}>
                <span class="mt-1 block text-xs text-muted-foreground">
                  Recommended: Opus 5.5 through Claude Code.
                  <Show when={!opus()?.available && has('claude-code.panel')}>
                    {' '}
                    <Button
                      size={null}
                      variant={null}
                      class="inline text-xs font-normal underline underline-offset-2 hover:text-foreground"
                      onClick={() => runCommand('claude-code.panel')}
                    >
                      Set up Claude Code
                    </Button>
                  </Show>
                </span>
              </Show>
            </span>
            <Show when={has('model.pick')}>
              <Button
                class={rowButton}
                size="sm"
                variant="outline"
                data-onboarding-command="model.pick"
                onClick={() => {
                  opener = 'model.pick'
                  runCommand(opener)
                }}
              >
                {model()?.available ? 'Change' : 'Choose'}
              </Button>
            </Show>
          </li>
        </ul>
        <Show when={error()}>
          <p class="text-xs text-error">{error()}</p>
        </Show>
        <footer class="flex justify-end border-t border-border pt-3">
          <Button
            size="sm"
            aria-label="Continue from Get ready"
            data-onboarding-command="continue"
            disabled={busy() || !connected() || !model()?.available || !families()}
            onClick={() => finish(false)}
          >
            Continue
          </Button>
        </footer>
        <DialogClose
          aria-label="Close Get ready"
          class="absolute top-4 right-4 rounded-xs opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden"
        >
          <X class="size-4" aria-hidden="true" />
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}
