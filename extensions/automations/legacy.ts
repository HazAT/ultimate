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
