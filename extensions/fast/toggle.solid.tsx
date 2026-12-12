import { Zap } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { api, cn, errorMessage, ROOT, useAction } from '@/sdk/solid'
import { modelIdOf } from '../models/ui.solid.tsx'
import type { FastModeProps } from '../models/ui.solid.tsx'
import { fastProvider } from './providers.shared.ts'
import { SetAction, StatusAction } from './refs.ts'

export function FastToggle(props: FastModeProps) {
  return (
    <Show when={fastProvider(props.model) && props.model} keyed>
      {(model) => {
        const status = useAction(StatusAction, null, { conversation: ROOT })
        const [error, setError] = createSignal<string>()
        const [pending, setPending] = createSignal(false)
        const editing = () => !!props.setFamilyFast
        const listed = () => status.data()?.models.includes(model) ?? false
        const locked = () => !editing() && status.data()?.project
        const busy = () => pending() || status.loading()
        const scope = () =>
          editing() ? 'Agents in this family' : `All ${modelIdOf(model)} requests`
        const rate = model.startsWith('openai-codex/') ? '2.5× usage' : '2× cost'
        async function toggle(on: boolean) {
          if (props.setFamilyFast) return props.setFamilyFast(on)
          setPending(true)
          setError(undefined)
          try {
            await api.action(SetAction, { model, on })
            await status.refetch()
          } catch (failure) {
            setError(errorMessage(failure))
          } finally {
            setPending(false)
          }
        }
        return (
          <label
            class={cn(
              'flex items-center gap-2 font-sans',
              !editing() && 'mt-1 border-t border-border/70 px-2 pt-2 pb-1',
            )}
          >
            <Zap class="size-3.5 shrink-0 text-muted-foreground" />
            <span class="flex min-w-0 flex-1 flex-col text-[0.7813rem]">
              Fast mode
              <span class="text-[0.6875rem] break-words text-muted-foreground">
                {scope()} · {rate}
              </span>
              <Show when={locked()}>
                <span class="text-[0.6875rem] text-muted-foreground">Set by project settings</span>
              </Show>
              <Show when={editing() ? listed() : props.familyFast}>
                <span class="text-[0.6875rem] text-muted-foreground">
                  {editing() ? 'On for this model in the picker' : 'On for this family in Settings'}
                </span>
              </Show>
              <Show when={error()}>
                {(message) => (
                  <span class="text-[0.6875rem] break-words text-error" role="alert">
                    {message()}
                  </span>
                )}
              </Show>
            </span>
            <Switch
              aria-label={editing() ? 'Fast mode for this family' : 'Fast mode'}
              checked={editing() ? !!props.familyFast : listed()}
              data-pending={busy() ? '' : undefined}
              disabled={props.disabled || locked() || busy() || !status.data()}
              onCheckedChange={(on) => void toggle(on)}
            />
          </label>
        )
      }}
    </Show>
  )
}
