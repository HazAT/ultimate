import type { EntryRecord } from '@earendil-works/pi-durable'
import { describe, expect, it } from 'vitest'
import { parseConversationId, parseEntryId } from '../../../../lib/ids.shared.ts'
import {
  activePromptIndex,
  extractHumanPrompts,
  filterPrompts,
  stepIndex,
} from '../../prompts.web.ts'

const conversation = parseConversationId(10)
const parent = parseConversationId(1)

const makeEntry = (id: number, kind: string, extra: Partial<EntryRecord> = {}): EntryRecord =>
  ({
    id: parseEntryId(id),
    conversationId: conversation,
    kind,
    ...extra,
  }) as EntryRecord

const userEntry = (
  id: number,
  content: unknown,
  options: { timestamp?: number; data?: unknown; conversationId?: typeof conversation } = {},
) =>
  makeEntry(id, 'pi.user', {
    conversationId: options.conversationId ?? conversation,
    data: options.data as EntryRecord['data'],
    model: [
      {
        role: 'user',
        content,
        timestamp: options.timestamp ?? id * 1000,
      },
    ] as EntryRecord['model'],
  })

const boardMessage = (id: number, data: Record<string, unknown>, timestamp = id * 1000) =>
  makeEntry(id, 'board.message', {
    data: data as EntryRecord['data'],
    model: [{ role: 'user', content: String(data.text ?? ''), timestamp }] as EntryRecord['model'],
  })

describe('extractHumanPrompts', () => {
  it('includes typed prompts, skill inputs, diff reviews, attachments, and direct user card answers', () => {
    const entries: EntryRecord[] = [
      userEntry(1, 'First line\n\nSecond   line', { timestamp: 1000 }),
      userEntry(
        2,
        '<skill name="deploy" location="/skills/deploy">\nReferences are relative to /skills/deploy\n\nBody\n</skill>\n\nShip staging',
        {
          timestamp: 2000,
          data: { typed: '/deploy Ship staging' },
        },
      ),
      userEntry(
        3,
        '<skill name="review" location="/skills/review">\nReferences are relative to /skills/review\n\nBody\n</skill>\n\nCheck PR #42',
        { timestamp: 3000 },
      ),
      userEntry(4, 'Diff feedback', {
        timestamp: 4000,
        data: {
          review: { note: 'Tighten error handling', comments: [{ path: 'a.ts', line: 10 }] },
        },
      }),
      userEntry(
        5,
        'Look at this\n\nAttached file: `spec.pdf` (12 KB, application/pdf) at `/tmp/spec.pdf`',
        { timestamp: 5000 },
      ),
      userEntry(
        6,
        [
          { type: 'image', data: 'abc', mimeType: 'image/png' },
          { type: 'image', data: 'def', mimeType: 'image/png' },
        ],
        { timestamp: 6000 },
      ),
      userEntry(
        7,
        'Attached file: `design.fig` (2 MB, application/octet-stream) at `/tmp/design.fig`',
        { timestamp: 7000 },
      ),
      boardMessage(
        8,
        {
          id: 99,
          from: 'user',
          re: 50,
          text: '1a: Floating pill\n\nNote: Keep it quiet',
          response: {
            answers: [{ question: 'Layout?', answer: 'Floating pill' }],
            note: 'Keep it quiet',
          },
        },
        8000,
      ),
      boardMessage(
        9,
        {
          id: 100,
          from: 'user',
          re: 51,
          text: 'Sounds good, proceed',
        },
        9000,
      ),
    ]

    expect(extractHumanPrompts(entries, conversation)).toEqual([
      { entryId: 1, preview: 'First line Second line', timestamp: 1000, kind: 'prompt' },
      { entryId: 2, preview: '/deploy Ship staging', timestamp: 2000, kind: 'prompt' },
      { entryId: 3, preview: '/review Check PR #42', timestamp: 3000, kind: 'prompt' },
      {
        entryId: 4,
        preview: 'Review (1): Tighten error handling',
        timestamp: 4000,
        kind: 'review',
      },
      { entryId: 5, preview: 'Look at this', timestamp: 5000, kind: 'prompt' },
      { entryId: 6, preview: '[2 images]', timestamp: 6000, kind: 'prompt' },
      { entryId: 7, preview: '[design.fig]', timestamp: 7000, kind: 'prompt' },
      { entryId: 8, preview: 'Floating pill · Keep it quiet', timestamp: 8000, kind: 'answer' },
      { entryId: 9, preview: 'Sounds good, proceed', timestamp: 9000, kind: 'answer' },
    ])
  })

  it('excludes assistant turns, tool calls, system notes, branch wakes, digests, dismissals, and compactions', () => {
    const entries: EntryRecord[] = [
      userEntry(1, 'Inherited parent prompt', { conversationId: parent }),
      makeEntry(2, 'pi.system', {
        model: [{ role: 'system', content: 'sys', timestamp: 2 }] as EntryRecord['model'],
      }),
      userEntry(3, 'Real prompt 1'),
      makeEntry(4, 'pi.assistant', {
        model: [
          {
            role: 'assistant',
            content: [{ type: 'text', text: 'Reply' }],
            stopReason: 'stop',
            timestamp: 4,
          },
        ] as EntryRecord['model'],
      }),
      makeEntry(5, 'pi.tool-result', {
        model: [
          {
            role: 'toolResult',
            toolCallId: 'c1',
            toolName: 'read',
            content: [],
            isError: false,
            timestamp: 5,
          },
        ] as EntryRecord['model'],
      }),
      boardMessage(6, { id: 1, from: 42, text: 'Message from #42: branch finished' }),
      boardMessage(7, { id: 2, from: 'remote', text: 'Remote project update' }),
      boardMessage(8, { id: 3, from: 'user', re: 10, dismissed: true, text: 'Dismissed' }),
      boardMessage(9, {
        id: 4,
        from: 'user',
        re: 11,
        reply: false,
        text: 'The user dismissed your question (message 11): skipped',
      }),
      boardMessage(10, {
        id: 5,
        from: 'user',
        re: 12,
        via: { conversation: parent },
        text: 'Answered by ultimate',
      }),
      makeEntry(11, 'pi.compaction', {
        model: [
          { role: 'user', content: '<summary>\nSummary\n</summary>', timestamp: 11 },
        ] as EntryRecord['model'],
      }),
      makeEntry(12, 'pi.reset'),
      makeEntry(13, 'automations.fired', {
        data: { id: 'a1', name: 'nightly', text: 'Run check' },
      }),
      makeEntry(14, 'subagents.instruction', {
        data: { sender: parent, kind: 'instruction', agent: 'scout', body: 'Scan' },
      }),
      makeEntry(15, 'lineage.woken', { data: {} }),
      makeEntry(16, 'conversations.assessed', { data: {} }),
      makeEntry(17, 'board.asked', { data: { message: 9 } }),
      makeEntry(18, 'goal.started', { data: { goal: 1 } }),
      userEntry(19, 'Real prompt 2'),
    ]

    expect(extractHumanPrompts(entries, conversation).map((item) => item.entryId)).toEqual([3, 19])
  })
})

describe('activePromptIndex', () => {
  it('tracks the last prompt at or above the reading anchor', () => {
    const positions = [
      { top: -600, bottom: -540 },
      { top: -120, bottom: -60 },
      { top: 40, bottom: 100 },
      { top: 480, bottom: 540 },
    ]
    expect(activePromptIndex(positions, { height: 800, scrollTop: 700, atBottom: false })).toBe(2)
  })

  it('clamps to 0 when all prompts are below the anchor', () => {
    const positions = [
      { top: 200, bottom: 260 },
      { top: 600, bottom: 660 },
    ]
    expect(activePromptIndex(positions, { height: 800, scrollTop: 0, atBottom: false })).toBe(0)
  })

  it('selects the last visible prompt when scrolled to the bottom of a scrollable transcript', () => {
    const positions = [
      { top: -400, bottom: -340 },
      { top: 80, bottom: 140 },
      { top: 380, bottom: 440 },
    ]
    expect(activePromptIndex(positions, { height: 600, scrollTop: 500, atBottom: true })).toBe(2)
  })

  it('returns -1 when there are no positions', () => {
    expect(activePromptIndex([], { height: 600, scrollTop: 0, atBottom: true })).toBe(-1)
  })
})

describe('stepIndex', () => {
  it('steps and clamps within bounds', () => {
    expect(stepIndex(0, 5, -1)).toBe(0)
    expect(stepIndex(2, 5, -1)).toBe(1)
    expect(stepIndex(2, 5, 1)).toBe(3)
    expect(stepIndex(4, 5, 1)).toBe(4)
    expect(stepIndex(99, 5, -1)).toBe(3)
    expect(stepIndex(-5, 5, 1)).toBe(1)
    expect(stepIndex(0, 0, 1)).toBe(-1)
  })
})

describe('filterPrompts', () => {
  const prompts = [
    {
      entryId: parseEntryId(1),
      index: 0,
      preview: 'Refactor auth middleware',
      kind: 'prompt' as const,
    },
    {
      entryId: parseEntryId(2),
      index: 1,
      preview: 'Add prompt outline popover',
      kind: 'prompt' as const,
    },
    {
      entryId: parseEntryId(3),
      index: 2,
      preview: 'Check dark mode contrast',
      kind: 'prompt' as const,
    },
  ]

  it('filters by multi-term text and 1-based prompt numbers', () => {
    expect(filterPrompts(prompts, '')).toHaveLength(3)
    expect(filterPrompts(prompts, 'outline popover').map((p) => p.entryId)).toEqual([2])
    expect(filterPrompts(prompts, '#3').map((p) => p.entryId)).toEqual([3])
    expect(filterPrompts(prompts, 'dark 3').map((p) => p.entryId)).toEqual([3])
    expect(filterPrompts(prompts, 'nonexistent')).toEqual([])
  })
})
