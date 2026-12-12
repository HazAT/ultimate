import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import { int, num, obj, opt, str } from '@earendil-works/pi-schema'
import { ClassifyApi } from '../../../extensions/classify/api.ts'
import type { ClassifyQuestion, ClassifyService } from '../../../extensions/classify/api.ts'
import { ignoring, isMissing } from '../../../lib/errors.shared.ts'
import { git } from '../../../lib/git.ts'
import { readOnly } from '../../../lib/replay.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'

export type ReviewRule = {
  id: string
  scope: 'prod' | 'test' | 'all'
  instructions: string
  criteria: { true: string; false: string }
  threshold?: number
}
export type DiffHunk = {
  file: string
  scope: 'prod' | 'test'
  startLine: number
  endLine: number
  diff: string
  snippet: string
}

const DEFAULT_RULES: readonly ReviewRule[] = [
  {
    id: 'defensive_ceremony',
    scope: 'prod',
    instructions: 'Does added (+) code contain needless defensive syntax, guards, or spreads?',
    criteria: { true: 'Needless defensive ceremony.', false: 'Guards prevent real bugs.' },
  },
  {
    id: 'error_and_side_effect_hygiene',
    scope: 'prod',
    instructions: 'Does added (+) code swallow errors, return empty fallbacks, or bypass helpers?',
    criteria: { true: 'Ad-hoc error/timer/fallback smell.', false: 'Clean or none present.' },
  },
]

const DIFF_ARGS = ['-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-color', '-U6']
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const skipped = (f: string) =>
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|bun\.lockb?)$|\.(lock|mdx?)$/i.test(
    f,
  )
const isTest = (f: string) => /(^|\/)tests?\/|\.(test|spec)\.[^/]+$/i.test(f)
const newLines = (ls: readonly string[]) => ls.filter((l) => !/^[-\\]/.test(l)).length
const out = (text: string) => ({ output: [{ type: 'text' as const, text }] })

export function validateRange(range: string) {
  const trimmed = range.trim()
  if (!trimmed || trimmed.startsWith('-') || /[\s\0]/.test(trimmed))
    throw new Error(`Invalid git diff range ${JSON.stringify(range)}: pass "base..head"`)
  return trimmed
}

export function parseDiff(diffText: string): DiffHunk[] {
  const hunks: DiffHunk[] = []
  let file = ''
  let skip = false
  let cur: { file: string; startLine: number; lines: string[] } | undefined
  const push = (f: string, startLine: number, slice: string[]) => {
    const added = slice.filter((l) => l.startsWith('+')).map((l) => l.slice(1).trim())
    if (!added.length) return
    const shown = (added.some(Boolean) ? added.filter(Boolean) : ['(blank lines)'])
      .slice(0, 2)
      .join(' | ')
    hunks.push({
      file: f,
      scope: isTest(f) ? 'test' : 'prod',
      startLine,
      endLine: startLine + Math.max(newLines(slice) - 1, 0),
      diff: slice.join('\n'),
      snippet: shown.length > 140 ? `${shown.slice(0, 139)}…` : shown,
    })
  }
  const flush = () => {
    if (!cur) return
    const { file: f, startLine, lines } = cur
    cur = undefined
    if (lines.length <= 55) return push(f, startLine, lines)
    for (let start = 0, offset = 0; start < lines.length;) {
      let end = Math.min(start + 45, lines.length)
      if (end < lines.length)
        for (let k = end - 1; k > start + 20; k--)
          if (/^[+ ]?\s*(\}|$)/.test(lines[k])) {
            end = k + 1
            break
          }
      const slice = lines.slice(start, end)
      push(f, startLine + offset, slice)
      offset += newLines(slice)
      start = end
    }
  }
  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      flush()
      file = ''
      skip = false
    } else if (line.startsWith('@@ ')) {
      flush()
      if (file && !skip)
        cur = { file, startLine: Number(/\+(\d+)/.exec(line)?.[1] ?? 1), lines: [] }
    } else if (cur && /^[+\- \\]/.test(line)) {
      cur.lines.push(line)
    } else if (!cur && /^(Binary files |GIT binary patch$|\+\+\+ \/dev\/null$)/.test(line)) {
      skip = true
    } else if (!cur && line.startsWith('+++ b/')) {
      file = line.slice(6)
      skip = skipped(file)
    }
  }
  flush()
  return hunks
}

export async function loadRules(roots: readonly string[]): Promise<readonly ReviewRule[]> {
  for (const root of new Set(roots)) {
    const path = join(root, '.ultimate/review-rules.json')
    const raw = await readFile(path, 'utf8').catch(ignoring(isMissing))
    if (raw === undefined) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      throw new Error(`Invalid JSON in ${path}: ${String(error)}`, { cause: error })
    }
    const items = Array.isArray(parsed)
      ? parsed
      : isObj(parsed) && Array.isArray(parsed.rules)
        ? parsed.rules
        : undefined
    if (!items) throw new Error(`Invalid ${path}: expected a JSON array of rules`)
    const seen = new Set<string>()
    return items.map((item, i) => {
      if (!isObj(item) || !nonEmpty(item.id) || seen.has(item.id))
        throw new Error(`Invalid ${path}: rule[${i}] needs a unique non-empty id`)
      seen.add(item.id)
      const { id, scope, instructions, criteria, threshold } = item
      const okScope = scope === 'prod' || scope === 'test' || scope === 'all'
      const okThreshold =
        threshold === undefined ||
        (typeof threshold === 'number' &&
          Number.isFinite(threshold) &&
          threshold >= 0 &&
          threshold <= 1)
      if (
        !okScope ||
        !nonEmpty(instructions) ||
        !isObj(criteria) ||
        !nonEmpty(criteria.true) ||
        !nonEmpty(criteria.false) ||
        !okThreshold
      )
        throw new Error(`Invalid ${path}: malformed rule "${id}"`)
      return {
        id,
        scope,
        instructions,
        criteria: { true: criteria.true, false: criteria.false },
        threshold,
      }
    })
  }
  return DEFAULT_RULES
}

export async function scanDiff(opts: {
  classify: Pick<ClassifyService, 'ask'>
  rules: readonly ReviewRule[]
  diffText: string
  threshold?: number
  limit?: number
  signal: AbortSignal
}) {
  const { classify, rules, diffText, threshold = 0.55, limit = 8, signal } = opts
  const hunks = parseDiff(diffText)
  const prod = hunks.filter((h) => h.scope === 'prod').length
  if (!hunks.length) return 'Scanned 0 hunks (0 prod, 0 test) — 0 flagged.'
  const startedAt = Date.now()
  const local = new AbortController()
  const runSignal = AbortSignal.any([signal, local.signal])
  const flagged: { hunk: DiffHunk; hits: { id: string; prob: number }[] }[] = []
  let next = 0
  let tokens = 0
  await Promise.all(
    Array.from({ length: Math.min(4, hunks.length) }, async () => {
      while (next < hunks.length) {
        const hunk = hunks[next++]
        const applicable = rules.filter((r) => r.scope === 'all' || r.scope === hunk.scope)
        if (!applicable.length) continue
        const questions: Record<string, ClassifyQuestion> = Object.fromEntries(
          applicable.map((r) => [
            r.id,
            { type: 'noul', instructions: r.instructions, criteria: r.criteria },
          ]),
        )
        try {
          const { file, startLine, endLine, diff } = hunk
          const { answers, usage } = await classify.ask(
            { state: { file, startLine, endLine, diff }, questions },
            runSignal,
          )
          tokens += usage.inputTokens
          const hits = applicable
            .flatMap((r) => {
              const ans = answers[r.id]
              const prob = ans?.type === 'noul' ? ans.noul : 0
              return prob >= (r.threshold ?? threshold) ? [{ id: r.id, prob }] : []
            })
            .toSorted((a, b) => b.prob - a.prob)
          if (hits.length) flagged.push({ hunk, hits })
        } catch (error) {
          local.abort()
          throw error
        }
      }
    }),
  )
  flagged.sort((a, b) => b.hits[0].prob - a.hits[0].prob)
  const shown = flagged.slice(0, limit)
  const tok = tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens)
  const head = `Scanned ${hunks.length} hunks (${prod} prod, ${hunks.length - prod} test; ${tok} tokens, ${((Date.now() - startedAt) / 1000).toFixed(1)}s)`
  if (!shown.length) return `${head} — 0 flagged (threshold ${threshold.toFixed(2)}).`
  const cap = flagged.length > shown.length ? `, top ${shown.length} shown` : ''
  return [
    `${head} — ${flagged.length} flagged (threshold ${threshold.toFixed(2)}${cap}):`,
    ...shown.map(({ hunk, hits }) => {
      const tags = hits.map((h) => `${h.id}=${h.prob.toFixed(2)}`).join(', ')
      return `- ${hunk.file}:${hunk.startLine}–${hunk.endLine} [${tags}] — ${hunk.snippet}`
    }),
    'Advisory spotlight only: inspect each flagged hunk in full context, discard false positives, and raise a P2/P3 finding only when a simpler or cleaner alternative is genuinely warranted.',
  ].join('\n')
}

export default function diffScan(
  host: Pick<ExtensionHost, 'want' | 'projectRoot' | 'modelRuntime'>,
) {
  host.want(ClassifyApi)
  return defineExtension({
    name: 'diff-scan',
    tools: [
      defineTool({
        name: 'diff_scan',
        deferred: true,
        ...readOnly,
        description:
          'Advisory read-only diff scan using Jev rules from .ultimate/review-rules.json to spotlight defensive ceremony, error/side-effect hygiene, speculative complexity, or implementation-restating tests.',
        parameters: obj({
          range: str({ description: 'Git diff revision or range, e.g. "base..head".' }),
          threshold: opt(
            num({ minimum: 0, maximum: 1, description: 'Min probability (0..1); default 0.55.' }),
          ),
          limit: opt(int({ minimum: 1, description: 'Max flagged hunks returned; default 8.' })),
        }),
        async execute({ range, threshold = 0.55, limit = 8 }, api, ctx) {
          const validated = validateRange(range)
          const clamped = Number.isFinite(threshold) ? Math.min(1, Math.max(0, threshold)) : 0.55
          const signal = ctx.abortSignal ?? new AbortController().signal
          const classify = host.want(ClassifyApi)
          if (!classify) return out('diff_scan skipped: classify extension is disabled.')
          if (!(await host.modelRuntime.getAuth('typesafe', { signal }))?.auth.apiKey)
            return out('diff_scan skipped: TYPESAFE_API_KEY is not configured.')
          if (await classify.paused(signal))
            return out('diff_scan skipped: classify is temporarily paused.')
          const cwd = api.env?.cwd ?? host.projectRoot
          const rules = await loadRules([cwd, host.projectRoot])
          const diffText = await git(
            { cwd, signal, maxBuffer: 8 * 1024 * 1024 },
            ...DIFF_ARGS,
            validated,
            '--',
          )
          try {
            return out(
              await scanDiff({ classify, rules, diffText, threshold: clamped, limit, signal }),
            )
          } catch (error) {
            if (signal.aborted) throw error
            const msg = error instanceof Error ? error.message : String(error)
            return out(`diff_scan skipped: ${msg}`)
          }
        },
      }),
    ],
  })
}
