import { describe, expect, it } from 'vitest'
import type { Automation, Schedule } from '../refs.ts'
import { plan, weekEnd, weekOf } from '../agenda.web.ts'

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const now = new Date(2026, 0, 6, 10, 0).getTime()
const to = weekEnd(now)
const automation = (id: string, extra: Partial<Automation>): Automation => ({
  id,
  name: `Sample ${id}`,
  enabled: true,
  createdAt: 0,
  updatedAt: 0,
  subscribers: ['@ultimate'],
  runs: [],
  fires: 0,
  ...extra,
})
const cron = (expr: string, tz = zone): Schedule => ({ kind: 'cron', expr, tz })
const local = (at: number) => {
  const date = new Date(at)
  return `${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
}

describe('automation agenda', () => {
  it('starts at local midnight and spans seven days', () => {
    const days = weekOf(now)
    expect(days[0]).toBe(new Date(2026, 0, 6).getTime())
    expect(days.map((day) => new Date(day).getDate())).toEqual([6, 7, 8, 9, 10, 11, 12])
    expect(weekEnd(now)).toBe(new Date(2026, 0, 13).getTime())
  })

  it('places schedules on their runs and lists the rest with no fixed time', () => {
    const { runs, unfixed } = plan(
      [
        automation('A1', { schedule: cron('30 9 * * 1-5') }),
        automation('A2', { schedule: cron('15 13 * * *', 'UTC') }),
        automation('A3', {
          schedule: { kind: 'at', time: new Date(2026, 0, 8, 14).toISOString() },
        }),
        automation('A4', { schedule: cron('0 8 * * *'), enabled: false }),
        automation('A5', { schedule: { kind: 'every', ms: 15 * 60_000 } }),
        automation('A6', {
          condition: { metric: 'context', of: '@ultimate', above: 30, cooldownMs: 0, armed: true },
        }),
        automation('A7', { schedule: cron('0 0 30 2 *') }),
      ],
      now,
      to,
    )
    const of = (id: string) => runs.filter((run) => run.automation.id === id)
    expect(of('A1').map((run) => local(run.at))).toEqual(['7 9:30', '8 9:30', '9 9:30', '12 9:30'])
    expect(of('A2').every((run) => new Date(run.at).getUTCHours() === 13)).toBe(true)
    expect(of('A3').map((run) => local(run.at))).toEqual(['8 14:00'])
    expect(of('A4')).toEqual([])
    expect(unfixed.map((item) => item.id)).toEqual(['A5', 'A6', 'A7'])
  })

  it('leaves out a run the list has not yet marked spent', () => {
    const { runs } = plan(
      [
        automation('A1', { schedule: { kind: 'at', time: new Date(now - 60_000).toISOString() } }),
        automation('A2', { schedule: cron('0 9 * * *'), nextAt: now - 3_600_000 }),
      ],
      now,
      to,
    )
    expect(runs.map((run) => `${run.automation.id} ${local(run.at)}`)[0]).toBe('A2 7 9:00')
    expect(runs.some((run) => run.automation.id === 'A1')).toBe(false)
  })
})
