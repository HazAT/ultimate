import { KeyRound } from '@lucide/solid'
import { createMemo, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { useDialog, useModels } from '@/sdk/solid'
import { authLabel, dialogs, openLogin } from './state.web.ts'

function useLogins() {
  const models = useModels()
  return createMemo(() =>
    (models()?.providers ?? []).filter((provider) => provider.status.configured),
  )
}

export function LoginsSummary() {
  const models = useModels()
  const logins = useLogins()
  return (
    <Show when={models()}>
      <Show when={logins().length} fallback={<span class="text-warning">no login yet</span>}>
        {logins().length} {logins().length === 1 ? 'login' : 'logins'}
      </Show>
    </Show>
  )
}

export function Logins() {
  const logins = useLogins()
  const [, setLogin] = useDialog(dialogs.login)
  const open = (provider?: string) =>
    openLogin({ open: () => setLogin(true), close: () => undefined }, provider)
  return (
    <div class="flex flex-col gap-2">
      <div class="flex items-center gap-2 px-3">
        <p class="min-w-0 flex-1 text-[0.7813rem] leading-snug text-muted-foreground">
          Subscriptions and API keys, shared with pi in{' '}
          <span class="font-mono">~/.pi/agent/auth.json</span>.
        </p>
        <Button
          class="h-7 gap-1.5 px-2 font-mono text-[0.7188rem]"
          onClick={() => open()}
          size="sm"
          variant="outline"
        >
          <KeyRound class="size-3.5" /> Log in to a provider
        </Button>
      </div>
      <Show when={logins().length}>
        <ul aria-label="Provider logins" class="divide-y divide-border/60">
          <For each={logins()} keyed={(provider) => provider.id}>
            {(provider) => (
              <li class="flex items-center gap-3 px-3 py-2">
                <span class="size-1.5 shrink-0 rounded-full bg-success" />
                <span class="min-w-0 flex-1 truncate text-[0.8125rem] text-foreground">
                  {provider().name}
                  <span class="ml-1.5 font-mono text-[0.6563rem] text-muted-foreground/60">
                    {provider().id}
                  </span>
                </span>
                <span class="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">
                  {authLabel(provider())}
                </span>
                <Button
                  aria-label={`Manage ${provider().name} login`}
                  class="h-6 px-1.5 font-mono text-[0.6875rem] text-muted-foreground hover:text-foreground"
                  onClick={() => open(provider().id)}
                  size="sm"
                  variant="ghost"
                >
                  Manage
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}
