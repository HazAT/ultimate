import {
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  getOwner,
  onCleanup,
  runWithOwner,
} from 'solid-js'
import type { Accessor } from 'solid-js'
import { Switch } from '@/components/ui/switch.solid.tsx'
import {
  api,
  cn,
  CompactEnabled,
  defineWebExtension,
  getUiState,
  provide,
  setUiState,
  useExtensionUiState,
  WorkNarrator,
  writingAs,
} from '@/sdk/solid'
import type { WorkNarratorInput } from '@/sdk/solid'
import { inProcess, isAborted, keepLast } from '../../lib/errors.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { NarrateAction } from './refs.ts'
import { proseOf, sanitizeNarratorRequest } from './scrub.shared.ts'

const enabledState = () => useExtensionUiState('enabled', true)
const narratorState = () => useExtensionUiState('narrator', true)
const enabledKey = 'ext.compact-transcript.enabled'
const settledLines = new Map<string, string>()
const [lineVersion, bumpLineVersion] = createRoot(() => createSignal(0))

const keyOf = ({ conversationId, runKey }: WorkNarratorInput) => `${conversationId}:${runKey}`

function trigger({ runKey, steps, thoughts }: WorkNarratorInput) {
  const thinking = thoughts.at(-1)?.text
  const last = steps.at(-1)
  if (!last && (thinking?.trim().length ?? 0) < 30) return undefined
  const bucket = Math.floor((thinking?.length ?? 0) / 120)
  return JSON.stringify([
    runKey,
    steps.length,
    last?.name,
    last?.status,
    last?.summary.slice(0, 140),
    bucket,
  ])
}

function useWorkNarrator(input: Accessor<WorkNarratorInput>) {
  const [enabled] = enabledState()
  const [narrator] = narratorState()
  const visible = createMemo(() => enabled() && narrator())
  const key = createMemo(() => keyOf(input()))
  const active = createMemo(() => (visible() && input().working ? key() : undefined))
  const summary = createMemo(() => {
    const { working, thoughts } = input()
    if (!visible() || !working) return undefined
    const prose = thoughts
      .map(({ id, text }) => ({ id, text: proseOf(text) }))
      .filter(({ text }) => text)
    return prose.length ? prose : undefined
  })
  const [live, setLive] = createSignal<{ key: string; line: string }>()
  let noModelRunKey: string | undefined
  const owner = getOwner()

  createEffect(active, (run) => {
    if (!run || run === noModelRunKey) return undefined
    return runWithOwner(owner, () =>
      createRoot((dispose) => {
        const lifetime = new AbortController()
        onCleanup(() => lifetime.abort())
        const fingerprint = createMemo(() => trigger(input()))
        const [sent, setSent] = createSignal<{
          fingerprint: string
          startedAt: number
          pending: boolean
        }>()
        const wait = createMemo(() => {
          const digest = fingerprint()
          const last = sent()
          if (summary() && (last || settledLines.has(run))) return undefined
          if (!digest || run === noModelRunKey || last?.pending || last?.fingerprint === digest)
            return undefined
          return last ? Math.max(0, last.startedAt + 4500 - Date.now()) : 600
        })
        const refresh = async () => {
          if (lifetime.signal.aborted || active() !== run) return
          const digest = fingerprint()
          if (!digest) return
          const startedAt = Date.now()
          const { conversationId, runKey, phase, prompt, steps, thoughts } = input()
          const payload = sanitizeNarratorRequest({
            runKey,
            phase,
            prompt,
            steps,
            thinking: thoughts.at(-1)?.text,
            previousLine: settledLines.get(run),
          })
          const previousFingerprint = sent()?.fingerprint ?? ''
          let accepted = false
          setSent({ fingerprint: digest, startedAt, pending: true })
          try {
            const response = await writingAs('app', () =>
              api.action(NarrateAction, payload, { conversationId, signal: lifetime.signal }),
            )
            if (lifetime.signal.aborted || active() !== run) return
            if (response.ok) {
              accepted = true
              setLive({ key: run, line: response.line })
              settledLines.delete(run)
              settledLines.set(run, response.line)
              if (settledLines.size > 120) settledLines.delete(settledLines.keys().next().value!)
              bumpLineVersion((version) => version + 1)
            } else if (response.reason === 'no-model') {
              accepted = true
              noModelRunKey = run
            } else if (response.reason !== 'throttled') {
              accepted = true
            }
          } catch (error) {
            if (!isAborted(error)) {
              accepted = true
              keepLast(error)
            }
          } finally {
            if (!lifetime.signal.aborted)
              setSent({
                fingerprint: accepted ? digest : previousFingerprint,
                startedAt,
                pending: false,
              })
          }
        }
        createEffect(wait, (ms) =>
          ms === undefined
            ? undefined
            : deadline(ms, () => inProcess('viewer-only live work summary', refresh())),
        )
        return dispose
      }),
    )
  })

  return createMemo(() => {
    if (!visible()) return undefined
    lineVersion()
    const latest = live()
    const line = active() && latest?.key === key() ? latest.line : settledLines.get(key())
    return line || summary() ? { line, summary: summary() } : undefined
  })
}

function Summary() {
  const [enabled] = enabledState()
  const [narrator] = narratorState()
  return <>{enabled() ? (narrator() ? 'On' : 'On · narrator off') : 'Off'}</>
}

function Settings() {
  const enabled = enabledState()
  const narrator = narratorState()
  return (
    <div class="flex max-w-xl flex-col gap-3 px-3">
      <label class="flex items-start justify-between gap-4">
        <span class="flex flex-col gap-0.5">
          <span class="text-[0.7813rem]">Fold work</span>
          <span class="text-[0.7188rem] leading-snug text-muted-foreground/80">
            Tool calls and thinking fold into one line above each answer, in every conversation.
          </span>
        </span>
        <Switch aria-label="Compact transcript" bind={enabled} class="mt-0.5" />
      </label>
      <label class={cn('flex items-start justify-between gap-4', !enabled[0]() && 'opacity-50')}>
        <span class="flex flex-col gap-0.5">
          <span class="text-[0.7813rem]">Live work summary</span>
          <span class="text-[0.7188rem] leading-snug text-muted-foreground/80">
            Shows the agent's thinking summary while it works, or a line a small model writes when
            there is none.
          </span>
        </span>
        <Switch
          aria-label="Live work summary"
          bind={narrator}
          class="mt-0.5"
          disabled={!enabled[0]()}
        />
      </label>
    </div>
  )
}

export default defineWebExtension({
  compact: {
    when: () => true,
    tools: [
      'ask',
      'workspace',
      'restart',
      'shell',
      (call) =>
        call.name === 'goal' && (call.arguments as { action?: unknown })?.action === 'propose',
    ],
    quietEntries: [
      'conversations.identity',
      'conversations.title-changed',
      'conversations.feature-changed',
      'conversations.intent-summarized',
      'conversations.summarized',
      'conversations.assessed',
      'conversations.summary-discarded',
      'board.wake',
      'board.open',
      'board.answered',
      'goal.note',
      'subagents.note',
      'watchdog.left-out',
      'lineage.woken',
      'setup.note',
      'todos.note',
      'prompt.build',
    ],
    workEntries: [
      'subagents.report',
      'lineage.note',
      'automations.fired',
      (entry) =>
        entry.kind === 'workspaces.lander-report' &&
        (entry.data as { outcome?: { outcome?: unknown } })?.outcome?.outcome === 'landed',
      (entry) =>
        entry.kind === 'threads.note' && (entry.data as { event?: unknown })?.event !== 'started',
    ],
  },
  provides: [
    provide(CompactEnabled, () => enabledState()[0]),
    provide(WorkNarrator, useWorkNarrator),
    settingsSection({
      id: 'compact-transcript',
      title: 'Compact transcript',
      order: 55,
      summary: Summary,
      body: Settings,
    }),
  ],
  commands: [
    {
      id: 'compact-transcript.toggle',
      title: 'Toggle compact transcript',
      group: 'Ultimate',
      run: () => setUiState(enabledKey, !(getUiState(enabledKey) ?? true)),
    },
    {
      id: 'compact-transcript.settings',
      title: 'Compact transcript settings…',
      opens: true,
      run: () => openSettings('compact-transcript'),
    },
  ],
})
