import { realpath } from 'node:fs/promises'
import { awaitWithContext } from '@earendil-works/chord/context'
import { obj } from '@earendil-works/pi-schema'
import type { ToolExecutionResult } from '@earendil-works/pi-durable'
import {
  defineExtension,
  defineTool,
  ROOT_CONVERSATION_ID,
  section,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { DEFAULT_DRAIN_TIMEOUT_MS } from '../../shared/protocol.ts'
import { NoticeEvent } from '../../shared/events.ts'
import { WorkspacesApi } from '../workspaces/api.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { Standing } from '../subagents/api.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { isWatchFailure } from '../../lib/watch.ts'
import { WatchFailedEntry } from './entries.shared.ts'

export default function self(host: ExtensionHost) {
  const workspaces = host.need(WorkspacesApi)
  host.react('watch-failed', [NoticeEvent], async (tx, { at, data }) => {
    const earlierProcess = Date.parse(at) < performance.timeOrigin
    if (earlierProcess || data.extension !== 'core' || !isWatchFailure(data.message)) return
    const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
    if (ultimate === undefined) return
    await host.need(ConversationsApi).submitAfter(tx, ultimate, {
      type: 'input',
      requestId: `self.watch-failed:${performance.timeOrigin}`,
      content: `[watch failed] ${data.message}\nFix it (it may need the user for sudo), or tell the user. Other folders that fail before the restart show only in the Activity panel.`,
      entry: { kind: WatchFailedEntry.kind, data: { message: data.message } },
      whenBusy: 'followUp',
    })
  })
  return defineExtension({
    name: 'self',
    sections: [
      section('self', async (input, context) => {
        const own = await workspaces.get(input.conversationId, context)
        const sourceRoot =
          own && host.projectRoot === host.ultimateRoot ? own.path : host.ultimateRoot
        const restarts = input.agent.tools.some((tool) => tool.name === 'restart')
        return [
          ...(host.projectRoot === host.ultimateRoot
            ? ['The host project is Ultimate itself.']
            : []),
          `When someone is new to Ultimate or asks how it works, answer from what this prompt says, without reading files first; ${sourceRoot}/README.md (what it is, how to start, what to try, and its "How work is organised" section on @ultimate, branches and landing) is there for follow-up detail. Explain briefly, in their terms, and point at the UI they will use (@ultimate's row at the top of the sidebar, or the top-bar @ultimate button on phones, and its conversation, Ctrl+K or ⌘K commands, the Inbox and Settings).`,
          `Before changing Ultimate, read ${sourceRoot}/AGENTS.md (layers, reloads, durability) and ${sourceRoot}/extensions/README.md (new UI is a new extension folder; it indexes the topic files in docs/extensions/).`,
          ...(restarts
            ? [
                'UI and extension changes in the running host reload live; a landing card says whether its core change restarts the host by itself.',
              ]
            : []),
          ...(own && restarts
            ? [
                `Land your workspace into ${own.source} first; restart requires the running clone to be clean at that landed commit.`,
              ]
            : []),
        ].join('\n')
      }),
    ],
    tools: [
      defineTool({
        name: 'restart',
        description:
          'Restart the shared Ultimate host after authorized changes to server/, shared/ or its packages (patches/, pnpm-lock.yaml). Land an isolated workspace into the running clone first.',
        parameters: obj({}),
        callers: ['model'],
        ...safeToRerun(
          'The target generation is memoized before the swap, so replay reports it without restarting again.',
        ),
        async execute(_args, api, context): Promise<ToolExecutionResult> {
          const own = await workspaces.get(api.conversationId, context)
          if (
            own &&
            ((await realpath(own.source)) !== (await realpath(host.ultimateRoot)) ||
              !own.landed ||
              (await workspaces.git(host.ultimateRoot, 'status', '--porcelain')) ||
              (await workspaces.git(host.ultimateRoot, 'rev-parse', 'HEAD')) !== own.landed)
          ) {
            const error = `Restart refused: land your workspace into ${own.source} first`
            return {
              isError: true,
              details: { refused: true, error },
              output: [{ type: 'text', text: error }],
            }
          }
          const key = `restart:${api.taskId}`
          const done = await api.memo<{
            generation: number
            fromGeneration: number
            build: string
          }>(key, context)
          if (done && Number(process.env.ULTIMATE_GENERATION) !== done.generation)
            return {
              isError: true,
              details: {
                fromGeneration: done.fromGeneration,
                toGeneration: Number(process.env.ULTIMATE_GENERATION),
                fromBuild: done.build,
                toBuild: host.build().id,
                rolledBack: true,
                error: host.system().process.activationError ?? 'Activation failed',
              },
              output: [
                {
                  type: 'text',
                  text: `Restart failed during activation; rolled back to generation ${process.env.ULTIMATE_GENERATION}. ${host.system().process.activationError ?? ''}`,
                },
              ],
            }
          if (done)
            return {
              details: {
                fromGeneration: done.fromGeneration,
                toGeneration: done.generation,
                fromBuild: done.build,
                toBuild: host.build().id,
              },
              output: [
                {
                  type: 'text',
                  text: `Restarted. Now running generation ${process.env.ULTIMATE_GENERATION ?? done.generation} (pid ${process.pid}), build ${done.build} → ${host.build().id}.`,
                },
              ],
            }
          const error = await awaitWithContext(
            host.restart(
              async (generation) => {
                await api.memo(
                  key,
                  {
                    generation,
                    fromGeneration: Number(process.env.ULTIMATE_GENERATION ?? 1),
                    build: host.build().id,
                  },
                  context,
                )
              },
              {
                drain: {
                  timeoutMs: DEFAULT_DRAIN_TIMEOUT_MS,
                  reason: 'Restart tool',
                  excludeTaskId: api.taskId,
                },
                signal: context.abortSignal,
              },
            ),
            context,
          )
          return {
            isError: true,
            details: {
              fromGeneration: Number(process.env.ULTIMATE_GENERATION ?? 1),
              toGeneration: Number(process.env.ULTIMATE_GENERATION ?? 1),
              fromBuild: host.build().id,
              toBuild: host.build().id,
              error,
            },
            output: [{ type: 'text', text: error }],
          }
        },
      }),
    ],
  })
}
