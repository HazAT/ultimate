import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { EntryRecord, EntryId } from '@earendil-works/pi-durable'
import { describe, expect, it } from 'vitest'
import {
  anchorSelector,
  classifyToolStep,
  compactRows,
  isOpenIn,
  openIn,
  partsOf,
  partialIsWorkOnly,
  placeMarks,
  runOf,
  summarizeWorkRun,
} from '../../web/src/app/compact.ts'
import type { CompactPart, WorkRun } from '../../web/src/app/compact.ts'

let nextId = 1
const entry = (kind: string, message?: object, data?: object) =>
  ({
    id: nextId++,
    conversationId: 1,
    kind,
    ...(message ? { model: [message] } : {}),
    ...(data ? { data } : {}),
  }) as unknown as EntryRecord
const user = (text: string) => entry('pi.user', { role: 'user', content: text })
const system = () => entry('pi.system', { role: 'system', sections: {} })
const thinking = (text = 'Considering') => ({ type: 'thinking', thinking: text })
const text = (value: string) => ({ type: 'text', text: value })
const call = (name: string) => ({ type: 'toolCall', id: `call-${nextId}-${name}`, name })
const assistant = (stopReason: string, ...content: object[]) =>
  entry('pi.assistant', { role: 'assistant', stopReason, content })
const result = () => entry('pi.tool-result', { role: 'toolResult', toolCallId: 'orphan' })
const names = new Set(['message', 'branch'])
const visible = (block: { name: string }) => names.has(block.name)

/** Rows as ids: `n` a whole entry, `n:a,b` its blocks, `[…] ×steps` a folded run. */
const shape = (rows: (CompactPart | WorkRun)[]) =>
  rows.map((row) => ('work' in row ? `[${row.work.map(part).join(' ')}] ×${row.steps}` : part(row)))
const part = (row: CompactPart) =>
  row.blocks ? `${row.entry.id}:${row.blocks.join(',')}` : String(row.entry.id)

describe('compact rows', () => {
  it('folds a run of tool calls between an input and its answer, and leaves the answer whole', () => {
    nextId = 1
    const rows = compactRows(
      [
        user('check the tests'),
        system(),
        assistant('toolUse', thinking(), call('bash')),
        assistant('toolUse', text('Reading it.'), call('read'), call('read')),
        assistant('stop', thinking(), text('All green.')),
      ],
      visible,
    )
    expect(shape(rows)).toEqual(['1', '[2 3 4] ×4', '5'])
  })

  it('keeps visible tool calls as rows that split a run, in their order', () => {
    nextId = 1
    const rows = compactRows(
      [
        assistant('toolUse', thinking(), call('message')),
        assistant('toolUse', call('bash'), call('branch'), call('note'), call('read')),
        assistant('toolUse', call('message')),
        assistant('stop', text('Started it.')),
      ],
      visible,
    )
    expect(shape(rows)).toEqual(['[1:0] ×1', '1:1', '[2:0] ×1', '2:1', '[2:2,3] ×2', '3', '4'])
  })

  it('ends a run at messages and other entries, which stay visible', () => {
    nextId = 1
    const rows = compactRows(
      [
        entry('board.message', undefined, { from: 4, text: 'Landed' }),
        assistant('toolUse', call('bash')),
        result(),
        entry('lineage.note', undefined, { text: 'note' }),
        assistant('toolUse', call('edit')),
        assistant('stop', text('Done.')),
      ],
      visible,
    )
    expect(shape(rows)).toEqual(['1', '[2 3] ×2', '4', '[5] ×1', '6'])
  })

  it('counts coordination beside agent calls in one run, without folding user-facing calls or failed landings', () => {
    nextId = 1
    const rows = compactRows(
      [
        user('Coordinate the change'),
        assistant('toolUse', call('branch'), { ...call('message'), arguments: { to: '#7' } }),
        entry('subagents.report'),
        entry('lineage.note'),
        entry('board.message', { role: 'user', content: 'Agent update' }, { from: 7 }),
        entry('prompt.build'),
        entry('workspaces.lander-report', undefined, { outcome: { outcome: 'landed' } }),
        entry('board.wake'),
        assistant('toolUse', call('ask'), { ...call('message'), arguments: { to: 'user' } }),
        entry('workspaces.lander-report', undefined, { outcome: { outcome: 'failed' } }),
        assistant('stop', text('Done')),
      ],
      (block) =>
        block.name === 'ask' || (block.name === 'message' && block.arguments?.to === 'user'),
      false,
      (item) => item.kind === 'board.wake',
      (item) =>
        ['subagents.report', 'lineage.note', 'board.message', 'prompt.build'].includes(item.kind) ||
        (item.kind === 'workspaces.lander-report' &&
          (item.data as { outcome: { outcome: string } }).outcome.outcome === 'landed'),
    )
    expect(shape(rows)).toEqual(['1', '[2 3 4 5 6 7 8] ×7', '9', '10', '11'])
    const summary = summarizeWorkRun(rows[1] as WorkRun, undefined, new Map(), new Map(), false)
    expect(summary.totalSteps).toBe(7)
    expect(summary.counts.map(({ label }) => label)).toEqual([
      '1 delegation',
      '4 updates',
      '1 reload',
      '1 landed',
    ])
    expect(summary.steps.at(-1)).toEqual({ kind: 'tool', name: 'lander', summary: 'landed' })
  })

  it('passes transcript entries to workEntry so a handoff brief stays outside WorkRow while later agent messages fold in', () => {
    nextId = 1
    const rows = compactRows(
      [
        entry('pi.reset'),
        system(),
        entry('board.message', { role: 'user', content: 'Handoff brief' }, { from: 47 }),
        assistant('toolUse', call('read')),
        entry('board.message', { role: 'user', content: 'Mid-run steer' }, { from: 47 }),
        assistant('toolUse', call('edit')),
        assistant('stop', text('Done.')),
      ],
      visible,
      false,
      undefined,
      (item, entries) =>
        item.kind === 'board.message' &&
        (item.data as { from?: unknown } | undefined)?.from !== 'user' &&
        entries.find((candidate) => candidate.kind === 'board.message')?.id !== item.id,
    )
    expect(shape(rows)).toEqual(['1', '2', '3', '[4 5 6] ×3', '7'])
  })

  it('shows a run without steps as it is, and errors whole', () => {
    nextId = 1
    const rows = compactRows(
      [
        user('hello'),
        system(),
        assistant('toolUse', thinking(''), text('Let me look.')),
        assistant('error'),
      ],
      visible,
    )
    expect(shape(rows)).toEqual(['1', '2', '3', '4'])
  })

  it('folds the open run at the end of a working conversation', () => {
    nextId = 1
    const rows = compactRows([user('go'), assistant('toolUse', call('bash'))], visible)
    expect(shape(rows)).toEqual(['1', '[2] ×1'])
  })

  it('keeps the calls its test keeps, by more than their name', () => {
    nextId = 1
    const script = { ...call('codemode'), arguments: { sent: true } }
    const rows = compactRows(
      [assistant('toolUse', call('codemode'), script), assistant('stop', text('Asked.'))],
      (block) => block.name === 'codemode' && block.arguments?.sent === true,
    )
    expect(shape(rows)).toEqual(['[1:0] ×1', '1:1', '2'])
  })
})

describe('revealing a compact entry', () => {
  it('finds the folded run an entry first shows in, past its first entry and in split responses', () => {
    nextId = 1
    const rows = compactRows(
      [
        user('check'),
        assistant('toolUse', call('bash')),
        assistant('toolUse', call('read')),
        assistant('toolUse', call('message'), call('bash')),
        assistant('stop', text('Done.')),
      ],
      visible,
    )
    expect(shape(rows)).toEqual(['1', '[2 3] ×2', '4:0', '[4:1] ×1', '5'])
    expect(runOf(rows, 2)).toBe(rows[1])
    expect(runOf(rows, 3)).toBe(rows[1])
    // A split response first shows as its visible call, so revealing it opens nothing.
    expect(runOf(rows, 4)).toBeUndefined()
    expect(runOf(rows, 1)).toBeUndefined()
    expect(runOf(rows, 5)).toBeUndefined()
    expect(runOf(rows, 99)).toBeUndefined()
  })

  it('opens the run when a split response starts with folded work', () => {
    nextId = 1
    const rows = compactRows(
      [user('go'), assistant('toolUse', call('bash'), call('message'))],
      visible,
    )
    expect(shape(rows)).toEqual(['1', '[2:0] ×1', '2:1'])
    expect(runOf(rows, 2)).toBe(rows[1])
  })
})

describe('folded groups', () => {
  it('keeps an open run open when a page of earlier history extends it', () => {
    nextId = 1
    const earlier = assistant('toolUse', call('read'))
    const later = [assistant('toolUse', call('bash')), user('next')]
    const before = compactRows(later, visible)[0] as WorkRun
    const opened = openIn(new Set(), before, true)
    const after = compactRows([earlier, ...later], visible)[0] as WorkRun
    // Its first part, and so the key a run was known by, changed.
    expect(partsOf(after)[0].entry).toBe(earlier)
    expect(isOpenIn(opened, after)).toBe(true)
    expect(isOpenIn(openIn(opened, after, false), after)).toBe(false)
  })

  it('finds a scroll anchor by its last entry, or a row inside an open run', () => {
    expect(anchorSelector({ entryId: 3 as EntryId, last: 5, inner: false })).toBe(
      ':scope > [data-run-last="5"]',
    )
    // A row inside an open run, never the run that may carry the same id.
    expect(anchorSelector({ entryId: 3 as EntryId, inner: true })).toBe(
      '[data-run-last] [data-entry-id="3"]:not([data-run-last])',
    )
    expect(anchorSelector({ entryId: 3 as EntryId, inner: false })).toBe('[data-entry-id="3"]')
  })
})

it('places each transcript mark after the row that holds the newest shown entry up to it', () => {
  const rows = [[10], [11, 12, 13], [20], [30]]
  const placed = placeMarks(rows, (row) => row, [12, 25, 25, 5, 40, 11] as EntryId[])
  expect([...placed].map(([row, marks]) => [row[0], marks])).toEqual([
    [11, [11, 12]],
    [20, [25]],
    [30, [40]],
  ])
})

const liveMessage = (content: object[], timestamp = 1000, durationMs?: number) =>
  ({ role: 'assistant', timestamp, content, durationMs, stopReason: 'toolUse' }) as AssistantMessage

it.each([
  ['bash', { command: 'cd web && rg render' }, 'search', 'Searching'],
  ['bash', { command: 'cd web && pnpm check' }, 'test', 'Testing'],
  ['bash', { command: 'git diff --stat' }, 'read', 'Reading'],
  ['bash', { command: 'echo pytest' }, 'command', 'Running'],
  ['web_search', {}, 'search', 'Searching'],
  ['edit', {}, 'edit', 'Editing'],
  ['subagent', {}, 'agent', 'Delegating'],
  ['branch', {}, 'agent', 'Delegating'],
  ['message', { to: '#7' }, 'update', 'Updating'],
  ['unknown', {}, 'tool', 'Working'],
])('classifies %s %j as %s', (name, args, category, phase) => {
  expect(classifyToolStep(name, args)).toEqual({ category, phase })
})

it('folds work-only streaming content but never a kept call or a growing final answer', () => {
  expect(partialIsWorkOnly(liveMessage([thinking(), text(' ')]), visible)).toBe(true)
  expect(
    partialIsWorkOnly(liveMessage([{ type: 'thinking', thinking: '', redacted: true }]), visible),
  ).toBe(true)
  expect(partialIsWorkOnly(liveMessage([thinking(), text('Final answer')]), visible)).toBe(false)
  expect(partialIsWorkOnly(liveMessage([text('Before the tool'), call('read')]), visible)).toBe(
    true,
  )
  expect(partialIsWorkOnly(liveMessage([call('read'), call('message')]), visible)).toBe(false)
  expect(partialIsWorkOnly(undefined, visible)).toBe(false)
})

it('takes the pending tail into the work run before its first entry commits', () => {
  const input = user('live')
  const context = system()
  const pending = compactRows([input, context], visible, true)
  const committed = compactRows([input, context, assistant('toolUse', call('read'))], visible)
  expect(pending[0]).toEqual(committed[0])
  expect(partsOf(pending[1])).toEqual([{ entry: context }])
  expect(partsOf(committed[1])[0]).toEqual({ entry: context })
})

it('summarizes live and settled work, including elapsed time, latest thought and tool status', () => {
  const checked = { ...call('read'), arguments: { path: 'src/part.ts' } }
  const search = { ...call('bash'), arguments: { command: 'rg part' } }
  const run = {
    work: [{ entry: entry('pi.assistant', liveMessage([thinking(), checked], 1000, 100)) }],
    steps: 2,
  }
  const results = new Map([
    [
      checked.id,
      {
        message: {
          role: 'toolResult' as const,
          toolName: checked.name,
          toolCallId: checked.id,
          timestamp: 1550,
          content: [{ type: 'text' as const, text: 'one\ntwo' }],
          isError: false,
          durationMs: 450,
        },
        diagnostics: [],
      },
    ],
  ])
  const partial = liveMessage([thinking('Plan\nCheck the references'), search], 1700)
  const live = summarizeWorkRun(run, partial, results, new Map(), true, 2500, 900)
  expect(live).toMatchObject({
    counts: [
      { category: 'read', count: 1, label: '1 read' },
      { category: 'search', count: 1, label: '1 search' },
    ],
    totalSteps: 4,
    startedAt: 900,
    elapsedMs: 1600,
    phase: 'Searching',
    activeStep: { id: search.id, status: 'streaming', kind: 'tool', detail: 'rg part' },
    thoughts: [
      { id: 0, text: 'Considering' },
      { id: 1, text: 'Plan\nCheck the references' },
    ],
    steps: [
      { name: 'read', summary: 'src/part.ts', result: 'one\ntwo', status: 'done' },
      { name: 'bash', summary: 'rg part' },
    ],
  })
  const longThinking = `prefix password=demo-password ${'x'.repeat(420)}`
  const longOutput = `${'y'.repeat(95)} password=output-secret ${'z'.repeat(40)}`
  const longCommand = `${'echo hi && '.repeat(20)}--user admin:cmd-secret`
  const longCall = { ...call('bash'), arguments: { command: longCommand } }
  const longResults = new Map([
    [
      longCall.id,
      {
        message: {
          role: 'toolResult' as const,
          toolName: longCall.name,
          toolCallId: longCall.id,
          timestamp: 1900,
          content: [{ type: 'text' as const, text: longOutput }],
          isError: false,
          durationMs: 100,
        },
        diagnostics: [],
      },
    ],
  ])
  const unclipped = summarizeWorkRun(
    {
      work: [
        { entry: entry('pi.assistant', liveMessage([thinking(longThinking), longCall], 1700)) },
      ],
      steps: 2,
    },
    undefined,
    longResults,
    new Map(),
    true,
    2000,
  )
  expect(unclipped.thoughts).toEqual([{ id: 0, text: longThinking }])
  expect(unclipped.steps[0]).toMatchObject({ summary: longCommand, result: longOutput })
  expect(
    summarizeWorkRun(run, liveMessage([thinking('first\nLatest')]), results, new Map(), true),
  ).toMatchObject({
    phase: 'Thinking',
    activeStep: { kind: 'thinking', detail: 'Latest' },
  })
  expect(summarizeWorkRun(run, undefined, results, new Map(), false, 2500)).toMatchObject({
    startedAt: 1000,
    elapsedMs: 550,
    phase: 'Reading',
    activeStep: undefined,
    counts: [{ category: 'read' }, { category: 'thought' }],
  })
})

it('keeps the last five thoughts of a run under stable ids and drops everything before a redacted one', () => {
  const thoughts = (...content: Parameters<typeof liveMessage>[0]) =>
    summarizeWorkRun(undefined, liveMessage(content), new Map(), new Map(), true).thoughts
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((value) => thinking(value))
  expect(thoughts(...six).map((thought) => `${thought.id}${thought.text}`)).toEqual([
    '1b',
    '2c',
    '3d',
    '4e',
    '5f',
  ])
  const redacted = { type: 'thinking', thinking: '', redacted: true }
  expect(thoughts(...six, redacted)).toEqual([])
  expect(thoughts(...six, redacted, thinking('after'))).toEqual([{ id: 7, text: 'after' }])
})

it('absorbs quiet entries mid-turn without splitting a work run, and passes them through outside work', () => {
  nextId = 1
  const quiet = (item: EntryRecord) =>
    item.kind === 'conversations.title-changed' || item.kind === 'conversations.intent-summarized'
  const rows = compactRows(
    [
      user('inspect files'),
      assistant('toolUse', call('read')),
      entry('conversations.title-changed', undefined, { title: 'Inspect files', at: 1 }),
      entry('conversations.intent-summarized', undefined, { summary: 'Inspecting', at: 2 }),
      assistant('toolUse', call('read'), call('read')),
      assistant('stop', text('Done.')),
      entry('conversations.title-changed', undefined, { title: 'Final', at: 3 }),
    ],
    visible,
    false,
    quiet,
  )
  expect(shape(rows)).toEqual(['1', '[2 3 4 5] ×3', '6', '7'])
})
