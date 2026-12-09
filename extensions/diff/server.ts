import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { git } from '../../lib/git.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { SubmissionLanded, WorkspacesApi } from '../workspaces/api.ts'
import { changesSinceBaseToHeadOrWorkTree } from './diff.ts'
import { BranchDiffAction } from './refs.ts'

export default { name: 'diff' }

const LANDINGS_PER_PAGE = 200

async function latestLanding(host: ExtensionHost, conversation: ConversationId) {
  let before: EntryId | undefined
  for (;;) {
    const page = await host.eventLog.recent({
      events: [SubmissionLanded],
      limit: LANDINGS_PER_PAGE,
      ...(before === undefined ? {} : { before }),
    })
    const found = page.find(({ data }) => data.conversationId === conversation)
    if (found) return found.data
    if (page.length < LANDINGS_PER_PAGE) return undefined
    before = page.at(-1)!.id
  }
}

export const pollActions = ['branch']
export const actions = {
  branch: implementAction(BranchDiffAction, async (args, { host, signal }) => {
    const id = (args as { conversation?: unknown } | null)?.conversation
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
      throw new Error('Expected { conversation } with a conversation id')
    const conversation = parseConversationId(id)
    const workspaces = host.need(WorkspacesApi)
    const index = await host.harness().snapshot(workspaces.doc, ROOT_CONVERSATION_ID, context)
    const workspace = index?.items[String(conversation)]
    if (!workspace) return null

    if (workspace.state === 'ready') {
      const top = workspace.path
      const base = await git({ cwd: top, signal }, 'merge-base', workspace.target, 'HEAD')
      const changes = await changesSinceBaseToHeadOrWorkTree(top, base, undefined, signal)
      if (changes.files.length || !workspace.landed)
        return { state: 'working' as const, target: workspace.target, base, ...changes }
    }

    const landing = await latestLanding(host, conversation)
    if (!landing) return null
    const changes = await changesSinceBaseToHeadOrWorkTree(
      workspace.source,
      landing.base,
      landing.sha,
      signal,
    )
    return {
      state: 'landed' as const,
      target: landing.target,
      base: landing.base,
      head: landing.sha,
      ...changes,
    }
  }),
}
