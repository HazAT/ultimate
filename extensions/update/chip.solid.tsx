import { ArrowDown, Check, LoaderCircle, RefreshCw, TriangleAlert } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Popover, PopoverContent } from '@/components/ui/popover.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Switch as SettingSwitch } from '@/components/ui/switch.solid.tsx'
import { StatusPopoverTrigger } from '@/components/ui/status-trigger.solid.tsx'
import {
  api,
  cn,
  errorMessage,
  events,
  formatAgo,
  keepLast,
  ROOT,
  showSurface,
  switchConversation,
  useAction,
  useRestart,
  useSystem,
  writingAs,
} from '@/sdk/solid'
import { itemOf } from './item.web.ts'
import {
  CheckAction,
  MergeAction,
  RemotesAction,
  SetAutoRestartAction,
  SetChannelAction,
  StateAction,
  UpdateAction,
  UpdateRemoteAction,
  UpgradeAction,
} from './refs.ts'
import type { Channel, Layers, RemoteMachineUpdate, UpdateResult, UpdateState } from './refs.ts'

const short = (root: string) => root.replace(/^\/(?:home|Users)\/[^/]+/, '~')
const layerLabels = { live: 'extensions, web', core: 'server', lockfile: 'lockfile', bin: 'bin' }
const layerKeys = ['live', 'core', 'lockfile', 'bin'] as const
const actionClass = 'h-7 font-sans text-[0.75rem]'
const spinner = () => <LoaderCircle class="size-3 animate-spin" />
const versionOf = (version?: string) => (version ? `v${version.replace(/^v/, '')}` : undefined)
const behindLabelOf = (state: UpdateState) =>
  `${state.targetTag ?? `${state.behind} new`} · ${state.migrations?.length ? 'upgrade' : 'update'}`
const updatedOf = (state: UpdateState) => (state.behind === 0 ? state.updated : undefined)
const owesInstallOrRestart = (state: UpdateState) =>
  !state.behind && (state.install || state.restart)

const useUpdateState = () =>
  useAction(StateAction, null, { conversation: ROOT, onError: keepLast, every: 60_000 })

function useUpdateControls(refetch: () => Promise<unknown>) {
  const [busy, setBusy] = createSignal(false)
  const [checking, setChecking] = createSignal(false)
  const [switching, setSwitching] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const track = async (set: (on: boolean) => void, work: () => Promise<void>) => {
    set(true)
    setError(undefined)
    try {
      await work()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      set(false)
    }
  }
  const handoff = (action: typeof MergeAction | typeof UpgradeAction, source: string) =>
    track(setBusy, async () => {
      const { id } = await api.action(action, null, { conversationId: ROOT })
      writingAs(source, () => {
        events.emit('ultimate:sent', { conversationId: id })
        showSurface('agent')
        switchConversation(id)
      })
    })
  return {
    busy,
    checking,
    switching,
    error,
    check: () =>
      track(setChecking, async () => {
        await api.action(CheckAction, null, { conversationId: ROOT })
        await refetch()
      }),
    run: () =>
      track(setBusy, async () => {
        try {
          await api.action(UpdateAction, null, { conversationId: ROOT })
        } finally {
          void refetch()
        }
      }),
    setChannel: (channel: Channel) =>
      track(setSwitching, async () => {
        await api.action(SetChannelAction, { channel }, { conversationId: ROOT })
        await refetch()
      }),
    merge: (source: string) => handoff(MergeAction, source),
    upgrade: (source: string) => handoff(UpgradeAction, source),
  }
}

type UpdateControls = ReturnType<typeof useUpdateControls>

function Touches(props: { layers: Layers }) {
  return (
    <span>
      <For each={layerKeys.filter((layer) => props.layers[layer])}>
        {(layer, index) => (
          <>
            {index() > 0 && ' · '}
            <span class={layer === 'live' ? undefined : 'text-warning'}>{layerLabels[layer]}</span>
          </>
        )}
      </For>
    </span>
  )
}

function AfterLine(props: { children: JSX.Element; warning?: boolean }) {
  return (
    <li class="flex gap-1.5">
      <span class="text-muted-foreground">·</span>
      <span class={cn('min-w-0', props.warning && 'text-warning')}>{props.children}</span>
    </li>
  )
}

function After(props: { layers: Layers; install?: UpdateResult & { ok: true } }) {
  return (
    <ul class="space-y-0.5">
      <Show when={props.layers.live}>
        <AfterLine>extensions and web reload by themselves</AfterLine>
      </Show>
      <Show when={props.layers.core || props.layers.lockfile}>
        <AfterLine warning>
          restart this Ultimate ({props.layers.core ? 'server changed' : 'packages changed'}), and
          every other one running from this clone
        </AfterLine>
      </Show>
      <Show when={props.layers.lockfile && props.install?.install !== 'done'}>
        <AfterLine>
          {props.install?.install === 'failed' ? 'pnpm install failed' : 'pnpm install'}
        </AfterLine>
      </Show>
      <Show when={props.layers.bin}>
        <AfterLine warning>
          bin/ changed: restart the supervisor (systemctl --user restart ultimate, or launchctl
          kickstart -k gui/$UID/com.ultimate.app)
        </AfterLine>
      </Show>
    </ul>
  )
}

function ChannelSwitch(props: { state: UpdateState; controls: UpdateControls }) {
  return (
    <Show
      when={!props.state.devCheckout}
      fallback={
        <span
          class="rounded border border-border/70 px-1.5 py-0.5 font-mono text-[0.6563rem] text-muted-foreground"
          data-update-dev
          title={`Dev checkout tracks origin/${props.state.branch ?? 'main'}`}
        >
          dev
        </span>
      }
    >
      <SegmentedControl<Channel>
        aria-label="Update channel"
        class="p-px"
        data-agent-confirm="Changes the Ultimate release channel in ~/.ultimate/settings.json."
        data-update-channel
        disabled={props.controls.switching()}
        onValueChange={(value) => {
          if (value && value !== props.state.channel) void props.controls.setChannel(value)
        }}
        value={props.state.channel}
      >
        <SegmentedControlItem class="h-5 px-2 text-[0.6875rem]" value="stable">
          Stable
        </SegmentedControlItem>
        <SegmentedControlItem class="h-5 px-2 text-[0.6875rem]" value="nightly">
          Nightly
        </SegmentedControlItem>
      </SegmentedControl>
    </Show>
  )
}

function MigrationCallout(props: { files: string[] }) {
  return (
    <div
      class="space-y-0.5 rounded-md border border-brand/30 bg-brand/5 px-2.5 py-2"
      data-update-migration
    >
      <div class="flex items-center gap-1.5 font-medium text-brand">
        <TriangleAlert class="size-3 shrink-0" />
        Migration guide in this update
      </div>
      <div class="break-words text-foreground/85">{props.files.join(', ')}</div>
      <div class="text-muted-foreground">
        Let @ultimate review the guide and prepare before switching code.
      </div>
    </div>
  )
}

function RemoteRow(props: { remote: RemoteMachineUpdate; refetch: () => Promise<unknown> }) {
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const remote = () => props.remote
  const upgrade = () => !!remote().migrations?.length
  const needsOpen = () => remote().refused || remote().merge || remote().install || remote().restart
  const status = () => {
    const { offline, refused, unrelated, merge, install, restart, behind } = remote()
    if (offline) return 'offline'
    if (upgrade()) return 'migration required'
    if (merge) return 'merge required'
    if (unrelated) return 'no longer updates from origin'
    if (refused) return refused
    if (install) return 'install owed'
    if (restart) return 'restart needed'
    return behind ? `${behind} behind` : 'up to date'
  }
  const href = () => {
    const url = remote().url
    const parsed = URL.canParse(url) ? new URL(url) : undefined
    return parsed?.protocol === 'http:' || parsed?.protocol === 'https:'
      ? `${parsed.origin}/`
      : undefined
  }
  const updateRemote = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const result = await api.action(
        UpdateRemoteAction,
        { machine: remote().machine },
        { conversationId: ROOT },
      )
      if (!result.ok) setError(result.refused)
      else if (result.install === 'failed')
        setError(result.installError ?? 'Package install failed')
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      try {
        await props.refetch()
      } finally {
        setBusy(false)
      }
    }
  }
  return (
    <li class="space-y-0.5" data-update-remote={remote().machine}>
      <div class="flex min-h-6 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        <div class="min-w-0 break-words">
          <span class="text-foreground">{remote().machine}</span>
          <span class="text-muted-foreground">
            {versionOf(remote().version) ? ` · ${versionOf(remote().version)}` : ''} ·{' '}
          </span>
          <span
            class={cn(
              'text-muted-foreground',
              (upgrade() || remote().behind) && !remote().offline && 'text-brand',
              ((remote().refused && !remote().unrelated) || remote().install || remote().restart) &&
                'text-warning',
            )}
          >
            {status()}
          </span>
        </div>
        <Show when={!remote().offline}>
          <Switch>
            <Match when={upgrade() || needsOpen()}>
              <Show when={href()}>
                {(url) => (
                  <Button
                    class="h-auto font-normal text-muted-foreground hover:text-brand"
                    render={(link) => (
                      <a {...link} href={url()} rel="noreferrer" target="_blank">
                        {upgrade() ? `Upgrade on ${remote().machine} ↗` : 'Open ↗'}
                      </a>
                    )}
                    aria-label={upgrade() ? undefined : `Open ${remote().machine}`}
                    size={null}
                    variant={null}
                  />
                )}
              </Show>
            </Match>
            <Match when={(remote().behind ?? 0) > 0}>
              <Button
                aria-label={`Update ${remote().machine}`}
                class="h-6 px-2 font-sans text-[0.7188rem]"
                data-agent-confirm={`Updates Ultimate on ${remote().machine} without approving any migrations.`}
                disabled={busy()}
                onClick={updateRemote}
                size="sm"
                variant="outline"
              >
                {busy() ? 'Updating…' : 'Update'}
              </Button>
            </Match>
          </Switch>
        </Show>
      </div>
      <Show when={error() ?? remote().error}>
        {(message) => <div class="break-words text-error">{message().split('\n')[0]}</div>}
      </Show>
    </li>
  )
}

function OtherMachines() {
  const { data, error, refetch } = useAction(RemotesAction, null, {
    conversation: ROOT,
    onError: keepLast,
  })
  return (
    <Show when={data()?.length || error()}>
      <div
        class="space-y-1.5 border-t border-border/70 px-3 py-2 text-[0.7188rem]"
        data-update-remotes
      >
        <div class="section-label">Other machines</div>
        <Show when={error()}>
          {(failure) => <div class="break-words text-error">{errorMessage(failure())}</div>}
        </Show>
        <ul class="space-y-1.5">
          <For each={data()} keyed={(remote) => remote.machine}>
            {(remote) => <RemoteRow refetch={refetch} remote={remote()} />}
          </For>
        </ul>
      </div>
    </Show>
  )
}

function AutoRestartSetting(props: { state: UpdateState; refetch: () => Promise<unknown> }) {
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const toggle = async (enabled: boolean) => {
    setSaving(true)
    setError(undefined)
    try {
      await api.action(SetAutoRestartAction, { enabled }, { conversationId: ROOT })
      await props.refetch()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div
      class="space-y-0.5 border-t border-border/70 px-3 py-2 text-[0.7188rem]"
      data-update-auto-restart
    >
      <div class="flex items-center justify-between gap-3">
        <span class="text-foreground">Auto-restart after updates</span>
        <SettingSwitch
          aria-label="Auto-restart after updates"
          bind={[() => props.state.autoRestartWhenIdle, (on) => void toggle(on)]}
          data-agent-confirm="Changes whether Ultimate drains running steps and restarts automatically after updates."
          disabled={saving() || props.state.devCheckout}
        />
      </div>
      <p class="leading-snug text-muted-foreground">
        {props.state.devCheckout
          ? 'Not available in a dev checkout.'
          : 'When server code or packages change, drain running steps and restart automatically while no previews or background servers are running.'}
      </p>
      <Show when={error()}>{(message) => <p class="break-words text-error">{message()}</p>}</Show>
    </div>
  )
}

function Popup(props: { state: UpdateState; controls: UpdateControls; showRemotes: boolean }) {
  const state = () => props.state
  const updated = createMemo(() => updatedOf(state()))
  const owes = createMemo(() => owesInstallOrRestart(state()))
  const shown = createMemo(() => state().commits.slice(0, state().summary ? 3 : 5))
  const branch = () => state().branch ?? 'main'
  const currentVersion = () => versionOf(state().version)
  const targetVersion = () => versionOf(state().targetVersion)
  return (
    <>
      <div class="border-b border-border/70 px-3 py-2 text-[0.7188rem]">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-1.5">
            <span class="section-label">Ultimate update</span>
            <Show when={currentVersion()}>
              {(version) => <span class="text-muted-foreground">{version()}</span>}
            </Show>
          </div>
          <ChannelSwitch controls={props.controls} state={state()} />
        </div>
        <div class="mt-0.5 flex items-center justify-between gap-2 text-muted-foreground">
          <span class="truncate" title={state().root}>
            {short(state().root)}
          </span>
          <Show when={state().autoRestartWhenIdle && !state().devCheckout}>
            <span class="shrink-0">Auto-restart on</span>
          </Show>
        </div>
      </div>
      <div class="space-y-2 px-3 py-2 text-[0.7188rem] leading-[1.55]">
        <Switch
          fallback={
            <>
              <div>
                <Show
                  when={state().targetTag}
                  fallback={
                    <>
                      {branch()} is {state().behind} {state().behind === 1 ? 'commit' : 'commits'}{' '}
                      behind origin/{branch()}
                      <Show
                        when={
                          currentVersion() &&
                          targetVersion() &&
                          currentVersion() !== targetVersion()
                        }
                      >
                        {' '}
                        ({currentVersion()} → {targetVersion()})
                      </Show>
                    </>
                  }
                >
                  {(tag) => (
                    <>
                      <Show when={currentVersion()}>{(version) => <>{version()} → </>}</Show>
                      <span class="text-foreground">{tag()}</span> · {state().behind}{' '}
                      {state().behind === 1 ? 'commit' : 'commits'} behind
                    </>
                  )}
                </Show>
              </div>
              <Show when={state().migrations?.length ? state().migrations : undefined}>
                {(files) => <MigrationCallout files={files()} />}
              </Show>
              <Show when={state().summary}>
                {(summary) => (
                  <ul class="space-y-0.5 font-sans text-[0.7813rem] text-foreground">
                    <For each={summary()}>
                      {(line) => (
                        <li class="flex gap-1.5">
                          <span class="text-brand">•</span>
                          <span class="min-w-0">{line}</span>
                        </li>
                      )}
                    </For>
                  </ul>
                )}
              </Show>
              <ul class="space-y-0.5">
                <For each={shown()}>
                  {(commit) => (
                    <li class="flex min-w-0 gap-2">
                      <span class="shrink-0 text-muted-foreground">{commit.sha}</span>
                      <span class="truncate text-foreground/85" title={commit.subject}>
                        {commit.subject}
                      </span>
                    </li>
                  )}
                </For>
                <Show when={state().behind > shown().length}>
                  <li class="text-muted-foreground">… {state().behind - shown().length} more</li>
                </Show>
              </ul>
              <Show when={state().compare}>
                {(compare) => (
                  <Button
                    class="h-auto self-start p-0 font-normal text-muted-foreground hover:text-brand"
                    render={(link) => (
                      <a {...link} href={compare()} rel="noreferrer" target="_blank">
                        DiffsHub ↗
                      </a>
                    )}
                    size={null}
                    variant={null}
                  />
                )}
              </Show>
              <Show when={state().layers}>
                {(layers) => (
                  <div class="border-t border-border/60 pt-2">
                    <div class="mb-0.5 text-muted-foreground">
                      Touches <Touches layers={layers()} />
                    </div>
                    <After layers={layers()} />
                  </div>
                )}
              </Show>
            </>
          }
        >
          <Match when={state().unrelated}>
            <div class="break-words" data-update-unrelated>
              {state().refused}
            </div>
          </Match>
          <Match when={!state().behind && !updated() && !owes()}>
            <Switch>
              <Match when={props.controls.checking()}>
                <div>Checking origin for new commits…</div>
              </Match>
              <Match when={state().waitingForRelease}>
                <div data-update-waiting-release>
                  On nightly
                  <Show when={state().latestTag}>{(tag) => <> (ahead of {tag()})</>}</Show> · will
                  switch to stable at the next release.
                </div>
              </Match>
              <Match when={state().noReleases}>
                <div data-update-no-releases>
                  No stable release on origin yet. Switch to Nightly for commits on origin/
                  {branch()}.
                </div>
              </Match>
              <Match when={true}>
                <div>
                  Ultimate is <span class="text-success">up to date</span> with{' '}
                  {state().targetTag ?? `origin/${branch()}`}
                </div>
              </Match>
            </Switch>
          </Match>
          <Match when={updated()}>
            {(install) => (
              <>
                <div>
                  <span class="text-success">Updated</span> {install().from}..{install().to} ·{' '}
                  {install().commits} {install().commits === 1 ? 'commit' : 'commits'}
                  {install().install === 'done' && ' · pnpm install done'}
                </div>
                <After install={install()} layers={install().layers} />
                <Show when={install().install === 'failed' && install().installError}>
                  {(message) => (
                    <pre class="max-h-40 overflow-auto whitespace-pre-wrap text-error">
                      {message()}
                    </pre>
                  )}
                </Show>
              </>
            )}
          </Match>
        </Switch>
        <Show when={owes() && !updated()}>
          <div>
            {state().install
              ? 'pnpm-lock.yaml differs from the installed packages: pnpm install is owed.'
              : 'Packages or server code changed after this Ultimate started: restart it to load them.'}
          </div>
        </Show>
        <Show when={!updated()}>
          <Show
            when={state().merge}
            fallback={
              <Show when={!state().unrelated && state().refused}>
                {(refused) => (
                  <div class="flex items-start gap-1.5 text-warning">
                    <TriangleAlert class="mt-0.5 size-3 shrink-0" />
                    <span>Can't update: {refused()}. Nothing was stashed, rebased or reset.</span>
                  </div>
                )}
              </Show>
            }
          >
            <div data-update-diverged>
              {branch()} also has {state().ahead} {state().ahead === 1 ? 'commit' : 'commits'} of
              its own, so it can't fast-forward. @ultimate can merge origin into them on a branch
              and land it once the checks pass.
            </div>
          </Show>
        </Show>
        <Show when={state().error}>
          {(error) => (
            <div class="break-words text-error" title={error()}>
              Last fetch failed: {error().split('\n')[0]}
            </div>
          )}
        </Show>
        <Show when={props.controls.error()}>
          {(error) => <div class="break-words text-error">{error()}</div>}
        </Show>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-3 py-1.5">
        <span class="text-[0.6563rem] text-muted-foreground">
          {state().fetchedAt !== undefined && !(state().refused && !state().merge && !updated())
            ? `checked ${formatAgo(state().fetchedAt!, Date.now(), { ago: true })}`
            : ''}
        </span>
        <div class="flex items-center gap-1">
          <Show when={!updated()}>
            <Button
              class={cn(actionClass, 'text-muted-foreground')}
              data-update-check
              disabled={props.controls.checking()}
              onClick={() => props.controls.check()}
              size="sm"
              variant="ghost"
            >
              {props.controls.checking() ? spinner() : <RefreshCw class="size-3" />}
              {props.controls.checking() ? 'Checking…' : 'Check now'}
            </Button>
          </Show>
          <Action controls={props.controls} state={state()} />
        </div>
      </div>
      <Show when={props.showRemotes}>
        <OtherMachines />
      </Show>
    </>
  )
}

function Action(props: { state: UpdateState; controls: UpdateControls }) {
  const restart = useRestart()
  const system = useSystem()
  const state = () => props.state
  const updated = createMemo(() => updatedOf(state()))
  return (
    <Switch>
      <Match when={!state().behind && state().install}>
        <Button
          class={actionClass}
          data-agent-confirm="Runs pnpm install in this Ultimate's clone."
          disabled={props.controls.busy() || !!state().refused}
          onClick={() => props.controls.run()}
          size="sm"
          title={state().refused}
          variant="outline"
        >
          {props.controls.busy() ? 'Installing…' : 'Retry pnpm install'}
        </Button>
      </Match>
      <Match when={updated() || owesInstallOrRestart(state())}>
        <Show
          when={
            updated()?.layers.core ||
            updated()?.layers.lockfile ||
            system()?.code.coreStale ||
            state().restart
          }
        >
          <Button
            class={actionClass}
            data-agent-confirm="Restarts this Ultimate to load the updated code."
            disabled={restart.busy() || !!system()?.draining}
            onClick={restart.run}
            size="sm"
            variant="outline"
          >
            {system()?.draining ? 'Draining…' : restart.busy() ? 'Restarting…' : 'Restart now'}
          </Button>
        </Show>
      </Match>
      <Match when={state().behind !== 0 && state().migrations?.length}>
        <Button
          class={actionClass}
          data-agent-confirm="Reads incoming migration guides and asks @ultimate to guide this upgrade."
          data-update-upgrade
          disabled={props.controls.busy() || (!!state().refused && !state().merge)}
          onClick={(_event, details) => props.controls.upgrade(details.source)}
          size="sm"
          title={state().merge ? undefined : state().refused}
          variant="outline"
        >
          {props.controls.busy() ? 'Asking…' : 'Upgrade with @ultimate'}
        </Button>
      </Match>
      <Match when={state().behind !== 0 && state().merge}>
        <Button
          class={actionClass}
          data-agent-confirm="Asks @ultimate to merge incoming commits into this clone."
          data-update-merge
          disabled={props.controls.busy()}
          onClick={(_event, details) => props.controls.merge(details.source)}
          size="sm"
          variant="outline"
        >
          {props.controls.busy() ? 'Asking…' : 'Update with @ultimate'}
        </Button>
      </Match>
      <Match when={state().behind !== 0}>
        <Button
          class={actionClass}
          data-agent-confirm="Fast-forwards this Ultimate's clone to origin."
          data-update-now
          disabled={props.controls.busy() || !!state().refused}
          onClick={() => props.controls.run()}
          size="sm"
          title={state().refused}
          variant="outline"
        >
          {props.controls.busy() ? 'Updating…' : 'Update now'}
        </Button>
      </Match>
    </Switch>
  )
}

export function UpdateSummary() {
  const { data } = useUpdateState()
  return (
    <Show when={data()}>
      {(state) => {
        const prefix = () => (state().version ? `${versionOf(state().version)} · ` : '')
        const refused = () => state().refused && !state().merge
        return (
          <Switch>
            <Match when={state().preview}>preview</Match>
            <Match when={state().behind > 0}>
              <span class={refused() ? 'text-warning' : 'text-brand'}>
                {behindLabelOf(state())}
              </span>
            </Match>
            <Match when={state().install}>
              <span class="text-warning">install owed</span>
            </Match>
            <Match when={state().restart}>
              <span class="text-warning">restart needed</span>
            </Match>
            <Match when={state().devCheckout}>{`${prefix()}dev`}</Match>
            <Match when={state().waitingForRelease}>{`${prefix()}nightly → stable`}</Match>
            <Match when={true}>{`${prefix()}${state().channel}`}</Match>
          </Switch>
        )
      }}
    </Show>
  )
}

export function UpdateSection() {
  const { data, refetch } = useUpdateState()
  const controls = useUpdateControls(refetch)
  return (
    <div class="px-3">
      <Show
        when={data()}
        fallback={<p class="font-mono text-[0.7188rem] text-muted-foreground">Loading…</p>}
      >
        {(state) => (
          <Show
            when={!state().preview}
            fallback={
              <p class="font-mono text-[0.7188rem] text-muted-foreground">
                Previews never check or update the clone they run from.
              </p>
            }
          >
            <div class="w-full max-w-md rounded-md border border-border/70 font-mono">
              <Popup controls={controls} showRemotes state={state()} />
              <AutoRestartSetting refetch={refetch} state={state()} />
            </div>
            <p class="mt-2 max-w-md text-[0.7188rem] leading-snug text-muted-foreground/80">
              Channel preference is saved in{' '}
              <span class="font-mono">~/.ultimate/settings.json</span> and shared by projects
              running from this clone.
            </p>
          </Show>
        )}
      </Show>
    </div>
  )
}

export function Chip() {
  const [open, setOpen] = createSignal(false)
  const { data, refetch } = useUpdateState()
  const controls = useUpdateControls(refetch)
  const item = createMemo(() => {
    const state = data()
    return state ? itemOf(state) : 'none'
  })
  return (
    <Show when={item() !== 'none' && data()}>
      {(state) => {
        const refused = () => state().refused && !state().merge
        return (
          <Popover open={open()} onOpenChange={setOpen}>
            <StatusPopoverTrigger
              aria-label="Updates to the Ultimate clone"
              class={cn(
                'data-open:bg-transparent hover:data-open:bg-accent',
                item() === 'current'
                  ? 'text-muted-foreground/70 data-open:text-muted-foreground/70 hover:data-open:text-foreground'
                  : !controls.busy() && (!state().behind || refused())
                    ? 'text-warning hover:text-warning data-open:text-warning'
                    : 'text-brand hover:text-brand data-open:text-brand',
              )}
              data-update
              title="Updates to the Ultimate clone"
            >
              <Switch>
                <Match when={item() === 'current'}>
                  {controls.checking() ? spinner() : <Check class="size-3" />}
                  <span>{versionOf(state().version) ?? 'up to date'}</span>
                </Match>
                <Match when={item() === 'install'}>
                  <TriangleAlert class="size-3" />
                  install owed
                </Match>
                <Match when={item() === 'restart'}>
                  <Check class="size-3" />
                  <span class="max-md:hidden">updated · </span>restart
                </Match>
                <Match when={item() === 'behind'}>
                  {controls.busy() || controls.checking() ? (
                    spinner()
                  ) : refused() ? (
                    <TriangleAlert class="size-3" />
                  ) : (
                    <ArrowDown class="size-3" />
                  )}
                  {behindLabelOf(state())}
                </Match>
              </Switch>
            </StatusPopoverTrigger>
            <PopoverContent
              align="end"
              class="max-h-(--available-height) w-[26rem] max-w-[calc(100vw-1rem)] overflow-auto p-0 font-mono"
              side="top"
            >
              <Popup controls={controls} showRemotes={open()} state={state()} />
            </PopoverContent>
          </Popover>
        )
      }}
    </Show>
  )
}
