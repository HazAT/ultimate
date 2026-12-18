import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ignoring, isMissing } from './errors.shared.ts'

export const V2_MIGRATION_MARKER = 'v2-migration.json'
export const V2_MIGRATION_DOC_KIND = 'v2.migration'

export async function clearV2MigrationMarker(home: string) {
  await rm(join(home, V2_MIGRATION_MARKER)).catch(ignoring(isMissing))
}

export const DELETED_MAIN_TASK_KINDS: ReadonlySet<string> = new Set([
  'acp.anchor',
  'acp.stop-concluded',
  'acp.turn',
  'antigravity.run',
  'goal.reminder',
  'keep-warm.ping',
  'lineage.notify',
  'lineage.rewind',
  'phase.classify',
  'side-chat.quiet',
  'side-chat.transcribe',
  'task',
  'ultimate.automation-idle',
  'ultimate.automation-run',
  'video.prepare',
  'video.remove',
])

const FEATURE_KEYS = /^(goal\.reminder|dream):/
const REMOVED_EVENTS = new Set(['automations.escalated', 'health.changed'])
const LEGACY_DREAM_NAMES = new Set(['Dream before compaction', 'Dream after a pause'])

export function isRemovedLegacyAutomation(record: Record<string, unknown>): boolean {
  const event = record.event as Record<string, unknown> | undefined
  const condition = record.condition as Record<string, unknown> | undefined
  return (
    'script' in record ||
    typeof record.prompt === 'string' ||
    FEATURE_KEYS.test(String(record.key)) ||
    (typeof event?.name === 'string' && REMOVED_EVENTS.has(event.name)) ||
    condition?.idleFor !== undefined ||
    (typeof record.name === 'string' &&
      LEGACY_DREAM_NAMES.has(record.name) &&
      condition?.metric === 'context')
  )
}

export type ChapterMigrationInfo = {
  activeChapter: string
  chapters: string[]
  backup: string
  migratedAt: string
}

export type AbortedLegacyTask = {
  id: number
  kind: string
}

export type V2MigrationSummary = {
  chapters?: ChapterMigrationInfo
  todosMigrated?: boolean
  droppedAutomations: string[]
  deliveryTasksMigrated?: number
  abortedTasks: AbortedLegacyTask[]
  openPlans: number
  openPlanConversations?: number[]
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

export function formatV2MigrationTodo(summary: V2MigrationSummary, maxChars = 300): string {
  const parts: string[] = []
  if (summary.chapters) {
    const { activeChapter, backup } = summary.chapters
    parts.push(
      activeChapter === 'the-beginning'
        ? `chapters retired (backup: ${backup})`
        : `promoted chapter ${activeChapter} (backup: ${backup})`,
    )
  }
  if (summary.todosMigrated) parts.push('Inbox upgraded')
  if (summary.droppedAutomations.length > 0)
    parts.push(`${plural(summary.droppedAutomations.length, 'automation')} dropped`)
  if (summary.deliveryTasksMigrated)
    parts.push(`${plural(summary.deliveryTasksMigrated, 'delivery task')} migrated`)
  if (summary.abortedTasks.length > 0)
    parts.push(`${plural(summary.abortedTasks.length, 'orphan task')} aborted`)
  if (summary.openPlans > 0) parts.push(plural(summary.openPlans, 'open plan'))
  const prefix = 'v2 migration: '
  const suffix = ' — follow the migrate-to-v2 skill'
  const detail = parts.length ? parts.join(', ') : 'upgraded store from main'
  const budget = maxChars - prefix.length - suffix.length
  const clipped = detail.length <= budget ? detail : `${detail.slice(0, budget - 1)}…`
  return `${prefix}${clipped}${suffix}`
}
