import { nextAt } from './schedule.shared.ts'
import type { Automation } from './refs.ts'

export type Occurrence = { key: string; at: number; automation: Automation }

const MOST_RUNS_AN_AGENDA_SHOWS = 7 * 24

export const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0)

const dayAfter = (from: number, days: number) => {
  const date = new Date(from)
  return date.setDate(date.getDate() + days)
}

export function weekOf(now: number) {
  return Array.from({ length: 7 }, (_, i) => dayAfter(startOfDay(now), i))
}

export const weekEnd = (now: number) => dayAfter(startOfDay(now), 7)

export function plan(automations: Automation[], now: number, to: number) {
  const runs: Occurrence[] = []
  const unfixed: Automation[] = []
  for (const automation of automations) {
    if (!automation.enabled) continue
    const schedule = automation.schedule
    if (!schedule) {
      unfixed.push(automation)
      continue
    }
    const times: number[] = []
    try {
      let at = automation.nextAt ?? nextAt(schedule, now)
      if (at < now && schedule.kind === 'every')
        at += Math.ceil((now - at) / schedule.ms) * schedule.ms
      if (at < now && schedule.kind === 'cron') at = nextAt(schedule, now - 60_000)
      while (at < to && times.length <= MOST_RUNS_AN_AGENDA_SHOWS) {
        const notYetSpent = at >= now
        if (notYetSpent) times.push(at)
        if (schedule.kind === 'at') break
        at = schedule.kind === 'every' ? at + schedule.ms : nextAt(schedule, at, at)
      }
    } catch {
      unfixed.push(automation)
      continue
    }
    if (times.length > MOST_RUNS_AN_AGENDA_SHOWS) unfixed.push(automation)
    else for (const at of times) runs.push({ key: `${automation.id}@${at}`, at, automation })
  }
  runs.sort((a, b) => a.at - b.at || a.automation.id.localeCompare(b.automation.id))
  return { runs, unfixed }
}
