import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { projectHome } from '../lib/project-paths.ts'

const BRIDGE = 'v2026.12.2'
const NEEDS_BRIDGE = ['chapters.json', 'v2-migration.json']
const REMOVED_TASK_KINDS = new Set([
  'acp.anchor',
  'acp.stop-concluded',
  'acp.turn',
  'antigravity.run',
  'board.notice',
  'board.settle',
  'canvas.conclusion',
  'dream.after-compaction',
  'dream.deliver',
  'dream.granted-sleep',
  'dream.handoff-wait',
  'dream.settled',
  'goal.deliver',
  'goal.reminder',
  'keep-warm.ping',
  'lineage.brief',
  'lineage.conclude-landed',
  'lineage.convert',
  'lineage.landing-note',
  'lineage.memorize',
  'lineage.notify',
  'lineage.prompt',
  'lineage.rewind',
  'lineage.side',
  'lineage.survey',
  'phase.classify',
  'questions.board-extract',
  'questions.extract',
  'questions.reply-extract',
  'side-chat.end',
  'side-chat.quiet',
  'side-chat.start',
  'side-chat.transcribe',
  'ultimate.automation-idle',
  'ultimate.automation-run',
  'ultimate.isolate-lifecycle',
  'ultimate.subscription-delivery',
  'ultimate.workspace-lifecycle',
  'ultimate.workspace-prepare',
  'video.prepare',
  'video.remove',
  'voice-live.answer',
  'voice-live.quiet',
  'voice-live.transcribe',
])

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

function removedWork(database: string, installed: (kind: string) => boolean): string[] {
  if (!existsSync(database)) return []
  using db = new DatabaseSync(database, { readOnly: true, timeout: 5000 })
  // Pi upstream: @earendil-works/pi-durable@1.11.0 src/storage/sqlite/migrations.ts — `tasks.status`, and `kind` in a task's record, read the same in every schema version; the `kind` columns are plain text only since version 3, which every v2 home has. Drop with this check.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tasks'").get())
    return []
  const removed = db
    .prepare(
      `SELECT id, json_extract(record, '$.kind') AS kind FROM tasks
       WHERE status IN ('pending', 'running', 'waiting', 'sleeping', 'completing') ORDER BY id`,
    )
    .all()
    .filter(({ kind }) => REMOVED_TASK_KINDS.has(String(kind)) && !installed(String(kind)))
  if (removed.length === 0) return []
  const inboxCursorOfV2 = db
    .prepare(
      `SELECT 1 FROM documents JOIN document_revisions ON document_id = documents.id
       WHERE documents.kind = 'ultimate.events' AND instr(content, 'inbox/notices') LIMIT 1`,
    )
    .get()
  return inboxCursorOfV2
    ? []
    : removed.map(({ id, kind }) => `${String(kind)} (task ${String(id)})`)
}

export function refusePreV2Home(
  { home, projectRoot, userHome }: { home: string; projectRoot: string; userHome: string },
  database: string,
  installed: (kind: string) => boolean,
) {
  const stopped = `Ultimate stopped before it opened the history in\n${home}`
  const guide = 'migrations/2026.12.0-v2.md in the Ultimate clone has the details.'
  const has = (name: string) => existsSync(join(home, name))
  if (has('pending-chapter.json'))
    throw new Error(
      `${stopped}\nA chapter switch was interrupted there. Move this file out of that folder:\n\n${join(home, 'pending-chapter.json')}\n\nYou stay in the chapter that was active. Then start Ultimate again for the next step.\n${guide}`,
    )
  const files = NEEDS_BRIDGE.filter(has)
  if (!files.length && has('chapters'))
    throw new Error(
      `${stopped}\nIt has a chapters folder but no chapters.json to say which chapter is active.\nIf you never switched chapters, move the chapters folder out of there and start Ultimate again.\nIf you did, restore chapters.json from a backup first.\n${guide}`,
    )
  const work = files.length ? [] : removedWork(database, installed)
  if (!files.length && !work.length) return
  const why = files.length
    ? `${files.join(' and ')} there is from before v2, and this version cannot convert it.\nTo upgrade,`
    : `It has unfinished work of features removed in v2: ${work.join(', ')}.\nTo keep that work, start the version you used before, let it finish, then start this one again.\nTo give it up,`
  const ownHome =
    home === projectHome(projectRoot, userHome) ? '' : `ULTIMATE_HOME=${quoted(home)} `
  throw new Error(
    `${stopped}\n${why} stop Ultimate and run ${BRIDGE} once from a clone of its own:\n\n${ownHome}ULTIMATE_CLONE=~/.ultimate/clone-${BRIDGE} npx ultimate@1 --ref ${BRIDGE} ${quoted(projectRoot)}\n\nOnce your history is there, stop it and start Ultimate as usual. Leave the existing clone as it is.\n${guide}`,
  )
}
