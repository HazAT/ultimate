import type { ConversationId, EntryId, Tx } from '@earendil-works/pi-durable'
import {
  CompactionTask,
  defineExtension,
  defineTask,
  defineTool,
  hook,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { arr, obj, opt, str } from '@earendil-works/pi-schema'
import { getCacheWarmingDelayMs } from '@earendil-works/pi-ai'
import { parseConversationId, parseEntryId } from '../../lib/ids.shared.ts'
import { strEnum } from '../../lib/schema.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Answered, ContextUsageDoc, ConversationsApi, Thread } from '../conversations/api.ts'
import { Standing } from '../subagents/api.ts'
import { Next, NextCount, nextSeen, nextTask } from './next.ts'
import { ReconcileEntry, SuggestionsEntry } from './refs.ts'
import type { MapLine, Suggestion } from './refs.ts'

export const order = -1
export const docs = [Next, NextCount]
export const actions = { nextSeen }

const ASK =
  'call `reconcile` with the context you want to wake up to: what this conversation is about and where it stands, the decisions that still hold and why, what is open or waiting on the user, each claim citing where it came from (`#conversation/entry`). Add the map: each subject since your last reconcile with the entries, threads and branches it involved. Add suggestions when this stretch showed something worth changing: a memory to add or fix, or a project or harness improvement (a tool to build, a prompt or harness change, a fix). Drop what is done or superseded; nothing is lost, every cited entry can be reopened raw. Then end your turn with one line.'

export const RECONCILE_IDLE = `Reconcile, not from the user: you have been idle for a while and your prompt cache expires soon. Now, while it is still warm, ${ASK}`

const reconcileFull = (tokens: number) =>
  `Reconcile, not from the user: your context is filling up (${Math.round(tokens / 1000)}k tokens). Instead of compacting, ${ASK}`

const IDLE_RECONCILE_AFTER = getCacheWarmingDelayMs(60 * 60_000)! - 5 * 60_000
const RECONCILE_ABOVE_TOKENS = 60_000
const REF = /^#(\d+)(?:\/(\d+))?$/
const MENTION = /(?<![\w/#&])#(\d{3,})(?:\/(\d+))?(?![\w/])/g

async function ultimateOf(tx: Tx) {
  const id = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
  if (id === undefined) throw new Error('@ultimate has not started yet; open it once, then retry')
  return id
}

async function reconciles(tx: Tx, id: ConversationId) {
  const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
  return ultimate !== undefined && ((await tx.doc(Thread, id)).root ?? id) === ultimate
}

async function missingRefs(tx: Tx, refs: Iterable<string>) {
  const missing: string[] = []
  for (const ref of new Set(refs)) {
    const match = REF.exec(ref)
    if (!match) {
      missing.push(`${ref} (write it as #<conversation> or #<conversation>/<entry>)`)
      continue
    }
    const conversation = parseConversationId(Number(match[1]))
    if (!(await tx.conversation(conversation))) {
      missing.push(`${ref} (no conversation #${conversation})`)
      continue
    }
    if (match[2] === undefined) continue
    const entry = parseEntryId(Number(match[2]))
    const found = await tx.scanEntries(
      { conversationId: conversation, minEntryId: entry, maxEntryId: entry },
      1,
    )
    if (!found.items.length)
      missing.push(`${ref} (no entry ${entry} in #${conversation}'s history)`)
  }
  return missing
}

function handoffText(context: string, map: MapLine[], at: string) {
  return [
    `You are @ultimate, continuing from the context you wrote for yourself, reconciled ${at}:`,
    context,
    `## Map of the stretch before this reconcile\n${map.map((line) => `- ${line.subject}: ${line.refs.join(', ')}`).join('\n')}`,
    'When this brief is not enough for a question, reopen the raw context: read an entry with `ultimate.entries`, or fork a thread at a cited entry of @ultimate with codemode `tools.action({extension: "threads", action: "start", args: {source, at, text}})` to work in its full history. A fork rewrites the prompt cache (about $2), so do it rarely.',
  ].join('\n\n')
}

const suggestionsText = (from: ConversationId, suggestions: Suggestion[]) =>
  [
    `Suggestions from the reconcile of #${from}, not from the user. The user sees them as a card and may ask you to act on one:`,
    ...suggestions.map(
      (s) => `- [${s.kind}] ${s.text}${s.refs.length ? ` (${s.refs.join(', ')})` : ''}`,
    ),
  ].join('\n')

function idleTask(host: ExtensionHost) {
  const done = { status: 'terminal', outcome: { status: 'completed', result: null } } as const
  return defineTask<{ entry: EntryId }, { phase: 'wait'; until: number }, null>({
    name: 'topics.idle-reconcile',
    version: 1,
    initial: () => ({ phase: 'wait', until: Date.now() + IDLE_RECONCILE_AFTER }),
    phases: {
      wait: async (task, runtime, ctx) => {
        const { until } = task.state.checkpoint
        if (runtime.now() < until) return runtime.sleepUntil(until, task.state.checkpoint, ctx)
        const id = runtime.conversationId
        const conversation = (await host.harness().conversation(id, ctx))!
        const view = await conversation.context(ctx)
        const last = view.entries.findLast((entry) => entry.model?.[0]?.role === 'assistant')
        const message = last?.model?.[0]
        const tokens =
          message?.role === 'assistant'
            ? message.usage.input + message.usage.cacheRead + message.usage.cacheWrite
            : 0
        const idle =
          last?.id === task.input.entry &&
          !(await host.harness().snapshot(LiveDoc, id, ctx))?.run &&
          tokens > RECONCILE_ABOVE_TOKENS
        await runtime.commit(async (tx) => {
          if (idle && !(await host.need(ConversationsApi).concludedIn(tx)).has(id))
            await host.need(ConversationsApi).submitAfter(tx, id, {
              type: 'input',
              content: RECONCILE_IDLE,
              requestId: `topics:reconcile:${task.input.entry}`,
              entry: { kind: ReconcileEntry.kind, data: { tokens, reason: 'idle' } },
            })
          return done
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
}

export default function topics(host: ExtensionHost) {
  host.need(ConversationsApi)
  const Idle = idleTask(host)
  const Predict = nextTask(host)
  host.react(
    'answered',
    [Answered],
    async (tx, { data }) => {
      if (!(await reconciles(tx, data.conversation))) return
      const options = {
        conversationId: data.conversation,
        ownership: { kind: 'conversation' },
        background: true,
      } as const
      await tx.createTask(Idle, { entry: data.entry }, options)
      await tx.createTask(Predict, { entry: data.entry }, options)
    },
    { from: 'now' },
  )
  return defineExtension({
    name: 'topics',
    tasks: [Idle, Predict],
    hooks: [
      hook(CompactionTask, {
        beforeCompact: async (compaction, api, ctx) => {
          if (compaction.reason !== 'threshold') return undefined
          const id = api.conversationId
          const status = (await api.snapshot(LiveDoc, id, ctx))?.compactions?.find(
            (live) => live.taskId === api.taskId,
          )
          if (!status || status.blocking) return undefined
          const declined = await host.harness().commit(async (tx) => {
            if (!(await reconciles(tx, id))) return false
            const tokens = (await tx.doc(ContextUsageDoc, id)).tokens ?? 0
            const head = (await tx.latestHeadMarker(id))?.id ?? 0
            await host.need(ConversationsApi).submitAfter(tx, id, {
              type: 'input',
              content: reconcileFull(tokens),
              requestId: `topics:full:${head}`,
              entry: { kind: ReconcileEntry.kind, data: { tokens, reason: 'full' } },
            })
            return true
          }, ctx)
          return declined ? { kind: 'decline' } : undefined
        },
      }),
    ],
    tools: [
      defineTool({
        name: 'reconcile',
        description:
          "Rebuild your own context: replace your history with the context you write now, so your next turns stay light. `context`: what this conversation is about, where it stands, the decisions that hold and why, what is open; cite every claim as `#conversation/entry`. `map`: each subject since your last reconcile with the entries, threads and branches it involved (`#id/entry` or `#id`). `suggestions` (optional): memory updates, or project and harness improvements (build a tool, change a prompt or the harness, fix something); they reach @ultimate's main conversation as a card. Every cited id must exist. The run continues from the new context; the old history stays and can be reopened raw.",
        parameters: obj({
          context: str({ minLength: 200 }),
          map: arr(obj({ subject: str({ minLength: 1 }), refs: arr(str(), { minItems: 1 }) }), {
            minItems: 1,
          }),
          suggestions: opt(
            arr(
              obj({
                kind: strEnum(['memory', 'project']),
                text: str({ minLength: 1 }),
                refs: opt(arr(str())),
              }),
            ),
          ),
        }),
        replay: 'unsafe',
        async execute({ context, map, suggestions }, api, ctx) {
          const id = api.conversationId
          const proposed = (suggestions ?? []).map((s) => ({ ...s, refs: s.refs ?? [] }))
          await host.harness().commit(async (tx) => {
            if (!(await reconciles(tx, id)))
              throw new Error('Only @ultimate and its threads reconcile; use compact instead')
            const cited = [
              ...map.flatMap((line) => line.refs),
              ...proposed.flatMap((s) => s.refs),
              ...[...context.matchAll(MENTION)].map((m) => m[0]),
            ]
            const missing = await missingRefs(tx, cited)
            if (missing.length)
              throw new Error(
                `Nothing was reconciled: these cited ids do not exist: ${missing.join('; ')}. Cite only entries you have seen (find them with ultimate.entries or ultimate.search), then call reconcile again.`,
              )
            if (!proposed.length) return
            const main = await ultimateOf(tx)
            const at = (await tx.latestEntryId(id))!
            await host.need(ConversationsApi).submitAfter(tx, main, {
              type: 'write',
              requestId: `topics:suggestions:${id}:${at}`,
              entry: {
                kind: SuggestionsEntry.kind,
                data: { from: id, at, suggestions: proposed },
                model: [
                  { role: 'user', content: suggestionsText(id, proposed), timestamp: Date.now() },
                ],
              },
            })
          }, ctx)
          return {
            output: [{ type: 'text', text: 'Reconciled; you continue from your own context.' }],
            control: { handoff: handoffText(context, map, new Date().toISOString()) },
          }
        },
      }),
    ],
  })
}
