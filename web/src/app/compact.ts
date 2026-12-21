import type { EntryId, EntryRecord, ToolSlot } from '@earendil-works/pi-durable'
import type { AssistantMessage, ToolCall } from '@earendil-works/pi-ai'
import type { ToolCallView, WorkNarratorStep, WorkThought } from '../sdk/types.ts'
import { callsStart, toolCallView } from './model.ts'
import type { ToolResult } from './model.ts'

export interface CompactPart {
  entry: EntryRecord
  blocks?: readonly number[]
  background?: true
}
export interface WorkRun {
  work: readonly CompactPart[]
  steps: number
}

const stepsOf = (blocks: AssistantMessage['content']) =>
  blocks.filter(
    (block) =>
      block.type === 'toolCall' ||
      (block.type === 'thinking' && (!!block.thinking || !!block.redacted)),
  ).length

export function compactRows(
  entries: readonly EntryRecord[],
  visible: (call: ToolCall) => boolean,
  trailingWork = false,
  quietEntry?: (entry: EntryRecord) => boolean,
  workEntry?: (entry: EntryRecord, entries: readonly EntryRecord[]) => boolean,
): (CompactPart | WorkRun)[] {
  const rows: (CompactPart | WorkRun)[] = []
  let run: CompactPart[] = []
  let steps = 0
  const flush = (force = false) => {
    if (steps > 0 || force) rows.push({ work: run, steps })
    else rows.push(...run)
    run = []
    steps = 0
  }
  const show = (part: CompactPart) => {
    flush()
    rows.push(part)
  }
  for (const entry of entries) {
    const message = entry.model?.[0]
    if (entry.kind === 'pi.system' || quietEntry?.(entry)) {
      run.push({ entry })
      continue
    }
    if (workEntry?.(entry, entries)) {
      run.push({ entry, background: true })
      steps++
      continue
    }
    if (entry.kind === 'pi.tool-result') {
      run.push({ entry })
      steps++
      continue
    }
    const answerInsteadOfToolWork =
      entry.kind !== 'pi.assistant' ||
      message?.role !== 'assistant' ||
      message.stopReason !== 'toolUse'
    if (answerInsteadOfToolWork) {
      show({ entry })
      continue
    }
    const { content } = message
    const quiet = content.map((block) => block.type !== 'toolCall' || !visible(block))
    if (!quiet.includes(false)) {
      run.push({ entry })
      steps += stepsOf(content)
      continue
    }
    if (!quiet.includes(true)) {
      show({ entry })
      continue
    }
    for (let start = 0, end = 1; end <= content.length; end++) {
      if (end < content.length && quiet[end] === quiet[start]) continue
      const blocks = Array.from({ length: end - start }, (_, offset) => start + offset)
      if (quiet[start]) {
        run.push({ entry, blocks })
        steps += stepsOf(content.slice(start, end))
      } else show({ entry, blocks })
      start = end
    }
  }
  flush(trailingWork)
  return rows
}

export const partKey = (part: CompactPart) =>
  part.blocks ? `${part.entry.id}:${part.blocks[0]}` : String(part.entry.id)

export const isOpenIn = (keys: ReadonlySet<string>, row: WorkRun) =>
  partsOf(row).some((part) => keys.has(partKey(part)))

export function openIn(keys: ReadonlySet<string>, row: WorkRun, value: boolean) {
  const next = new Set(keys)
  for (const part of partsOf(row)) {
    if (value) next.add(partKey(part))
    else next.delete(partKey(part))
  }
  return next
}

export function anchorSelector(anchor: { entryId: EntryId; last?: number; inner?: boolean }) {
  const stableRunLastEntry = () => anchor.last
  if (stableRunLastEntry() !== undefined)
    return `:scope > [data-run-last="${stableRunLastEntry()}"]`
  const rowInsideRunExcludingRunItself = () =>
    `[data-run-last] [data-entry-id="${anchor.entryId}"]:not([data-run-last])`
  return anchor.inner ? rowInsideRunExcludingRunItself() : `[data-entry-id="${anchor.entryId}"]`
}

export const partsOf = (row: CompactPart | WorkRun): readonly CompactPart[] =>
  'work' in row ? row.work : [row]

export function placeMarks<Row>(
  rows: readonly Row[],
  entriesOf: (row: Row) => readonly number[],
  marks: readonly EntryId[],
): Map<Row, EntryId[]> {
  const placed = new Map<Row, EntryId[]>()
  const starts = rows.map((row) => Math.min(...entriesOf(row)))
  for (const mark of [...new Set(marks)].toSorted((a, b) => a - b)) {
    const at = starts.findLastIndex((start) => start <= mark)
    if (at >= 0) placed.set(rows[at], [...(placed.get(rows[at]) ?? []), mark])
  }
  return placed
}

export function runOf(rows: readonly (CompactPart | WorkRun)[], entry: number) {
  const first = rows.find((row) => partsOf(row).some((part) => part.entry.id === entry))
  return first && 'work' in first ? first : undefined
}

const workPhases = {
  thought: 'Thinking',
  read: 'Reading',
  search: 'Searching',
  edit: 'Editing',
  test: 'Testing',
  command: 'Running',
  agent: 'Delegating',
  script: 'Scripting',
  check: 'Checking',
  update: 'Updating',
  landed: 'Working',
  reload: 'Working',
  tool: 'Working',
} as const

export type WorkCategory = keyof typeof workPhases
export type WorkPhase = (typeof workPhases)[WorkCategory]

const toolCategories = new Map<string, WorkCategory>([
  ['read', 'read'],
  ['memory', 'read'],
  ['web_fetch', 'read'],
  ['web_search', 'search'],
  ['edit', 'edit'],
  ['write', 'edit'],
  ['test', 'test'],
  ['subagent', 'agent'],
  ['branch', 'agent'],
  ['message', 'update'],
  ['codemode', 'script'],
  ['browser', 'check'],
  ['screenshot', 'check'],
  ['instance', 'check'],
])

export function classifyToolStep(
  name: string,
  args: unknown,
): { category: WorkCategory; phase: WorkPhase } {
  const input = (args as { command?: unknown })?.command
  const command =
    name === 'bash'
      ? String(typeof input === 'string' || typeof input === 'number' ? input : '')
          .trim()
          .replace(/^cd\s+[^\n]*?\s*&&\s*/, '')
      : undefined
  const category =
    command === undefined
      ? (toolCategories.get(name) ?? 'tool')
      : /^(?:pnpm\s+(?:test(?::[\w-]+)?|check|deps|grep)|npm\s+test|vitest|pytest|jest|cargo\s+test|go\s+test)\b/.test(
            command,
          )
        ? 'test'
        : /^(?:rg|grep|find|fd|ag)\b/.test(command)
          ? 'search'
          : /^(?:cat|head|tail|ls|sed\s+-n|git\s+(?:status|diff|log|show))\b/.test(command)
            ? 'read'
            : 'command'
  return { category, phase: workPhases[category] }
}

export function partialIsWorkOnly(
  message: AssistantMessage | undefined,
  keeps: (call: ToolCall) => boolean,
): boolean {
  if (!message) return false
  let work = false
  let tool = false
  let text = false
  for (const block of message.content) {
    switch (block.type) {
      case 'toolCall':
        if (keeps(block)) return false
        work = tool = true
        break
      case 'thinking':
        work = true
        break
      case 'text':
        text ||= !!block.text.trim()
        break
    }
  }
  return work && (!text || tool)
}

export interface ActiveStep {
  id: string
  kind: 'thinking' | 'tool'
  phase: WorkPhase
  label: string
  detail?: string
  toolCall?: ToolCallView
  status: 'streaming' | 'pending' | 'running'
}

type WorkCount = { category: WorkCategory; count: number; label: string }
const stepNames: Record<WorkCategory, string> = {
  thought: 'thought',
  read: 'read',
  search: 'search',
  edit: 'edit',
  test: 'test',
  command: 'command',
  agent: 'delegation',
  script: 'script',
  check: 'check',
  update: 'update',
  landed: 'landed',
  reload: 'reload',
  tool: 'call',
}

const backgroundLabels = new Map([
  ['subagents.report', 'agent report'],
  ['lineage.note', 'branch report'],
  ['board.message', 'agent message'],
  ['automations.fired', 'automation'],
  ['threads.note', 'thread update'],
  ['prompt.build', 'reloaded instructions'],
])

const oneLine = (text: string, length: number) => text.trim().replace(/\s+/g, ' ').slice(0, length)

function callTarget(call: ToolCall) {
  const args = call.arguments
  const target =
    args?.command ?? args?.path ?? args?.query ?? args?.url ?? args?.action ?? args?.agent
  return typeof target === 'string' ? target : call.name
}

function callSummary(call: ToolCall) {
  return oneLine(callTarget(call), 180)
}

export function summarizeWorkRun(
  run: WorkRun | undefined,
  partial: AssistantMessage | undefined,
  results: Map<string, ToolResult>,
  slots: Map<string, ToolSlot>,
  busy: boolean,
  now?: number,
  runStart?: number,
) {
  const stepCategories = new Map<string, WorkCategory>()
  const narratorSteps = new Map<string, WorkNarratorStep>()
  let startedAt = runStart
  let endedAt: number | undefined
  let activeTool: ActiveStep | undefined
  let activeThought: ActiveStep | undefined
  let thoughts: WorkThought[] = []
  let thoughtCount = 0
  const includeTime = (start: number, end: number) => {
    if (Number.isFinite(start)) startedAt = Math.min(startedAt ?? start, start)
    if (Number.isFinite(end)) endedAt = Math.max(endedAt ?? end, end)
  }
  const recordStep = (id: string, category: WorkCategory) => {
    stepCategories.delete(id)
    stepCategories.set(id, category)
  }
  const addCall = (call: ToolCall, message: AssistantMessage, streaming: boolean) => {
    const result = results.get(call.id)
    const view = toolCallView(call, {
      result,
      slot: slots.get(call.id),
      streaming,
      busy,
      startedAt: callsStart(message),
    })
    if (result) includeTime(view.startedAt ?? result.message.timestamp, result.message.timestamp)
    const { category, phase } = classifyToolStep(call.name, call.arguments)
    recordStep(call.id, category)
    const summary = callSummary(call)
    const target = callTarget(call)
    const output = view.output.trim()
    narratorSteps.delete(call.id)
    narratorSteps.set(call.id, {
      kind: 'tool',
      name: call.name,
      summary: target,
      status: view.status,
      ...(output ? { result: output } : {}),
    })
    if (
      busy &&
      (view.status === 'streaming' || view.status === 'pending' || view.status === 'running')
    ) {
      activeTool = {
        id: call.id,
        kind: 'tool',
        label: call.name,
        phase,
        detail: summary,
        toolCall: view,
        status: view.status,
      }
    }
  }
  const addMessage = (
    message: AssistantMessage,
    key: string,
    blocks?: readonly number[],
    streaming = false,
  ) => {
    includeTime(message.timestamp, callsStart(message))
    for (const [index, block] of message.content.entries()) {
      if (blocks && !blocks.includes(index)) continue
      if (block.type === 'toolCall') addCall(block, message, streaming)
      if (block.type === 'thinking' && (block.thinking.trim() || block.redacted)) {
        const id = `thought:${key}:${index}`
        recordStep(id, 'thought')
        const text = block.redacted ? undefined : block.thinking.trim()
        thoughts = text ? [...thoughts, { id: thoughtCount, text }].slice(-5) : []
        thoughtCount++
        if (busy && streaming) {
          activeThought = {
            id,
            kind: 'thinking',
            label: 'Thinking',
            phase: 'Thinking',
            status: 'streaming',
            detail: text?.split('\n').at(-1)?.trim().slice(0, 120),
          }
        }
      }
    }
  }
  for (const part of run?.work ?? []) {
    const { entry } = part
    const message = entry.model?.[0]
    if (message?.role === 'assistant') addMessage(message, String(entry.id), part.blocks)
    else if (message?.role === 'toolResult') {
      includeTime(message.timestamp - (message.durationMs ?? 0), message.timestamp)
      if (!stepCategories.has(message.toolCallId))
        recordStep(message.toolCallId, classifyToolStep(message.toolName, undefined).category)
    } else if (part.background) {
      const landed =
        entry.kind === 'workspaces.lander-report' &&
        (entry.data as { outcome?: { outcome?: unknown } })?.outcome?.outcome === 'landed'
      const id = `entry:${entry.id}`
      recordStep(id, landed ? 'landed' : entry.kind === 'prompt.build' ? 'reload' : 'update')
      narratorSteps.set(id, {
        kind: 'tool',
        name: landed ? 'lander' : entry.kind,
        summary: landed ? 'landed' : (backgroundLabels.get(entry.kind) ?? 'update'),
      })
    }
  }
  if (partial) addMessage(partial, 'live', undefined, true)
  const byCategory = new Map<WorkCategory, number>()
  for (const category of stepCategories.values())
    byCategory.set(category, (byCategory.get(category) ?? 0) + 1)
  const counts: WorkCount[] = [...byCategory]
    .filter(([category]) => category !== 'thought' || byCategory.size < 3)
    .toSorted(([a], [b]) => Number(a === 'thought') - Number(b === 'thought'))
    .map(([category, count]) => ({
      category,
      count,
      label: `${count} ${stepNames[category]}${count === 1 || category === 'landed' ? '' : category === 'search' ? 'es' : 's'}`,
    }))
  const activeStep = activeTool ?? activeThought
  const latest = [...stepCategories.values()].at(-1)
  const finish = busy ? (now ?? endedAt) : endedAt
  return {
    counts: counts.slice(0, 4),
    more: Math.max(0, counts.length - 4),
    totalSteps: stepCategories.size,
    startedAt,
    elapsedMs:
      startedAt !== undefined && finish !== undefined ? Math.max(0, finish - startedAt) : undefined,
    activeStep,
    phase: activeStep?.phase ?? (latest ? workPhases[latest] : busy ? 'Thinking' : 'Working'),
    steps: [...narratorSteps.values()].slice(-5),
    thoughts,
  }
}
