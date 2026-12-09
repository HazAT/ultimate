import { lstat, readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { isMissing } from '../../lib/errors.shared.ts'
import { git } from '../../lib/git.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { UserInputEvent } from '../../shared/events.ts'
import { spawn } from '../../lib/spawn.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { SubmissionLanded, WorkspacesApi } from '../workspaces/api.ts'
import { changesSinceBaseToHeadOrWorkTree } from './diff.ts'
import { IMAGE_TYPES } from './image-types.shared.ts'
import { BranchDiffAction, DiffImageAction, SendReviewAction } from './refs.ts'
import { checkReview, reviewText } from './review.shared.ts'

export default { name: 'diff' }

const LANDINGS_PER_PAGE = 200
const IMAGE_CAP = 5 * 1024 * 1024

function blobAt(cwd: string, rev: string, path: string, signal: AbortSignal) {
  return new Promise<Buffer | null>((resolve, reject) => {
    const child = spawn('git', ['cat-file', 'blob', `${rev}:${path}`], { cwd, signal })
    const chunks: Buffer[] = []
    let bytes = 0
    child.on('error', reject)
    child.stderr.resume()
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > IMAGE_CAP) child.kill()
      else chunks.push(chunk)
    })
    child.on('close', (code) => {
      if (bytes > IMAGE_CAP) reject(new Error(`${path} is over ${IMAGE_CAP / 1024 / 1024} MB`))
      else resolve(code === 0 ? Buffer.concat(chunks) : null)
    })
  })
}

async function fileAt(top: string, path: string) {
  const file = join(top, path)
  const info = await lstat(file).catch((error: unknown) => {
    if (isMissing(error)) return undefined
    throw error
  })
  if (!info?.isFile()) return null
  if (info.size > IMAGE_CAP) throw new Error(`${path} is over ${IMAGE_CAP / 1024 / 1024} MB`)
  return readFile(file)
}

async function workspaceOf(host: ExtensionHost, args: unknown) {
  const id = (args as { conversation?: unknown } | null)?.conversation
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
    throw new Error('Expected { conversation } with a conversation id')
  const index = await host
    .harness()
    .snapshot(host.need(WorkspacesApi).doc, ROOT_CONVERSATION_ID, context)
  return { conversation: parseConversationId(id), workspace: index?.items[String(id)] }
}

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
    const { conversation, workspace } = await workspaceOf(host, args)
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
  image: implementAction(DiffImageAction, async (args, { host, signal }) => {
    const { workspace } = await workspaceOf(host, args)
    const { path, rev } = args as { path?: unknown; rev?: unknown }
    if (
      typeof path !== 'string' ||
      normalize(path) !== path ||
      path.startsWith('/') ||
      path.startsWith('..') ||
      !(extname(path).toLowerCase() in IMAGE_TYPES) ||
      (rev !== undefined && (typeof rev !== 'string' || !/^[0-9a-f]{7,64}$/.test(rev)))
    )
      throw new Error(
        'Expected { conversation, path, rev? }: a relative image path and a commit sha',
      )
    if (!workspace) return null
    const bytes =
      rev === undefined
        ? workspace.state === 'ready'
          ? await fileAt(workspace.path, path)
          : null
        : await blobAt(workspace.source, rev, path, signal)
    return (
      bytes && `data:${IMAGE_TYPES[extname(path).toLowerCase()]};base64,${bytes.toString('base64')}`
    )
  }),
  review: implementAction(SendReviewAction, async (args, { host, by, device, writer }) => {
    if (by.source !== 'person')
      throw new Error('Only the person sends a review: leave the comments for them to send')
    const { conversation: id, workspace } = await workspaceOf(host, args)
    if (!workspace) throw new Error(`#${id} has no branch to review`)
    const review = checkReview(args)
    const conversation = await host.harness().conversation(id, context)
    if (!conversation) throw new Error(`No conversation #${id}`)
    const content = reviewText(review)
    const submission = await conversation.submit(
      {
        type: 'input',
        content,
        whenBusy: 'steer',
        entry: { kind: 'pi.user', data: { ...writer, review } },
      },
      context,
    )
    const status = await submission.status(context)
    await host.harness().commit(
      (tx) =>
        host.emit(tx, UserInputEvent, {
          conversation: id,
          kind: status.status === 'queued' ? 'steer' : 'prompt',
          ...(status.entry === undefined ? { submission: submission.id } : { entry: status.entry }),
          length: content.length,
          ...device,
        }),
      context,
    )
    return { conversation: id }
  }),
}
