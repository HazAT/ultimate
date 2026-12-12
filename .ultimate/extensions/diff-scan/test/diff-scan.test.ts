import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClassifyApi } from '../../../../extensions/classify/api.ts'
import type { ClassifyAnswer, ClassifyService } from '../../../../extensions/classify/api.ts'
import { parseOverlay } from '../../../../lib/agents.ts'
import { createUltimateClaudeCodeProvider } from '../../../../extensions/claude-code/server.ts'
import diffScan, { loadRules, parseDiff, scanDiff, validateRange } from '../server.ts'
import type { ReviewRule } from '../server.ts'

const temps: string[] = []
afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function makeTemp() {
  const dir = await mkdtemp(join(tmpdir(), 'diff-scan-test-'))
  temps.push(dir)
  return dir
}

describe('parseDiff', () => {
  it('routes prod vs test files and skips lockfiles, markdown, binaries, and deleted-only hunks', () => {
    const diff = [
      'diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml',
      '--- a/pnpm-lock.yaml',
      '+++ b/pnpm-lock.yaml',
      '@@ -1,2 +1,3 @@',
      ' packages:',
      '+  foo: 1.0.0',
      'diff --git a/README.md b/README.md',
      '--- a/README.md',
      '+++ b/README.md',
      '@@ -1,2 +1,3 @@',
      ' # Title',
      '+Some doc line',
      'diff --git a/logo.png b/logo.png',
      'Binary files a/logo.png and b/logo.png differ',
      'diff --git a/src/removed.ts b/src/removed.ts',
      'deleted file mode 100644',
      '--- a/src/removed.ts',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-export const old = 1',
      'diff --git a/server/main.ts b/server/main.ts',
      '--- a/server/main.ts',
      '+++ b/server/main.ts',
      '@@ -10,3 +10,1 @@',
      '-const gone = 1',
      '-const gone2 = 2',
      ' const stay = 3',
      '@@ -30,2 +28,4 @@',
      ' function boot() {',
      '+  run().catch((e) => console.error(e))',
      '+  return true',
      ' }',
      'diff --git a/extensions/tester/server.ts b/extensions/tester/server.ts',
      '--- a/extensions/tester/server.ts',
      '+++ b/extensions/tester/server.ts',
      '@@ -5,2 +5,3 @@',
      ' const x = 1',
      '+const y = 2',
      'diff --git a/server/foo.test.ts b/server/foo.test.ts',
      '--- a/server/foo.test.ts',
      '+++ b/server/foo.test.ts',
      '@@ -1,2 +1,3 @@',
      ' it("works", () => {',
      '+  expect(1).toBe(1)',
      ' })',
      'diff --git a/extensions/diff/test/helpers.ts b/extensions/diff/test/helpers.ts',
      '--- a/extensions/diff/test/helpers.ts',
      '+++ b/extensions/diff/test/helpers.ts',
      '@@ -1,1 +1,2 @@',
      ' export const a = 1',
      '+export const b = 2',
    ].join('\n')

    const hunks = parseDiff(diff)
    expect(hunks.map((h) => [h.file, h.scope, h.startLine, h.endLine])).toEqual([
      ['server/main.ts', 'prod', 28, 31],
      ['extensions/tester/server.ts', 'prod', 5, 6],
      ['server/foo.test.ts', 'test', 1, 3],
      ['extensions/diff/test/helpers.ts', 'test', 1, 2],
    ])
    expect(hunks[0].snippet).toBe('run().catch((e) => console.error(e)) | return true')
  })

  it('chunks hunks over 55 lines on blank/closing-brace boundaries with accurate line ranges', () => {
    const lines: string[] = []
    for (let i = 1; i <= 30; i++) lines.push(`+const a${i} = ${i}`)
    lines.push('+}')
    for (let i = 1; i <= 30; i++) lines.push(`+const b${i} = ${i}`)
    lines.push('-const removed = 0')
    lines.push('+const final = 1')

    const diff = [
      'diff --git a/server/big.ts b/server/big.ts',
      '--- a/server/big.ts',
      '+++ b/server/big.ts',
      `@@ -10,1 +20,${lines.length - 1} @@`,
      ...lines,
    ].join('\n')

    const hunks = parseDiff(diff)
    expect(hunks).toHaveLength(2)
    expect(hunks[0].startLine).toBe(20)
    expect(hunks[0].endLine).toBe(50)
    expect(hunks[0].diff.endsWith('+}')).toBe(true)
    expect(hunks[1].startLine).toBe(51)
    expect(hunks[1].endLine).toBe(81)
  })

  it('does not confuse added +++ b/ lines inside a hunk with a new file header', () => {
    const diff = [
      'diff --git a/parser.ts b/parser.ts',
      '--- a/parser.ts',
      '+++ b/parser.ts',
      '@@ -1,2 +1,4 @@',
      ' const header = [',
      '+++ b/fake.md',
      '+  "line",',
      ' ]',
    ].join('\n')
    const hunks = parseDiff(diff)
    expect(hunks).toHaveLength(1)
    expect(hunks[0].file).toBe('parser.ts')
    expect(hunks[0].startLine).toBe(1)
    expect(hunks[0].endLine).toBe(4)
  })
})

describe('loadRules', () => {
  it('loads the repository .ultimate/review-rules.json cleanly', async () => {
    const rules = await loadRules([resolve('.')])
    expect(rules.map((r) => [r.id, r.scope])).toEqual([
      ['defensive_ceremony', 'prod'],
      ['error_and_side_effect_hygiene', 'prod'],
      ['speculative_or_overbuilt', 'prod'],
      ['test_restates_implementation', 'test'],
    ])
  })

  it('falls back to built-in defaults when no rules file exists', async () => {
    const dir = await makeTemp()
    const rules = await loadRules([dir])
    expect(rules.length).toBeGreaterThanOrEqual(2)
    expect(rules.map((r) => r.id)).toContain('defensive_ceremony')
  })

  it('throws a loud clear error when .ultimate/review-rules.json is malformed JSON or invalid schema', async () => {
    const dir = await makeTemp()
    await mkdir(join(dir, '.ultimate'), { recursive: true })
    await writeFile(join(dir, '.ultimate/review-rules.json'), '{ not valid json')
    await expect(loadRules([dir])).rejects.toThrow(/Invalid JSON in .*review-rules\.json/)

    await writeFile(
      join(dir, '.ultimate/review-rules.json'),
      JSON.stringify([
        { id: 'bad', scope: 'bogus', instructions: 'x', criteria: { true: 'a', false: 'b' } },
      ]),
    )
    await expect(loadRules([dir])).rejects.toThrow(/malformed rule "bad"/)

    await writeFile(
      join(dir, '.ultimate/review-rules.json'),
      JSON.stringify([
        { id: 'dup', scope: 'prod', instructions: 'x', criteria: { true: 'a', false: 'b' } },
        { id: 'dup', scope: 'prod', instructions: 'y', criteria: { true: 'a', false: 'b' } },
      ]),
    )
    await expect(loadRules([dir])).rejects.toThrow(/unique non-empty id/)
  })
})

describe('scanDiff', () => {
  const rules: ReviewRule[] = [
    {
      id: 'rule_a',
      scope: 'prod',
      instructions: 'A?',
      criteria: { true: 'yes', false: 'no' },
    },
    {
      id: 'rule_b',
      scope: 'prod',
      instructions: 'B?',
      criteria: { true: 'yes', false: 'no' },
      threshold: 0.7,
    },
    {
      id: 'rule_test',
      scope: 'test',
      instructions: 'T?',
      criteria: { true: 'yes', false: 'no' },
    },
  ]

  const sampleDiff = [
    'diff --git a/a.ts b/a.ts',
    '+++ b/a.ts',
    '@@ -1,1 +1,2 @@',
    ' const a = 1',
    '+const a2 = 2',
    'diff --git a/b.ts b/b.ts',
    '+++ b/b.ts',
    '@@ -5,1 +5,2 @@',
    ' const b = 1',
    '+const b2 = 2',
    'diff --git a/c.test.ts b/c.test.ts',
    '+++ b/c.test.ts',
    '@@ -2,1 +2,2 @@',
    ' it("c", () => {',
    '+  expect(true).toBe(true)',
  ].join('\n')

  it('ranks flagged hunks by max probability, respects per-rule thresholds and limit, and routes prod vs test rules', async () => {
    const seenQuestions: Record<string, string[]> = {}
    let inFlight = 0
    let maxInFlight = 0
    const classify: Pick<ClassifyService, 'ask'> = {
      async ask({ state, questions }) {
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        await Promise.resolve()
        inFlight--
        const file = (state as { file: string }).file
        seenQuestions[file] = Object.keys(questions)
        const answers: Record<string, ClassifyAnswer> =
          file === 'a.ts'
            ? {
                rule_a: { type: 'noul', noul: 0.6 },
                rule_b: { type: 'noul', noul: 0.65 },
              }
            : file === 'b.ts'
              ? {
                  rule_a: { type: 'noul', noul: 0.58 },
                  rule_b: { type: 'noul', noul: 0.91 },
                }
              : { rule_test: { type: 'noul', noul: 0.75 } }
        const inputTokens = file === 'a.ts' ? 600 : file === 'b.ts' ? 700 : 500
        return { model: 'jev-1.14.0', answers, usage: { inputTokens } }
      },
    }

    const report = await scanDiff({
      classify,
      rules,
      diffText: sampleDiff,
      threshold: 0.55,
      limit: 2,
      signal: new AbortController().signal,
    })

    expect(maxInFlight).toBeLessThanOrEqual(4)
    expect(seenQuestions).toEqual({
      'a.ts': ['rule_a', 'rule_b'],
      'b.ts': ['rule_a', 'rule_b'],
      'c.test.ts': ['rule_test'],
    })
    const lines = report.split('\n')
    expect(lines[0]).toMatch(
      /^Scanned 3 hunks \(2 prod, 1 test; 1\.8k tokens, \d+\.\ds\) — 3 flagged \(threshold 0\.55, top 2 shown\):$/,
    )
    expect(lines[1]).toBe('- b.ts:5–6 [rule_b=0.91, rule_a=0.58] — const b2 = 2')
    expect(lines[2]).toBe('- c.test.ts:2–3 [rule_test=0.75] — expect(true).toBe(true)')
    expect(lines[3]).toContain('Advisory spotlight only:')
    expect(report).not.toContain('a.ts:')
  })

  it('returns a clean 0 flagged summary when no hunk crosses threshold', async () => {
    const classify: Pick<ClassifyService, 'ask'> = {
      async ask({ questions }) {
        return {
          model: 'jev-1.14.0',
          answers: Object.fromEntries(
            Object.keys(questions).map((id) => [id, { type: 'noul' as const, noul: 0.1 }]),
          ),
          usage: { inputTokens: 100 },
        }
      },
    }
    const report = await scanDiff({
      classify,
      rules,
      diffText: sampleDiff,
      threshold: 0.55,
      signal: new AbortController().signal,
    })
    expect(report).toMatch(
      /^Scanned 3 hunks \(2 prod, 1 test; 300 tokens, \d+\.\ds\) — 0 flagged \(threshold 0\.55\)\.$/,
    )
    expect(report).not.toContain('Advisory spotlight only')
  })
})

describe('diff_scan tool integration', () => {
  function makeTool({
    classify,
    apiKey,
  }: {
    classify?: Partial<ClassifyService>
    apiKey?: string
  }) {
    const ext = diffScan({
      projectRoot: resolve('.'),
      want: ((api: unknown) => (api === ClassifyApi ? classify : undefined)) as never,
      modelRuntime: {
        getAuth: vi.fn<() => Promise<{ auth: { apiKey: string } } | undefined>>(async () =>
          apiKey ? { auth: { apiKey } } : undefined,
        ),
      } as never,
    })
    return ext.tools![0] as unknown as {
      name: string
      deferred?: boolean
      replay?: string
      execute: (
        args: { range: string; threshold?: number; limit?: number },
        api: { env?: { cwd: string } },
        ctx: { abortSignal?: AbortSignal },
      ) => Promise<{ output: { type: string; text: string }[] }>
    }
  }

  it('rejects option-injection ranges and skips cleanly when classify is disabled, unkeyed, or paused', async () => {
    expect(() => validateRange('--output=/tmp/x')).toThrow(/Invalid git diff range/)
    expect(() => validateRange('HEAD --stat')).toThrow(/Invalid git diff range/)
    expect(() => validateRange('   ')).toThrow(/Invalid git diff range/)
    expect(validateRange('abc123..def456')).toBe('abc123..def456')

    const disabled = makeTool({ classify: undefined, apiKey: 'k' })
    expect(disabled.deferred).toBe(true)
    expect(disabled.replay).toBe('safe')
    const r1 = await disabled.execute({ range: 'HEAD~1..HEAD' }, {}, {})
    expect(r1.output[0].text).toBe('diff_scan skipped: classify extension is disabled.')

    const unkeyed = makeTool({
      classify: { paused: async () => false, ask: vi.fn<ClassifyService['ask']>() },
      apiKey: undefined,
    })
    const r2 = await unkeyed.execute({ range: 'HEAD~1..HEAD' }, {}, {})
    expect(r2.output[0].text).toBe('diff_scan skipped: TYPESAFE_API_KEY is not configured.')

    const paused = makeTool({
      classify: { paused: async () => true, ask: vi.fn<ClassifyService['ask']>() },
      apiKey: 'k',
    })
    const r3 = await paused.execute({ range: 'HEAD~1..HEAD' }, {}, {})
    expect(r3.output[0].text).toBe('diff_scan skipped: classify is temporarily paused.')
  })

  it('ships a valid .ultimate/agents/reviewer.md overlay adding diff_scan', async () => {
    const text = await readFile(resolve('.ultimate/agents/reviewer.md'), 'utf8')
    const runtime = await ModelRuntime.create()
    runtime.registerNativeProvider(createUltimateClaudeCodeProvider())
    const overlay = parseOverlay(text, '.ultimate/agents/reviewer.md', runtime)
    expect(overlay.name).toBe('reviewer')
    expect(overlay.addTools).toEqual(['diff_scan'])
    expect(overlay.instructions).toContain('diff_scan')
  })
})
