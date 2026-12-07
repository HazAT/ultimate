import { stripVTControlCharacters } from 'node:util'
import { formatDuration } from '../../lib/format.shared.ts'

const pnpmLine = /^([\w@./-]+ [\w:.-]+?)(\$ |: )(.*)$/
const failureLine = /^(?:FAIL|[×✗✖])\s/
const testName = (line: string) => line.replace(failureLine, '').replace(/\s+/g, ' ').trim()

export function captureCheckOutput() {
  const started = performance.now()
  const partials = new Map<'stdout' | 'stderr', string>()
  const failed = new Set<string>()
  const failedFiles = new Set<string>()
  const stages = new Map<string, { started: number; seen: number; ms?: number }>()
  let sequence = 0
  let lastLine = ''
  let tail = ''

  const observe = (raw: string) => {
    const plain = stripVTControlCharacters(raw).trim()
    if (!plain) return
    lastLine = plain.slice(0, 200)
    const lifecycle = failureLine.test(plain) ? null : pnpmLine.exec(plain)
    const label = lifecycle?.[1]
    const line = lifecycle?.[3].trim() ?? plain
    if (label && lifecycle?.[2] === '$ ') {
      if (label.length > 160) return
      stages.delete(label)
      stages.set(label, { started: performance.now(), seen: ++sequence })
      if (stages.size > 12) stages.delete(stages.keys().next().value!)
      return
    }
    const stage = label ? stages.get(label) : undefined
    if (stage && stage.ms === undefined) {
      stage.seen = ++sequence
      if (line === 'Done' || line === 'Failed') stage.ms = performance.now() - stage.started
    }
    if (!failureLine.test(line) || line === '✖ failing tests:') return
    const name = (line[0] === '✖' ? line.replace(/\s+\([\d.]+ms\)$/, '') : line).slice(0, 300)
    const failure = label ? `${label}: ${name}`.slice(0, 300) : name
    if (line.startsWith('FAIL') && failedFiles.size < 5)
      failedFiles.add(label ? `${label}: ${testName(name)}` : testName(name))
    if (failed.has(failure)) return
    failed.add(failure)
    if (failed.size > 20) failed.delete(failed.values().next().value!)
  }

  const finish = () => {
    for (const partial of partials.values()) observe(partial)
    partials.clear()
  }

  return {
    append(text: string, stream: 'stdout' | 'stderr') {
      tail = (tail + text).slice(-3000)
      const lines = ((partials.get(stream) ?? '') + text).split('\n')
      partials.delete(stream)
      partials.set(stream, lines.pop()!.slice(0, 1000))
      for (const line of lines) observe(line)
    },
    get tail() {
      return tail.trim()
    },
    summary() {
      finish()
      return lastLine || undefined
    },
    report(reason: string, heading: string, timedOut = false) {
      finish()
      const now = performance.now()
      const active = [...stages]
        .filter(([, stage]) => stage.ms === undefined)
        .toSorted(([, a], [, b]) => b.seen - a.seen)[0]?.[0]
      const activity = active
        ? `Last active stage: ${active}`
        : lastLine && `Last output before timeout: ${lastLine}`
      const timings = [...stages].flatMap(([name, stage]) => {
        if (stage.ms !== undefined) return [`${name} · ${formatDuration(stage.ms)}`]
        return timedOut ? [`${name} · ${formatDuration(now - stage.started)} before timeout`] : []
      })
      const tests = [...failed]
      const details = [
        reason,
        ...(timedOut && activity ? [activity] : []),
        ...(tests.length ? [heading, ...tests] : []),
        ...(timings.length ? [`Elapsed: ${formatDuration(now - started)}`, ...timings] : []),
      ]
      const names = failedFiles.size ? [...failedFiles] : tests.slice(0, 5).map(testName)
      return { details: details.join('\n'), cause: [reason, ...names].join(': ') }
    },
  }
}
