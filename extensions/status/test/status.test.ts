import { expect, it, vi } from 'vitest'
import { status } from '../server.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'
import { Profile, Standing } from '../../subagents/api.ts'

const services: Record<string, unknown> = {
  update: {
    state: async () => ({
      root: '/clone',
      head: 'abc123',
      branch: 'main',
      behind: 3,
      ahead: 1,
      commits: [{ sha: 'def', subject: 'New' }],
      fetchedAt: 900,
      install: false,
      restart: false,
    }),
  },
  watchdog: {
    failures: async (since: number) =>
      [
        { conversation: 7, title: 'Fix', at: 950, error: 'boom', step: 'bash', retried: true },
      ].filter((failure) => failure.at >= since),
  },
  health: {
    providers: async () => [
      { provider: 'a', state: 'ok', lastOk: 1, error: 'old' },
      { provider: 'b', state: 'failing', lastFail: 2, error: 'invalid_grant' },
    ],
  },
  conversations: { concluded: async () => new Set([4]) },
  subagents: { residents: async () => [{ name: 'designer3d', description: 'Designs' }] },
  messages: {
    openQuestions: async () => [
      { message: 4, conversation: 9, at: 10, text: 'Ship it?' },
      { message: 5, conversation: 8, at: 20, text: 'Which one?' },
    ],
  },
}
const signal = new AbortController().signal
const snapshots =
  (
    branches: number[],
    standing: Record<string, number> = { ultimate: 1 },
    profiles: Record<number, string> = {},
  ) =>
  async (doc: unknown, id: number) =>
    doc === Standing
      ? standing
      : doc === Profile
        ? { definition: profiles[id] }
        : branches.includes(id)
          ? { branch: { from: 1, at: 1, intent: 'Fix' } }
          : {}
const host = (off: string[] = []) =>
  createTestExtensionHost({
    want: (api: { name: string }) => (off.includes(api.name) ? undefined : services[api.name]),
    need: (api: { name: string }) => services[api.name],
    conversations: () => [
      { id: 1, busy: true },
      { id: 2, busy: false },
      { id: 3, busy: true },
      { id: 4, busy: false },
      { id: 5, busy: false, parentConversationId: 2 },
    ],
    harness: () => ({ snapshot: snapshots([2, 3, 4]) }),
    system: () => ({ process: { generation: 3 } }),
    extensions: () => [
      {
        name: 'status',
        source: 'builtin',
        enabled: true,
        path: '/x',
        actions: [],
        server: { docs: [] },
      },
      { name: 'cloud', source: 'builtin', enabled: false, path: '/y', actions: [] },
      {
        name: 'deploys',
        source: 'user',
        enabled: true,
        actions: [],
        server: { error: 'SyntaxError' },
      },
    ],
  })
const extensions = [
  { name: 'status', source: 'builtin', enabled: true },
  { name: 'cloud', source: 'builtin', enabled: false },
  { name: 'deploys', source: 'user', enabled: true, error: 'SyntaxError' },
]

it('summarizes the clone, failures, providers, questions, busy conversations and idle branches from their owners', async () => {
  expect(await status(host(), 940, 1000, signal)).toEqual({
    at: 1000,
    generation: 3,
    head: { sha: 'abc123', branch: 'main', behind: 3, ahead: 1, fetchedAt: 900 },
    failures: [{ conversation: 7, title: 'Fix', at: 950, error: 'boom', retried: true }],
    providers: [
      { provider: 'a', state: 'ok' },
      { provider: 'b', state: 'failing', error: 'invalid_grant' },
    ],
    questions: { count: 2, first: { text: 'Ship it?', conversation: 9, message: 4 } },
    waiting: 2,
    busy: 2,
    idle: 1,
    extensions,
  })
  expect((await status(host(), 960, 1000, signal)).failures).toEqual([])
})

it('leaves out what an extension that is off owns', async () => {
  expect(await status(host(['update', 'watchdog', 'health']), 0, 1000, signal)).toEqual({
    at: 1000,
    generation: 3,
    questions: { count: 2, first: { text: 'Ship it?', conversation: 9, message: 4 } },
    waiting: 2,
    busy: 2,
    idle: 1,
    extensions,
  })
})

it("counts Dream's open ask as waiting, as the Inbox tab does", async () => {
  const withAsk = host()
  withAsk.want = ((api: { name: string }) =>
    api.name === 'dream' ? { waiting: async () => 1 } : services[api.name]) as ExtensionHost['want']
  const result = await status(withAsk, 0, 1000, signal)
  expect(result.questions.count).toBe(2)
  expect(result.waiting).toBe(3)
})

it('includes optional progress from a project extension and leaves it out otherwise', async () => {
  const project = host()
  const progress = { label: 'run', index: 2, total: 4 }
  project.extensions = () => [
    {
      name: 'bench',
      source: 'project',
      layer: 'project',
      enabled: true,
      path: '/bench',
      actions: ['projectProgress'],
      events: [],
      facets: { server: true, web: false },
    },
  ]
  const invoke = vi.fn<ExtensionHost['invoke']>().mockResolvedValue(progress)
  project.invoke = invoke
  expect((await status(project, 0, 1000, signal)).progress).toEqual(progress)
  expect(invoke).toHaveBeenCalledWith('bench', 'projectProgress', {}, signal)
  expect(await status(host(), 0, 1000, signal)).not.toHaveProperty('progress')
  invoke.mockResolvedValue(null)
  expect(await status(project, 0, 1000, signal)).not.toHaveProperty('progress')
})

it('still answers when Update fails, as while origin has no default branch', async () => {
  const failing = host()
  const update = {
    state: async () => {
      throw new Error('origin has no default branch; run git remote set-head origin --auto')
    },
  }
  failing.want = ((api: { name: string }) =>
    api.name === 'update' ? update : services[api.name]) as ExtensionHost['want']
  const result = await status(failing, 940, 1000, signal)
  expect(result.head).toBeUndefined()
  expect(result.questions.count).toBe(2)
})

it('counts as idle only open branches at rest, not standing agents, subagents or concluded branches', async () => {
  const branches = new Set([2, 3, 4])
  const counted = (conversations: { id: number; busy: boolean; parentConversationId?: number }[]) =>
    status(
      createTestExtensionHost({
        ...host(['update', 'watchdog', 'health']),
        conversations: () => conversations,
        harness: () => ({ snapshot: snapshots([...branches]) }),
      }),
      0,
      1000,
      signal,
    ).then(({ idle }) => idle)
  const standing = { id: 1, busy: false }
  const concludedBranch = { id: 4, busy: false }
  const subagent = { id: 5, busy: false, parentConversationId: 2 }
  expect(await counted([standing, concludedBranch, subagent])).toBe(0)
  expect(await counted([standing, concludedBranch, subagent, { id: 2, busy: false }])).toBe(1)
  expect(await counted([standing, { id: 3, busy: true }])).toBe(0)
})

it('counts as busy only branches and standing agents, not their subagents or side chats', async () => {
  const conversations = [
    { id: 1, busy: false },
    { id: 2, busy: true },
    { id: 3, busy: true, parentConversationId: 2 },
    { id: 4, busy: true, parentConversationId: 3 },
    { id: 5, busy: true, parentConversationId: 2 },
    { id: 6, busy: true },
  ]
  const result = await status(
    createTestExtensionHost({
      ...host(['update', 'watchdog', 'health']),
      conversations: () => conversations,
      harness: () => ({ snapshot: snapshots([2], { ultimate: 1, triage: 6 }) }),
    }),
    0,
    1000,
    signal,
  )
  expect(result.busy).toBe(2)
})

it('counts a branch at rest as busy while a conversation it owns runs, at any depth', async () => {
  const result = await status(
    createTestExtensionHost({
      ...host(['update', 'watchdog', 'health']),
      conversations: () => [
        { id: 1, busy: false },
        { id: 2, busy: false },
        { id: 3, busy: true, parentConversationId: 2 },
        { id: 5, busy: true, parentConversationId: 3 },
        { id: 6, busy: true, parentConversationId: 2 },
      ],
      harness: () => ({ snapshot: snapshots([2]) }),
    }),
    0,
    1000,
    signal,
  )
  expect([result.busy, result.idle]).toEqual([1, 0])
})

it('counts a running ownerless chat configured from a resident definition as busy, not one from another definition or a subagent', async () => {
  const busy = (conversations: { id: number; busy: boolean; parentConversationId?: number }[]) =>
    status(
      createTestExtensionHost({
        ...host(['update', 'watchdog', 'health']),
        conversations: () => conversations,
        harness: () => ({
          snapshot: snapshots(
            [],
            { ultimate: 1 },
            { 7: 'designer3d', 8: 'worker', 9: 'designer3d' },
          ),
        }),
      }),
      0,
      1000,
      signal,
    ).then((result) => [result.busy, result.idle])
  expect(await busy([{ id: 7, busy: true }])).toEqual([1, 0])
  expect(await busy([{ id: 7, busy: false }])).toEqual([0, 0])
  expect(await busy([{ id: 8, busy: true }])).toEqual([0, 0])
  expect(await busy([{ id: 9, busy: true, parentConversationId: 1 }])).toEqual([0, 0])
})
