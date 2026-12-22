/** Coding tools in the browser: bash groups, pending work, cancellation and commit events. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineEntry } from '@earendil-works/pi-durable'
import { defineEvent } from '../../shared/events.ts'
import { actionRef, docRef } from '../../shared/extension-api.ts'

/** On the root: bash groups still running, by the conversation that started them. */
export const BackgroundGroupsDoc = docRef<{ started: Record<string, string[]> }>(
  'coding-tools.background',
)
/** On the root: test task keys that still owe each conversation an input. */
export const PendingWorkDoc = docRef<{ pending: Record<string, Record<string, 'test'>> }>(
  'coding-tools.pending',
)

/** Per conversation: the bash calls the user cancelled and are still running, by call id → when (ms). */
export const CancelledDoc = docRef<{ calls: Record<string, number> }>('coding-tools.cancelled')
/**
 * Cancel the running bash call `callId` of the shown conversation. It kills the command and ends the call
 * with the output so far and a notice, as an ordinary result; the run goes on. Throws when no such call runs.
 */
export const CancelAction = actionRef<{ callId: string }, null>('coding-tools', 'cancel')

/**
 * Conversation `conversation` started background group `name` (its pid file and log are `<home>/background/<conversation>/<name>.{pid,log}`).
 * Committed with the group's entry in `BackgroundGroups` (`api.ts`), after the start checked that the conversation is
 * not concluded, so a conclusion committed later stops it.
 */
export const BackgroundStarted = defineEvent<{ conversation: ConversationId; name: string }>(
  'coding-tools.background-started',
)

/**
 * A background group this conversation started ended: its `command`, `pgid`, the shell's `exitCode` (or the `signal`
 * that ended it; `restart` when Ultimate stopped it on a restart) and the last lines of its `log`. Written once per
 * group, with the model text, so the agent reads it with its next input and does not poll the log.
 */
export const BackgroundEndedEntry = defineEntry<{
  command: string
  pgid: number
  exitCode: number | null
  signal: string | null
  log: string
  tail: string
}>('coding-tools.background-ended')

/**
 * Conversation `conversation` made commit `sha` (full) through the bash tool, in repository `repo` (its main
 * checkout, or the bare repository); `worktree` is the linked checkout it was made in, `branch` the checked-out branch
 * (absent when detached). `rewrittenFrom` is the commit an amend or rebase replaced. Recorded after the bash call, in a
 * commit of its own, so it outlives the commit and its worktree.
 */
export const Committed = defineEvent<{
  conversation: ConversationId
  sha: string
  parents: string[]
  repo: string
  worktree?: string
  branch?: string
  subject: string
  rewrittenFrom?: string
}>('coding-tools.committed')

/** No arguments → the user's "Open in editor" URL template (`editor.openUrl` in `~/.ultimate/settings.json`), or null when off. */
export const EditorUrlAction = actionRef<null, string | null>('coding-tools', 'editor-url')
/** `{ url }` → the saved template; it needs `{path}` and may use `{line}` and `{column}`. An empty `url` turns links off. */
export const SetEditorUrlAction = actionRef<{ url: string }, string | null>(
  'coding-tools',
  'set-editor-url',
)
/**
 * `{ path }`, the absolute path of a .png, .jpg, .jpeg, .gif or .webp file → that image as a `data:` URL, for
 * Markdown that shows it; null when it is missing, outside the project folders and their worktrees, over 10 MB or not
 * image bytes.
 */
export const ProjectImageAction = actionRef<{ path: string }, string | null>(
  'coding-tools',
  'project-image',
)
