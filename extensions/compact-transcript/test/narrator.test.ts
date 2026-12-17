import { describe, expect, it, vi } from 'vitest'
import { buildNarratorPrompt, cleanNarratorLine, createNarrator } from '../narrator.ts'
import type { NarrateRequest, NarrateStep } from '../refs.ts'
import { sanitizeNarratorRequest, scrubText } from '../scrub.shared.ts'

const digest: NarrateRequest = { runKey: 'work-after:1', phase: 'Reading', steps: [] }
const signal = () => new AbortController().signal
const line = (text: string) => ({ ok: true, text }) as const
const summary = { ok: true, line: 'Reading the file' } as const
const aborted = { ok: false, reason: 'aborted' }

it('redacts credentials before clipping any digest field', () => {
  const secrets = [
    'sk-inlineExample',
    'ghp_inlineExample',
    'bearer-example',
    'example-user:example-password',
    'url-password',
    'mixed12345letters67890',
    'service auth value',
    'digest-user',
    'form-password',
    'header=example',
    'labelled secret phrase',
    'short escaped password',
    'abCDE/FGHIJK/LMNOpQRST/UVWXYZ0123',
  ]
  const sensitive =
    [
      `Using ${secrets[0]} and ${secrets[1]}`,
      `Bearer ${secrets[2]}`,
      `https://${secrets[3]}@example.org?password=${secrets[4]}`,
      secrets[5],
      `"api_key": "${secrets[6]}"`,
      `Digest username="${secrets[7]}", realm="realm"`,
      `-u '${secrets[8]}'`,
      `Cookie: sid=example; ${secrets[9]}`,
      `password: ${secrets[10]}`,
      `password=$'${secrets[11]}'`,
      secrets[12],
    ].join('\n') + '\n'
  const scrubbed = scrubText(sensitive)
  const filler = ' ordinary text'.repeat(65)
  const steps: NarrateStep[] = Array.from({ length: 8 }, (_, i) => ({
    kind: 'tool',
    status: 'running',
    name: `${i} ${sensitive}${filler}`,
    summary: sensitive + filler,
    result: sensitive + filler,
  }))
  const request = {
    runKey: '   run ' + sensitive + filler,
    phase: '  Reading ' + sensitive + filler,
    prompt: sensitive + filler,
    steps,
    thinking: filler + sensitive + ' preserved tail',
    previousLine: sensitive + filler,
  }
  const sanitized = sanitizeNarratorRequest(request)
  for (const secret of secrets) {
    expect(scrubbed).not.toContain(secret)
    expect(JSON.stringify(sanitized)).not.toContain(secret)
  }
  expect(scrubbed).toContain('Using [redacted] and [redacted]')
  expect(sanitized.runKey).toHaveLength(120)
  expect(sanitized.runKey).toMatch(/^run /)
  expect(sanitized.phase).toHaveLength(32)
  expect(sanitized.prompt).toHaveLength(300)
  expect(sanitized.prompt).not.toMatch(/\s{2}|\n/)
  expect(sanitized.steps).toHaveLength(5)
  expect(sanitized.steps[0].name).toMatch(/^3 /)
  expect(sanitized.steps[0].name).toHaveLength(40)
  expect(sanitized.steps[0].summary).toHaveLength(140)
  expect(sanitized.steps[0].result).toHaveLength(100)
  expect(sanitized.thinking).toHaveLength(400)
  expect(sanitized.thinking).toMatch(/preserved tail$/)
  expect(sanitized.previousLine).toHaveLength(100)
  expect(sanitizeNarratorRequest({ ...digest, thinking: '  ' }).thinking).toBeUndefined()
  const prompt = buildNarratorPrompt(request)
  expect(prompt.length).toBeLessThanOrEqual(1800)
  expect(prompt).toContain('Recent steps:')
  expect(prompt).toContain('Latest thinking:')
  for (const secret of secrets) expect(prompt).not.toContain(secret)
})

it('cleans the first meaningful line and caps words and characters', () => {
  expect(cleanNarratorLine('\n ```text\n- "Reading   the file."\nNext line')).toBe(
    'Reading the file',
  )
  expect(cleanNarratorLine('   •   . ')).toBeUndefined()
  // Fresh first run, 2026-12-16: a 10-word cap cut "…how I can help based on the empty repo" after "based".
  expect(
    cleanNarratorLine(
      'Explaining the repository status and how I can help based on the empty repo.',
    ),
  ).toBe('Explaining the repository status and how I can help based on the empty repo')
  expect(cleanNarratorLine(`Checking ${'many '.repeat(40)}files`)).toBe(
    `Checking ${'many '.repeat(21)}many…`,
  )
  expect(cleanNarratorLine('word,'.repeat(40))).toHaveLength(120)
  expect(
    cleanNarratorLine(
      'Tracing v2 migrations and legacy automation-event handling\nTracing v2 migrations and legacy automation-event handling',
    ),
  ).toBe('Tracing v2 migrations and legacy automation-event handling')
})

describe('live narrator', () => {
  it('coalesces requests and aborts only the caller that left', async () => {
    const reply = Promise.withResolvers<ReturnType<typeof line>>()
    const ask = vi.fn<Parameters<typeof createNarrator>[0]['ask']>(
      (_prompt: string, _signal: AbortSignal) => reply.promise,
    )
    const narrator = createNarrator({ ask })
    const first = new AbortController()
    const a = narrator.narrate(1, digest, first.signal)
    const b = narrator.narrate(1, digest, signal())
    expect(ask).toHaveBeenCalledTimes(1)
    first.abort()
    await expect(a).resolves.toEqual(aborted)
    expect(ask.mock.calls[0][1].aborted).toBe(false)
    reply.resolve(line('Reading the file'))
    await expect(b).resolves.toEqual(summary)
  })

  it('cancels the model when every caller leaves, including on dispose', async () => {
    const ask = vi.fn<Parameters<typeof createNarrator>[0]['ask']>(
      (_prompt: string, modelSignal: AbortSignal) =>
        new Promise<ReturnType<typeof line>>((_resolve, reject) => {
          modelSignal.addEventListener('abort', () => reject(modelSignal.reason), { once: true })
        }),
    )
    const narrator = createNarrator({ ask })
    const first = new AbortController()
    const second = new AbortController()
    const a = narrator.narrate(1, digest, first.signal)
    const b = narrator.narrate(1, digest, second.signal)
    first.abort()
    second.abort()
    expect(ask.mock.calls[0][1].aborted).toBe(true)
    await expect(Promise.all([a, b])).resolves.toEqual([aborted, aborted])
    const other = narrator.narrate(2, digest, signal())
    narrator.dispose()
    await expect(other).resolves.toEqual(aborted)
    expect(ask.mock.calls[1][1].aborted).toBe(true)
  })

  it('throttles within a run and refreshes changed work after the interval', async () => {
    let now = 0
    const ask = vi.fn<Parameters<typeof createNarrator>[0]['ask']>(async () =>
      line('Reading the file'),
    )
    const narrator = createNarrator({ ask, now: () => now })
    const changed = { ...digest, phase: 'Testing' }
    await expect(narrator.narrate(1, digest, signal())).resolves.toEqual(summary)
    now = 4499
    await expect(narrator.narrate(1, changed, signal())).resolves.toEqual({
      ...summary,
      cached: true,
    })
    expect(ask).toHaveBeenCalledTimes(1)
    now++
    await expect(narrator.narrate(1, changed, signal())).resolves.toEqual(summary)
    now += 4500
    await expect(
      narrator.narrate(1, { ...changed, thinking: 'few more words' }, signal()),
    ).resolves.toEqual({
      ...summary,
      cached: true,
    })
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('refreshes cache recency on read and evicts the least recently used run', async () => {
    const ask = vi.fn<Parameters<typeof createNarrator>[0]['ask']>(async () =>
      line('Reading the file'),
    )
    const narrator = createNarrator({ ask, maxCacheEntries: 2, minIntervalMs: 0 })
    for (const id of [1, 2, 1, 3]) await narrator.narrate(id, digest, signal())
    await expect(narrator.narrate(1, digest, signal())).resolves.toEqual({
      ...summary,
      cached: true,
    })
    await expect(narrator.narrate(2, digest, signal())).resolves.toEqual(summary)
    expect(ask).toHaveBeenCalledTimes(4)
  })

  it('returns no-model and errors as data, and keeps any cached line', async () => {
    let now = 0
    const ask = vi.fn<Parameters<typeof createNarrator>[0]['ask']>(async () =>
      line('Reading the file'),
    )
    const narrator = createNarrator({ ask, now: () => now })
    ask.mockResolvedValueOnce({ ok: false, reason: 'no-model' })
    await expect(narrator.narrate(1, digest, signal())).resolves.toEqual({
      ok: false,
      reason: 'no-model',
    })
    await expect(narrator.narrate(1, digest, signal())).resolves.toEqual({
      ok: false,
      reason: 'throttled',
    })
    now += 4500
    await narrator.narrate(1, digest, signal())
    now += 4500
    ask.mockRejectedValueOnce(new Error('Provider failed'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await expect(narrator.narrate(1, { ...digest, phase: 'Testing' }, signal())).resolves.toEqual(
        {
          ok: false,
          reason: 'error',
          line: summary.line,
        },
      )
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
    }
  })

  it('scrubs credentials spanning truncation boundaries before clipping thinking, prompt, summary and result', () => {
    const boundaryThinking = `lead password=demo-password ${'a'.repeat(395)}`
    const boundaryPrompt = `${'p'.repeat(290)} token=prompt-secret tail`
    const boundarySummary = `${'s'.repeat(130)} --user alice:summary-secret`
    const boundaryResult = `${'r'.repeat(90)} password=result-secret tail`
    const prompt = buildNarratorPrompt({
      runKey: 'work-after:1',
      phase: 'Thinking',
      prompt: boundaryPrompt,
      thinking: boundaryThinking,
      steps: [
        {
          kind: 'tool',
          name: 'bash',
          summary: boundarySummary,
          status: 'done',
          result: boundaryResult,
        },
      ],
    })
    for (const secret of ['demo-password', 'prompt-secret', 'summary-secret', 'result-secret'])
      expect(prompt).not.toContain(secret)
    expect(prompt.length).toBeLessThanOrEqual(1800)
  })

  it('isolates concurrent requests for different runs on one conversation while keeping one in flight', async () => {
    let active = 0
    let maxActive = 0
    const first = Promise.withResolvers<{ ok: true; text: string }>()
    const second = Promise.withResolvers<{ ok: true; text: string }>()
    const ask = vi.fn<Parameters<typeof createNarrator>[0]['ask']>(async (input) => {
      active++
      maxActive = Math.max(maxActive, active)
      try {
        return input.includes('old step') ? await first.promise : await second.promise
      } finally {
        active--
      }
    })
    const narrator = createNarrator({ ask, minIntervalMs: 4500 })
    const oldReq = {
      ...digest,
      runKey: 'work-after:old',
      steps: [
        { kind: 'tool' as const, name: 'read', summary: 'old step', status: 'running' as const },
      ],
    }
    const newReq = {
      ...digest,
      runKey: 'work-after:new',
      steps: [
        { kind: 'tool' as const, name: 'read', summary: 'new step', status: 'running' as const },
      ],
    }

    const oldCall = narrator.narrate(1, oldReq, signal())
    const newCallA = narrator.narrate(1, newReq, signal())
    const waitingAbort = new AbortController()
    const newCallAborted = narrator.narrate(1, newReq, waitingAbort.signal)
    const newCallB = narrator.narrate(1, newReq, signal())

    expect(ask).toHaveBeenCalledTimes(1)
    waitingAbort.abort()
    await expect(newCallAborted).resolves.toEqual({ ok: false, reason: 'aborted' })

    first.resolve(line('Reading old work'))
    await expect(oldCall).resolves.toEqual({ ok: true, line: 'Reading old work' })
    second.resolve(line('Reading new work'))
    await expect(Promise.all([newCallA, newCallB])).resolves.toEqual([
      { ok: true, line: 'Reading new work' },
      { ok: true, line: 'Reading new work' },
    ])
    expect(ask).toHaveBeenCalledTimes(2)
    expect(maxActive).toBe(1)
  })

  it('does not start a queued different-run request after dispose', async () => {
    const first = Promise.withResolvers<{ ok: true; text: string }>()
    const ask = vi.fn<Parameters<typeof createNarrator>[0]['ask']>(
      async (_input, askSignal) =>
        new Promise((resolve) => {
          askSignal.addEventListener('abort', () => resolve({ ok: false, reason: 'error' }), {
            once: true,
          })
          first.promise.then(resolve, () => resolve({ ok: false, reason: 'error' }))
        }),
    )
    const narrator = createNarrator({ ask })
    const oldCall = narrator.narrate(1, { ...digest, runKey: 'work-after:old' }, signal())
    const newCall = narrator.narrate(1, { ...digest, runKey: 'work-after:new' }, signal())
    narrator.dispose()
    await expect(Promise.all([oldCall, newCall])).resolves.toEqual([
      { ok: false, reason: 'aborted' },
      { ok: false, reason: 'aborted' },
    ])
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
