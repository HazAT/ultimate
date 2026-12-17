import { RefreshCw } from '@lucide/solid'
import { createEffect, createMemo, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { ROOT, keepLast, refreshModels, useAction, useModels } from '@/sdk/solid'
import { StatusAction } from './refs.ts'
import type { ClaudeStatus } from './refs.ts'

function title(status: ClaudeStatus | undefined, failed: boolean) {
  if (failed) return 'Status check failed'
  if (!status?.available) return 'CLI not installed'
  if (!status.loggedIn) return 'Login not confirmed'
  return status.subscription ? 'Subscription connected' : 'CLI connected · no subscription reported'
}

const useStatus = () => useAction(StatusAction, null, { conversation: ROOT, onError: keepLast })

export function ClaudeCodeSummary() {
  const status = useStatus()
  const models = useModels()
  const found = () => models()?.providers.find((provider) => provider.id === 'claude-code')?.status
  const known = () =>
    found()?.configured
      ? /^Claude Code (?!CLI$)\S/.test(found()?.label ?? '')
        ? 'subscription connected'
        : 'cli connected'
      : 'checking…'
  return (
    <Show when={status.data() || status.error()} fallback={known()}>
      <span class={status.data()?.loggedIn ? undefined : 'text-warning'}>
        {title(status.data(), !!status.error()).toLowerCase()}
      </span>
    </Show>
  )
}

export function ClaudeCode() {
  const status = useStatus()
  const answer = createMemo(status.data)
  createEffect(answer, (data) => void (data && refreshModels()))
  return (
    <div class="space-y-5 px-3 text-[0.8125rem]">
      <p class="text-muted-foreground">
        An experimental provider: Claude owns the login, Ultimate owns the conversation and tool
        execution.
      </p>
      <section class="space-y-3">
        <p aria-live="polite" class="font-medium">
          {status.loading() ? 'Checking CLI…' : title(status.data(), !!status.error())}
        </p>
        <Show when={status.error()}>
          <p class="text-muted-foreground">
            Could not refresh provider availability. Try again; check the CLI in a terminal if this
            persists.
          </p>
        </Show>
        <Button
          disabled={status.loading()}
          onClick={() => status.refetch()}
          size="sm"
          variant="outline"
        >
          <RefreshCw class="size-3.5" /> Refresh Claude Code status
        </Button>
      </section>
      <section class="space-y-3">
        <h3 class="section-label">In your terminal</h3>
        <p>Install Claude Code if needed, then sign in outside Ultimate:</p>
        <pre class="overflow-x-auto rounded-md border border-border/70 bg-muted/30 p-3 text-xs">
          <code>
            npm install -g @anthropic-ai/claude-code{'\n'}claude auth login{'\n'}claude auth status
          </code>
        </pre>
        <p class="text-muted-foreground">
          Refresh after login, then select a Claude Code model in the model picker. An unconfirmed
          login can also mean the CLI returned an unreadable status.
        </p>
      </section>
    </div>
  )
}
