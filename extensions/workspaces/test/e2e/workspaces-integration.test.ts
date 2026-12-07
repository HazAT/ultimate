import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { execFileSync } from 'node:child_process'
import {
  cp,
  mkdir,
  readdir,
  readFile,
  writeFile,
  access,
  realpath,
  rename,
  unlink,
} from 'node:fs/promises'
import { join } from 'node:path'
import { obj } from '@earendil-works/pi-schema'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import {
  defineExtension,
  defineTask,
  defineTool,
  InboxDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { CodingTools } from '@earendil-works/pi-durable/tools'
import type { ConversationId, JsonObject, Submission, Tx } from '@earendil-works/pi-durable'
import { afterAll, expect, it, vi } from 'vitest'
import { context, prepareHarness } from '../../../../server/harness.ts'
import { Metadata } from '../../../../server/metadata.ts'
import { eventLog, eventStatusReader } from '../../../../server/events.ts'
import { UiState } from '../../../../shared/ui-state.ts'
import type { ExtensionHost } from '../../../../server/extensions.ts'
import type { ActionContext } from '../../../../server/actions.ts'
import workspaceExtension, { actions, order as workspacesOrder } from '../../server.ts'
import { Workspaces, workspaces } from '../../workspaces.ts'
import { git } from '../../../../lib/git.ts'
import { onCommit } from '../../../../lib/commits.ts'
import { setup } from '../../setup.ts'
import type { LanderEntry, WorkspaceIndex } from '../../types.ts'
import { createLander, landerCheckout, landerPath } from '../../lander.ts'
import { CheckRan, SubmissionFailed, SubmissionLanded } from '../../api.ts'
import lineage, { leaveNote, startBranch } from '../../../lineage/server.ts'
import { Roots } from '../../../lineage/api.ts'
import {
  actions as conversationActions,
  concludeIn,
  subject,
} from '../../../conversations/server.ts'
import { concludedIn, concludedOnceIn } from '../../../conversations/projection.ts'
import { ConversationsApi } from '../../../conversations/api.ts'
import type { ConversationsService } from '../../../conversations/api.ts'
import { setAutomaticSummaries, Summaries } from '../../../conversations/summary.ts'
import { setStanding } from '../../../conversations/server.ts'
import { SubmitAfter, submitAfter } from '../../../conversations/submit.ts'
import self from '../../../self/server.ts'
import codingTools from '../../../coding-tools/server.ts'
import { BackgroundEndedEntry } from '../../../coding-tools/refs.ts'
import messagesExtension from '../../../messages/server.ts'
import { Messages, MessagesApi } from '../../../messages/api.ts'
import { Started } from '../../../messages/addresses.ts'
import promptExtension, { order as promptOrder } from '../../../prompt/server.ts'
import subagents from '../../../subagents/server.ts'
import { Standing, Subagents } from '../../../subagents/api.ts'
import {
  openers,
  seedTally,
  temp,
  until,
  createTestExtensionHost,
} from '../../../../test/helpers.ts'

/** The part of the conversations service a test stands in for; standing a lander turns its summaries off and marks it standing. */
const conversations = (service: Partial<ConversationsService>) =>
  ({ setAutomaticSummaries, setStanding, submitAfter, ...service }) as ConversationsService

// Every test has its own repository and harness, so they all run concurrently; fixtures close when the file ends.
vi.setConfig({ maxConcurrency: 16 })
const cleanup: (() => Promise<void>)[] = []
afterAll(async () => {
  await Promise.all(cleanup.splice(0).map((close) => close()))
})
/** A repository with base.txt and a worktree `worker` definition, made once and copied for each test. */
let template: Promise<string> | undefined
async function repository() {
  template ??= (async () => {
    const path = join(await temp('ultimate-workspaces-template-'), 'project')
    await mkdir(join(path, 'agents'), { recursive: true })
    await git(path, 'init', '-b', 'main')
    await git(path, 'config', 'user.email', 'test@example.com')
    await git(path, 'config', 'user.name', 'Test')
    await writeFile(join(path, 'base.txt'), 'base')
    await writeFile(
      join(path, 'agents/worker.md'),
      '---\nname: worker\ndescription: Writes\nisolate: worktree\n---\nCommit the assigned change.\n',
    )
    await git(path, 'add', '.')
    await git(path, 'commit', '-m', 'base')
    return path
  })()
  const directory = await temp('ultimate-workspaces-')
  const projectRoot = join(directory, 'project')
  await cp(await template, projectRoot, { recursive: true })
  return { directory, projectRoot, home: join(directory, 'state') }
}
async function fixture(
  commands: string[] = [],
  existing?: Awaited<ReturnType<typeof repository>>,
  messagesEnabled = false,
) {
  const paths = existing ?? (await repository())
  const prepared = await prepareHarness({
    ...paths,
    userHome: paths.directory,
    ultimateRoot: paths.projectRoot,
    faux: fauxProvider(),
  })
  let opened: Awaited<ReturnType<typeof prepared.open>>
  const resources = new Map<string, unknown>()
  const services = new Map<string, unknown>()
  const restart = vi.fn<ExtensionHost['restart']>(async () => 'RESTART_CALLED')
  const notice = vi.fn<ExtensionHost['notice']>()
  // As the server: openers run each time the harness opens, cleanups each time it closes.
  const lifecycle = openers()
  const closers: (() => Promise<void>)[] = []
  const lateStops: (() => Promise<void>)[] = []
  const closeAll = async () => {
    for (const stop of lateStops.splice(0)) await stop()
    await lifecycle.close()
    for (const close of closers) await close()
  }
  const lookup = ({ name }: { name: string }) => services.get(name)
  // As the server: the real event log, and reactors that run while the harness is open.
  const events = eventLog(
    () => opened.harness,
    () => eventStatusReader(prepared.eventStorage()),
    (_call, work) => work(),
  )
  let started = false
  const host = createTestExtensionHost({
    ...prepared,
    harness: () => opened.harness,
    metadata: Metadata,
    emit: events.emit,
    eventLog: events.eventLog,
    react: (...[name, tokens, handler]: Parameters<typeof events.reactor>) => {
      const reactor = events.reactor(name, tokens, handler)
      lifecycle.onOpen(async (thisOpen) => {
        thisOpen.defer(reactor.stop)
        await reactor.start()
      })
      if (started) {
        lateStops.push(reactor.stop)
        // oxlint-disable-next-line typescript/no-floating-promises -- reactor start waits for its drain chain, which records handler failures rather than rejecting.
        void reactor.start()
      }
    },
    implement: (api: { name: string }, value: unknown) => {
      services.set(api.name, value)
    },
    want: lookup,
    need: (api: { name: string }) =>
      new Proxy({}, { get: (_, key) => (lookup(api) as Record<string | symbol, unknown>)?.[key] }),
    projectSettings: async () => ({ isolates: { worktree: { setup: commands } } }),
    extensions: () => [{ name: 'workspaces', enabled: true }],
    resource<T>(key: string, create: () => T): T {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key) as T
    },
    restart,
    notice,
    onOpen: lifecycle.onOpen,
    onClose: (close: () => Promise<void>) => closers.push(close),
    doc: () => undefined,
    conversations: () => [],
    build: () => ({ id: 'test-build' }),
    system: () => ({ process: {} }),
  })
  // The core's conversations, until a test implements its own: nothing concluded, no titles or summaries.
  services.set(
    'conversations',
    conversations({
      concluded: async () => new Set<ConversationId>(),
      subject: async () => ({}),
      summaryModel: async () => undefined,
      requestSummary: async () => {},
    }),
  )
  const service = workspaces(host)
  if (messagesEnabled) prepared.registry.install(messagesExtension(host))
  prepared.registry.install(workspaceExtension(host))
  prepared.registry.install(defineExtension({ name: 'conversations', tasks: [SubmitAfter] }))
  prepared.registry.install(self(host))
  prepared.registry.install(subagents(host))
  prepared.registry.install(CodingTools)
  let writes = 0
  /** Requests a user's `ASK …` question started. */
  const asked: Parameters<FauxResponseFactory>[0][] = []
  prepared.registry.install(
    defineExtension({
      name: 'test-writing',
      tools: [
        defineTool({
          // Stands in for the messages extension's tool: the gate lets `message` through by name.
          name: 'message',
          description: 'Tell another conversation something; never touches the checkout',
          parameters: obj({}),
          async execute() {
            return { output: [{ type: 'text', text: 'Message 1 sent.' }] }
          },
        }),
        defineTool({
          name: 'write_commit',
          description: 'Write and commit a change',
          parameters: obj({}),
          async execute(_args, api) {
            writes++
            const cwd = api.env!.cwd
            await writeFile(join(cwd, 'change.txt'), 'change')
            await git(cwd, 'add', '.')
            await git(cwd, 'commit', '-m', 'workspace change')
            return { output: [{ type: 'text', text: 'committed' }] }
          },
        }),
      ],
    }),
  )
  const route: FauxResponseFactory = (transcript) => {
    prepared.faux!.appendResponses([route])
    const last = transcript.messages.findLast((message) => message.role !== 'system')!
    const text =
      typeof last.content === 'string'
        ? last.content
        : last.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
    if (last.role === 'user' && text.startsWith('ASK ')) {
      asked.push(transcript)
      return fauxAssistantMessage('Nothing landed yet.')
    }
    if (last.role === 'user' && text.startsWith('CALL ')) {
      const { tool, args } = JSON.parse(text.slice(5))
      return fauxAssistantMessage(fauxToolCall(tool, args), { stopReason: 'toolUse' })
    }
    if (last.role === 'toolResult') return fauxAssistantMessage(text)
    return fauxAssistantMessage('finished')
  }
  prepared.faux!.setResponses([route])
  opened = await prepared.open()
  await lifecycle.open()
  started = true
  cleanup.push(async () => {
    await closeAll()
    await opened.close()
  })
  const create = async () => {
    const result = await actions.create({}, { host } as ActionContext)
    await opened.harness.commit(
      (tx) => tx.appendEntry(result.id, { kind: 'test.submission', data: {} }),
      context,
    )
    return result.id
  }
  const call = async (id: ConversationId, tool: string, args: object = {}) => {
    const conversation = (await opened.harness.conversation(id, context))!
    await (
      await conversation.submit(
        { type: 'input', content: `CALL ${JSON.stringify({ tool, args })}` },
        context,
      )
    ).wait(context)
    await conversation.waitForIdle(context)
    const view = await conversation.context(context)
    return view.entries.filter((entry) => entry.kind === 'pi.tool-result').at(-1)?.model?.[0]
  }
  return {
    ...paths,
    prepared,
    host,
    service,
    restart,
    notice,
    create,
    call,
    get opened() {
      return opened
    },
    get writes() {
      return writes
    },
    asked,
    reopen: async () => {
      await closeAll()
      await opened.close()
      opened = await prepared.open()
      await lifecycle.open()
    },
  }
}
async function commit(path: string, name = 'change.txt') {
  await writeFile(join(path, name), name)
  await git(path, 'add', '.')
  await git(path, 'commit', '-m', name)
  return git(path, 'rev-parse', 'HEAD')
}
/**
 * Hold the first `git <command>` in the repository at `path` (and its worktrees) at its first ref update, with a
 * reference-transaction hook, until `release`; with `fail`, that update then fails, after the command changed the files.
 * The command may show as `/path/to/git`: Apple's `/usr/bin/git` runs Xcode's git by its full path.
 */
async function holdGit(path: string, command: string, fail = false) {
  const started = join(path, `.git/${command}-started`)
  const gate = join(path, `.git/${command}-gate`)
  await writeFile(
    join(path, '.git/hooks/reference-transaction'),
    `#!/bin/sh
cat >/dev/null
[ "$1" = prepared ] && [ ! -f '${started}' ] || exit 0
case "$(ps -ww -p "$PPID" -o args=)" in "git ${command} "* | */"git ${command} "*) ;; *) exit 0 ;; esac
mkfifo '${gate}'
touch '${started}'
read release < '${gate}'
${fail ? "echo 'Ref update refused by the test hook' >&2\nexit 1" : ''}
`,
    { mode: 0o755 },
  )
  return {
    started: () =>
      until(() =>
        access(started).then(
          () => true,
          () => false,
        ),
      ),
    release: () => writeFile(gate, 'ready\n'),
  }
}
const runSourceWrite = <T>(_source: string, write: () => Promise<T>) => write()
it.concurrent('queues lander checkout creation behind a source merge', async () => {
  const f = await fixture()
  const { home, projectRoot } = f
  const path = await landerPath(home, projectRoot, {})
  await git(projectRoot, 'worktree', 'remove', path)
  // Recover an unregistered directory left by an interrupted creation, too.
  await mkdir(path)
  const incomplete = join(path, 'incomplete')
  await writeFile(incomplete, 'interrupted')
  const id = await f.create()
  await f.service.ready(id, context)
  const tip = await commit((await f.service.get(id, context))!.path)
  const merge = await holdGit(projectRoot, 'merge')
  const landing = f.service.land(id, context)
  await merge.started()
  const queue = f.host.resource('workspaces.land', () => new Map<string, Promise<unknown>>())
  const enqueued = Promise.withResolvers<'queued'>()
  const set = queue.set.bind(queue)
  const spy = vi.spyOn(queue, 'set').mockImplementation((source, write) => {
    if (source === projectRoot) enqueued.resolve('queued')
    return set(source, write)
  })
  const standing = f.service.standLander(context)
  try {
    expect(await Promise.race([enqueued.promise, standing.then(() => 'created')])).toBe('queued')
    expect(await readFile(incomplete, 'utf8')).toBe('interrupted')
  } finally {
    spy.mockRestore()
    await merge.release()
    await landing
    await standing
  }
  expect(await git(path, 'rev-parse', 'HEAD')).toBe(tip)
  const entries = (await git(projectRoot, 'worktree', 'list', '--porcelain')).split('\n\n')
  expect(entries.filter((entry) => entry.split('\n').includes(`worktree ${path}`))).toHaveLength(1)
  expect(await readFile(join(path, 'base.txt'), 'utf8')).toBe('base')
  expect(await readdir(path)).not.toContain('incomplete')
  // An existing checkout must be left alone, even when another tip is requested.
  await writeFile(join(path, 'keep.txt'), 'keep')
  expect(await landerCheckout(home, projectRoot, {}, runSourceWrite, 'missing-tip')).toBe(path)
  expect(await readFile(join(path, 'keep.txt'), 'utf8')).toBe('keep')
})
it.concurrent('retries lander checkout creation after a failure', async () => {
  const { home, projectRoot } = await repository()
  await expect(
    landerCheckout(home, projectRoot, {}, runSourceWrite, 'missing-tip'),
  ).rejects.toThrow('missing-tip')
  expect(await landerCheckout(home, projectRoot, {}, runSourceWrite)).toBe(
    await landerPath(home, projectRoot, {}),
  )
})
it.concurrent('creates through the action; setup receives ULTIMATE_SOURCE and the first model request waits for ready', async () => {
  const f = await fixture()
  const sourceFile = join(f.directory, 'source-env')
  const gate = join(f.directory, 'setup-gate')
  f.host.projectSettings = async () => ({
    isolates: {
      worktree: {
        setup: [
          `mkfifo '${gate}'; echo "$ULTIMATE_SOURCE" > '${sourceFile}'; read release < '${gate}'`,
        ],
      },
    },
  })
  let seen = ''
  f.prepared.faux!.setResponses([
    async () => {
      seen = (await f.service.get(id, context))!.state
      return fauxAssistantMessage('ready')
    },
  ])
  const id = await f.create()
  const pending = (await f.service.get(id, context))!
  expect(pending.state).toBe('preparing')
  expect(pending.path).toBe(join(f.home, 'worktrees', String(id)))
  const conversation = (await f.opened.harness.conversation(id, context))!
  expect((await conversation.agent(context)).cwd).toBe(pending.path)
  const input = await conversation.submit({ type: 'input', content: 'go' }, context)
  await until(() =>
    access(sourceFile).then(
      () => true,
      () => false,
    ),
  )
  expect(seen).toBe('')
  await writeFile(gate, 'ready\n')
  await input.wait(context)
  expect(seen).toBe('ready')
  expect((await readFile(sourceFile, 'utf8')).trim()).toBe(f.projectRoot)
  expect(await git(pending.path, 'branch', '--show-current')).toBe(pending.branch)
  expect(await git(f.projectRoot, 'status', '--porcelain')).toBe('')
})
it.concurrent('creates and removes checkouts where isolates.worktree.path says, through its add and remove commands', async () => {
  const f = await fixture()
  const log = join(f.directory, 'tree commands')
  f.host.projectSettings = async () => ({
    isolates: {
      worktree: {
        // A folder with a space: the commands get {name} and {path} as single shell words.
        path: join(f.directory, 'my trees', '{name}', 'src'),
        add: `echo add {name} >> '${log}' && git worktree add --detach {path} HEAD`,
        remove: `echo remove {name} >> '${log}' && git worktree remove {path}`,
      },
    },
  })
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const name = `ult-${workspace.branch.slice('ultimate/'.length)}`
  expect(workspace.path).toBe(join(await realpath(f.directory), 'my trees', name, 'src'))
  expect(await git(workspace.path, 'branch', '--show-current')).toBe(workspace.branch)
  await f.service.discard(id, context)
  expect(await git(f.projectRoot, 'worktree', 'list', '--porcelain')).not.toContain(workspace.path)
  expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([
    `add ${name}`,
    `remove ${name}`,
  ])
})
it.concurrent('fails preparation when the configured add command leaves no worktree at the path', async () => {
  const f = await fixture()
  f.host.projectSettings = async () => ({
    isolates: { worktree: { path: join(f.directory, 'trees', '{name}'), add: 'true' } },
  })
  const id = await f.create()
  await f.service.ready(id, context)
  expect((await f.service.get(id, context))!).toMatchObject({
    state: 'failed',
    error: expect.stringContaining('isolates.worktree.add left no worktree'),
  })
})
it.concurrent('opens a conversation started in a subfolder of the repository in that subfolder of its checkout', async () => {
  const f = await fixture()
  await mkdir(join(f.projectRoot, 'app'))
  await writeFile(join(f.projectRoot, 'app/package.json'), '{}')
  await git(f.projectRoot, 'add', '.')
  await git(f.projectRoot, 'commit', '-m', 'app')
  const { id } = await actions.create({ cwd: join(f.projectRoot, 'app') }, {
    host: f.host,
  } as ActionContext)
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const conversation = (await f.opened.harness.conversation(id, context))!
  expect((await conversation.agent(context)).cwd).toBe(join(workspace.path, 'app'))
})
it.concurrent('renders workspace preparation before project context in the first composed provider request', async () => {
  const paths = await repository()
  const marker = 'CHECKOUT_RULE_ULT_123: preserve the release manifest.'
  await writeFile(join(paths.projectRoot, 'AGENTS.md'), marker)
  await git(paths.projectRoot, 'add', 'AGENTS.md')
  await git(paths.projectRoot, 'commit', '-m', 'checkout instructions')
  const f = await fixture([], paths)
  f.host.build = () =>
    ({ id: 'test-build', generation: 1, core: 'core', extensions: {}, changed: [] }) as never
  // As the server orders them: the workspace section waits for preparation before project context renders.
  f.prepared.extensionOrders.set('workspaces', workspacesOrder)
  f.prepared.extensionOrders.set('prompt', promptOrder)
  f.prepared.registry.install(promptExtension(f.host))
  const requests: string[] = []
  f.prepared.faux!.setResponses([
    (transcript) => {
      requests.push(
        JSON.stringify(transcript.messages.filter((message) => message.role === 'system')),
      )
      return fauxAssistantMessage('instructions read')
    },
  ])
  const worktree = await holdGit(f.projectRoot, 'worktree')
  const id = await f.create()
  const workspace = (await f.service.get(id, context))!
  await worktree.started()
  await expect(access(join(workspace.path, 'AGENTS.md'))).rejects.toThrow('ENOENT')
  const conversation = (await f.opened.harness.conversation(id, context))!
  const submission = await conversation.submit(
    { type: 'input', content: 'Read the checkout rules.' },
    context,
  )
  expect((await f.service.get(id, context))!.state).toBe('preparing')
  await worktree.release()
  await submission.wait(context)
  expect(requests).toHaveLength(1)
  expect(requests[0]).toContain(marker)
  expect(await readFile(join(workspace.path, 'AGENTS.md'), 'utf8')).toBe(marker)
})
it.concurrent('setup closes stdin so commands waiting for EOF finish', async () => {
  const paths = await repository()
  await setup(
    paths.projectRoot,
    paths.projectRoot,
    {
      isolates: { worktree: { setup: ['cat >/dev/null; echo eof > eof.txt'] } },
    },
    AbortSignal.timeout(2000),
  )
  expect(await readFile(join(paths.projectRoot, 'eof.txt'), 'utf8')).toBe('eof\n')
})
it.concurrent('failed setup keeps its output tail, removes its empty branch, and blocks tools rather than writing in the source', async () => {
  const f = await fixture(['echo SETUP_OUTPUT_TAIL >&2; exit 1'])
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  expect(workspace.state).toBe('failed')
  expect(workspace.error).toContain('SETUP_OUTPUT_TAIL')
  expect(await git(f.projectRoot, 'branch', '--list', workspace.branch)).toBe('')
  const result = await f.call(id, 'write_commit')
  expect(result?.role === 'toolResult' && result.isError).toBe(true)
  expect(JSON.stringify(result)).toContain('Workspace setup failed:')
  expect(JSON.stringify(result)).toContain('call a tool again to retry the setup')
  expect(f.writes).toBe(0)
  await expect(access(join(f.projectRoot, 'change.txt'))).rejects.toThrow('ENOENT')
})
it.concurrent('retries a failed setup on the next tool call, so a fixed environment takes effect without a new conversation', async () => {
  // The setup fails until the environment is fixed, as a unit PATH without pnpm did.
  const f = await fixture(['test -f "$ULTIMATE_SOURCE/fixed" || { echo NOT_FIXED >&2; exit 1; }'])
  const id = await f.create()
  await f.service.ready(id, context)
  expect((await f.service.get(id, context))!.state).toBe('failed')
  const failed = await f.call(id, 'write_commit')
  expect(JSON.stringify(failed)).toContain('NOT_FIXED')
  expect(f.writes).toBe(0)

  await writeFile(join(f.projectRoot, 'fixed'), '')
  const result = await f.call(id, 'write_commit')
  expect(result?.role === 'toolResult' && result.isError).toBe(false)
  const workspace = (await f.service.get(id, context))!
  expect(workspace.state).toBe('ready')
  expect(workspace.error).toBeUndefined()
  expect(f.writes).toBe(1)
  expect(await readFile(join(workspace.path, 'change.txt'), 'utf8')).toBe('change')
  await expect(access(join(f.projectRoot, 'change.txt'))).rejects.toThrow('ENOENT')
})
it.concurrent('runs shared-only until a fresh repository has its first commit, then stands its lander without a reopen', async () => {
  const directory = await temp('ultimate-workspaces-fresh-')
  const projectRoot = join(directory, 'project')
  await mkdir(projectRoot)
  const f = await fixture([], { directory, projectRoot, home: join(directory, 'state') })
  const isolation = () => actions.isolation({}, { host: f.host } as ActionContext)
  const landers = async () =>
    Object.keys(
      (await f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
        .landerConversations,
    )
  expect(await isolation()).toEqual({ reason: 'Isolation needs a Git repository', empty: true })
  await git(projectRoot, 'init', '-b', 'main')
  await f.reopen()
  expect(await isolation()).toEqual({ reason: 'Isolation needs a first commit', empty: true })
  await writeFile(join(projectRoot, 'README.md'), 'app\n')
  expect(await isolation()).toEqual({ reason: 'Isolation needs a first commit', empty: false })
  await expect(actions.setupGit({}, { host: f.host } as ActionContext)).rejects.toThrow(
    'This folder has files',
  )
  await expect(f.create()).rejects.toThrow('Isolation needs a first commit')
  expect(await landers()).toEqual([])
  await git(projectRoot, 'config', 'user.email', 'test@example.com')
  await git(projectRoot, 'config', 'user.name', 'Test')
  await commit(projectRoot)
  expect(await Promise.all([isolation(), isolation()])).toEqual([{}, {}])
  expect(await landers()).toEqual([await realpath(projectRoot)])
  await f.service.ready(await f.create(), context)
})
it.concurrent('sets up Git in an empty folder with a first commit and its lander', async () => {
  const directory = await temp('ultimate-workspaces-empty-')
  const projectRoot = join(directory, 'project')
  await mkdir(projectRoot)
  const f = await fixture([], { directory, projectRoot, home: join(directory, 'state') })
  await actions.setupGit({}, { host: f.host } as ActionContext)
  expect(await git(projectRoot, 'log', '--format=%s')).toBe('Initial commit')
  expect(await actions.isolation({}, { host: f.host } as ActionContext)).toEqual({})
  expect(
    Object.keys(
      (await f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
        .landerConversations,
    ),
  ).toEqual([await realpath(projectRoot)])
  await f.service.ready(await f.create(), context)
})
it.concurrent('rejects a detached source and preserves existing paths and branches instead of adopting them', async () => {
  const f = await fixture()
  await git(f.projectRoot, 'switch', '--detach')
  await expect(f.create()).rejects.toThrow('Isolation needs a checked-out branch')
  await git(f.projectRoot, 'switch', 'main')
  for (const existing of ['path', 'branch'] as const) {
    const id = await f.opened.harness.commit(async (tx) => {
      const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      const workspace = await f.service.create(tx, child.id, f.projectRoot)
      if (existing === 'path') {
        await git(
          f.projectRoot,
          'worktree',
          'add',
          '-b',
          workspace.branch,
          workspace.path,
          workspace.base,
        )
        await writeFile(join(workspace.path, 'keep.txt'), 'keep')
      } else await git(f.projectRoot, 'branch', workspace.branch, workspace.base)
      return child.id
    }, context)
    await f.service.ready(id, context)
    const workspace = (await f.service.get(id, context))!
    expect(workspace.state).toBe('failed')
    expect(workspace.error).toContain(`Workspace ${existing} already exists`)
    expect(await git(f.projectRoot, 'rev-parse', workspace.branch)).toBe(workspace.base)
    expect(await readFile(join(workspace.path, 'keep.txt'), 'utf8').catch(() => undefined)).toBe(
      existing === 'path' ? 'keep' : undefined,
    )
  }
})

it.concurrent('queues discard behind a source write', async () => {
  const f = await fixture()
  const first = await f.create()
  const second = await f.create()
  await f.service.ready(first, context)
  await f.service.ready(second, context)
  await commit((await f.service.get(first, context))!.path)
  const { path } = (await f.service.get(second, context))!
  const merge = await holdGit(f.projectRoot, 'merge')
  const landing = f.service.land(first, context)
  await merge.started()
  const queue = f.host.resource('workspaces.land', () => new Map<string, Promise<unknown>>())
  const discardQueued = Promise.withResolvers<void>()
  const landQueued = Promise.withResolvers<void>()
  const waiting = [discardQueued, landQueued]
  const set = queue.set.bind(queue)
  const spy = vi.spyOn(queue, 'set').mockImplementation((source, write) => {
    if (source === f.projectRoot) waiting.shift()?.resolve()
    return set(source, write)
  })
  const discard = f.service.discard(second, context)
  let queued: Promise<unknown> | undefined
  try {
    const order = await Promise.race([
      discardQueued.promise.then(() => 'queued'),
      discard.then(() => 'discarded'),
    ])
    expect(order).toBe('queued')
    await expect(access(path)).resolves.toBeUndefined()
    queued = f.service.land(second, context).catch((error: Error) => error)
    await landQueued.promise
  } finally {
    spy.mockRestore()
    await merge.release()
    await landing
    await discard
  }
  expect((await f.service.get(second, context))!.state).toBe('removed')
  expect(await queued).toMatchObject({ message: 'Workspace is removed' })
})
it.concurrent('requires nonempty divergence for submit before queuing anything', async () => {
  const f = await lander({})
  const id = await f.create()
  await f.service.ready(id, context)
  for (const args of [{ action: 'submit' }, { action: 'submit', divergence: '   ' }]) {
    const result = await f.call(id, 'workspace', args)
    expect(JSON.stringify(result)).toContain('Submitting requires divergence')
  }
  expect(
    (await f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!.queue,
  ).toHaveLength(0)
})

it.concurrent('refuses dirty workspaces, overlapping dirty targets, changed branches and diverged targets', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await writeFile(join(workspace.path, 'change.txt'), 'dirty')
  await expect(f.service.land(id, context)).rejects.toThrow('Worktree is dirty')
  await git(workspace.path, 'add', '.')
  await git(workspace.path, 'commit', '-m', 'change')
  await writeFile(join(f.projectRoot, 'change.txt'), 'dirty')
  await expect(f.service.land(id, context)).rejects.toThrow('change.txt')
  await writeFile(join(f.projectRoot, 'source.txt'), 'dirty')
  await git(f.projectRoot, 'add', '.')
  await git(f.projectRoot, 'commit', '-m', 'source')
  await expect(f.service.land(id, context)).rejects.toThrow(
    'update the workspace onto main and verify again',
  )
  await git(f.projectRoot, 'switch', '-c', 'changed')
  await expect(f.service.land(id, context)).rejects.toThrow('Target branch changed')
})

it.concurrent('discard refuses dirty, keeps the branch until reuse, and recreates before tools', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await writeFile(join(workspace.path, 'change.txt'), 'dirty')
  await expect(f.service.discard(id, context)).rejects.toThrow('modified or untracked')
  const tip = await commit(workspace.path)
  await actions.discard({ id }, { host: f.host } as ActionContext)
  expect(await git(f.projectRoot, 'rev-parse', workspace.branch)).toBe(tip)
  const result = await f.call(id, 'bash', { command: 'git rev-parse HEAD' })
  expect(JSON.stringify(result)).toContain(tip)
  expect(f.writes).toBe(0)
  expect((await f.service.get(id, context))!).toMatchObject({ state: 'ready', base: tip })
  await expect(access(join(f.projectRoot, 'change.txt'))).rejects.toThrow('ENOENT')
})
// Serial, like every test below that reads a mock's call history: Vitest clears all mocks before each test, so a
// concurrent sibling starting mid-flight would erase the calls this one is about to assert on.
it('isolated restart refuses before landing and accepts a clean running clone at the landed tip', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  expect(JSON.stringify(await f.call(id, 'restart'))).toContain('land your workspace into')
  expect(f.restart).not.toHaveBeenCalled()
  const workspace = (await f.service.get(id, context))!
  await commit(workspace.path)
  await f.service.land(id, context)
  expect(JSON.stringify(await f.call(id, 'restart'))).toContain('RESTART_CALLED')
  expect(f.restart).toHaveBeenCalledOnce()
  await writeFile(join(f.projectRoot, 'dirty.txt'), 'dirty')
  expect(JSON.stringify(await f.call(id, 'restart'))).toContain('land your workspace into')
  expect(f.restart).toHaveBeenCalledOnce()
})
it.concurrent('starts a worker isolate, commits in the child and lands it through the parent tool', async () => {
  const f = await fixture()
  const result = await f.call(f.opened.root.id, 'subagent', {
    action: 'start',
    agent: 'worker',
    task: 'CALL {"tool":"write_commit","args":{}}',
    isolate: 'worktree',
  })
  expect(JSON.stringify(result)).toContain('committed')
  const child = Object.values(
    (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!.agents,
  )[0]
  const workspace = (await f.service.get(child.conversationId, context))!
  expect(workspace.state).toBe('ready')
  await expect(access(join(f.projectRoot, 'change.txt'))).rejects.toThrow('ENOENT')
  const landed = await f.call(f.opened.root.id, 'subagent', {
    action: 'land',
    id: child.conversationId,
  })
  expect(JSON.stringify(landed)).toContain('Landed commits')
  expect(await readFile(join(f.projectRoot, 'change.txt'), 'utf8')).toBe('change')
  expect(await git(f.projectRoot, 'rev-parse', 'HEAD')).toBe(
    await git(workspace.path, 'rev-parse', 'HEAD'),
  )
})
it.concurrent('stop lists what a worker left uncommitted and keeps it', async () => {
  const f = await fixture()
  await f.call(f.opened.root.id, 'subagent', {
    action: 'start',
    agent: 'worker',
    task: 'finish',
    isolate: 'worktree',
  })
  const child = Object.values(
    (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!.agents,
  )[0].conversationId
  const workspace = (await f.service.get(child, context))!
  const stopped = async () =>
    JSON.stringify((await f.call(f.opened.root.id, 'subagent', { action: 'stop', id: child }))!)
  expect(await stopped()).toContain(`Stopped ${child}."`)
  await writeFile(join(workspace.path, 'draft.txt'), 'draft')
  // An unstaged edit of a tracked file: porcelain starts its line with a space (' M base.txt').
  await writeFile(join(workspace.path, 'base.txt'), 'edited')
  expect(await stopped()).toContain(
    `Stopped ${child}.\\nLeft uncommitted in ${workspace.path}: base.txt, draft.txt`,
  )
  // A staged change whose working copy was restored, and a name that starts with a space.
  await git(workspace.path, 'checkout', '--', 'base.txt')
  await writeFile(join(workspace.path, 'staged.txt'), 'staged')
  await git(workspace.path, 'add', 'staged.txt')
  await unlink(join(workspace.path, 'staged.txt'))
  await writeFile(join(workspace.path, ' lead.txt'), 'lead')
  await git(workspace.path, 'add', ' lead.txt')
  expect(await stopped()).toContain(
    `Stopped ${child}.\\nLeft uncommitted in ${workspace.path}:  lead.txt, staged.txt, draft.txt`,
  )
  expect(await readFile(join(workspace.path, 'draft.txt'), 'utf8')).toBe('draft')
})
async function submitted(f: Awaited<ReturnType<typeof fixture>>, id: ConversationId) {
  await until(async () => {
    const index = (await f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
    return !index.queue.length && !Object.keys(index.landers).length
  })
  const conversation = (await f.opened.harness.conversation(id, context))!
  await conversation.waitForIdle(context)
  const view = await conversation.context(context)
  const reports = view.entries.filter((entry) => entry.kind === 'workspaces.lander-report')
  for (const report of reports) {
    const { id: submission, outcome } = report.data as {
      id: string
      outcome: WorkspaceIndex['results'][string]
    }
    const index = (await f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
    expect(outcome).toEqual(index.results[submission])
    expect(outcome.lander).toBeGreaterThan(0)
    expect(outcome.steps.length).toBeGreaterThan(0)
  }
  return reports.map((entry) => JSON.stringify(entry.model))
}
/** The lander conversation of the project source and its `ultimate.lander` log. */
async function landerLog(f: Awaited<ReturnType<typeof fixture>>) {
  const index = (await f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
  const id = index.landerConversations[await realpath(f.projectRoot)]
  const conversation = (await f.opened.harness.conversation(id, context))!
  const view = await conversation.context(context)
  return {
    id,
    metadata: await f.opened.harness.snapshot(Metadata, id, context),
    cwd: (await conversation.agent(context)).cwd,
    kinds: view.entries.map((entry) => entry.kind),
    log: view.entries
      .filter((entry) => entry.kind === 'ultimate.lander')
      .map((entry) => entry.data as LanderEntry),
  }
}
/** Wait until every reactor has handled every event so far. */
const reacted = (f: Awaited<ReturnType<typeof fixture>>) =>
  until(async () => (await f.host.eventLog.reactors()).every((reactor) => reactor.lag === 0))
async function rootNotes(f: Awaited<ReturnType<typeof fixture>>) {
  const root = (await f.opened.harness.conversation(ROOT_CONVERSATION_ID, context))!
  const view = await root.context(context)
  return view.entries.filter((entry) => entry.kind === 'lineage.note')
}

it.concurrent('emits one landed event and notes the root once, across a replayed report and a reopen', async () => {
  const f = await lander({})
  f.prepared.registry.install(lineage(f.host))
  const task = createLander(f.host, Workspaces, (_source, operation) => operation(), {
    starter: async () => undefined,
    working: async () => false,
    conclude: async () => {},
    release: async () => [],
  })
  const report = task.definition.phases.report
  let replays = 0
  f.prepared.registry.install(
    defineExtension({
      ...workspaceExtension(f.host),
      tasks: [
        ...(workspaceExtension(f.host).tasks ?? []).filter(
          (item) => item.definition.name !== task.definition.name,
        ),
        {
          definition: {
            ...task.definition,
            phases: {
              ...task.definition.phases,
              report: async (...args: Parameters<typeof report>) => {
                const [current, runtime, ctx] = args
                // Simulate resuming the persisted report checkpoint after its deliveries, before advancing.
                await report(current, { ...runtime, commit: async () => undefined }, ctx)
                replays++
                await report(current, runtime, ctx)
              },
            },
          },
        },
      ],
    }),
  )
  // The submitter is a branch of the root, so its landing is the root's tally.
  const at = await f.opened.harness.commit(
    async (tx) =>
      (await tx.appendEntry(f.opened.root.id, { kind: 'test.branch-point', data: {} })).id,
    context,
  )
  const { id } = await f.opened.root.fork(at, { ownership: { kind: 'ownerless' } }, context)
  const submittedAt = await f.opened.harness.commit(
    async (tx) => (await tx.appendEntry(id, { kind: 'test.submit-point', data: {} })).id,
    context,
  )
  await f.opened.harness.commit((tx) => f.service.create(tx, id, f.projectRoot), context)
  await f.service.ready(id, context)
  const sha = await commit((await f.service.get(id, context))!.path, 'landed.txt')
  f.host.implement(
    ConversationsApi,
    conversations({
      concluded: async () => new Set<ConversationId>(),
      subject: (conversation, ctx) => subject(f.host, conversation, ctx),
    }),
  )
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Metadata, id)).title = 'Write the feature'
    Object.assign(await tx.doc(Summaries, id), {
      summary: 'Adds the landed file.',
      feature: 'Landing',
    })
  }, context)
  const { id: submission } = await f.service.submit(
    id,
    'Added a landing file instead of changing the UI.',
    context,
  )
  // A retitle after submitting does not rename what lands.
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Metadata, id)).title = 'Renamed later'
  }, context)
  expect(await submitted(f, id)).toHaveLength(1)
  const featureOf = {
    title: 'Write the feature',
    summary: 'Adds the landed file.',
    feature: 'Landing',
  }
  expect(
    (await f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!.results[
      submission
    ],
  ).toMatchObject({
    conversationId: id,
    subject: featureOf,
    at: submittedAt,
    divergence: 'Added a landing file instead of changing the UI.',
  })
  expect(
    (await landerLog(f)).log.filter((line) => line.step === 'started' || line.outcome),
  ).toEqual([
    expect.objectContaining({ subject: featureOf }),
    expect.objectContaining({ subject: featureOf }),
  ])
  expect(replays).toBe(1)
  const landings = await f.host.eventLog.recent({ events: [SubmissionLanded] })
  expect(landings.map((event) => event.data)).toEqual([
    {
      submission,
      conversationId: id,
      at: submittedAt,
      sha,
      base: expect.any(String),
      target: 'main',
      lander: (await landerLog(f)).id,
      divergence: 'Added a landing file instead of changing the UI.',
      title: 'Write the feature',
      summary: 'Adds the landed file.',
      feature: 'Landing',
      commits: [{ sha: sha.slice(0, 7), subject: 'landed.txt' }],
      commitCount: 1,
      paths: ['landed.txt'],
    },
  ])
  // Lineage's reactor notes the root; it is no tally, so a delivery task writes the note.
  await reacted(f)
  await until(async () => (await rootNotes(f)).length > 0)
  // A rerun of that delivery reuses the same write request.
  await leaveNote(f.host, 'root', 'duplicate delivery', {
    source: 'lander',
    from: id,
    requestId: `lander-root:${submission}`,
  })
  const notes = await rootNotes(f)
  expect(notes).toHaveLength(1)
  expect(notes[0].data).toMatchObject({
    source: 'lander',
    from: id,
    at: submittedAt,
    divergence: 'Added a landing file instead of changing the UI.',
    sha,
    target: 'main',
    title: 'Write the feature',
    summary: 'Adds the landed file.',
    feature: 'Landing',
    commits: [{ sha: sha.slice(0, 7), subject: 'landed.txt' }],
    paths: ['landed.txt'],
  })
  expect((notes[0].data as { text: string }).text).toContain(
    `Landed ${sha.slice(0, 7)} on main from #${id}/${submittedAt} Write the feature (Landing):\nDiverged: Added a landing file instead of changing the UI.`,
  )
  await f.reopen()
  await reacted(f)
  await (await f.opened.harness.conversation(ROOT_CONVERSATION_ID, context))!.waitForIdle(context)
  expect(await rootNotes(f)).toHaveLength(1)
  expect(await f.host.eventLog.recent({ events: [SubmissionLanded] })).toHaveLength(1)
})

it.concurrent('does not note the root about its own submission', async () => {
  const f = await lander({})
  f.prepared.registry.install(lineage(f.host))
  const id = await f.create()
  await f.service.ready(id, context)
  await commit((await f.service.get(id, context))!.path)
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots.push(id)
  }, context)
  await f.service.submit(id, 'None', context)
  expect((await submitted(f, id))[0]).toContain('landed as')
  await reacted(f)
  const view = await (await f.opened.harness.conversation(id, context))!.context(context)
  expect(view.entries.filter((entry) => entry.kind === 'lineage.note')).toHaveLength(0)
  expect(await rootNotes(f)).toHaveLength(0)
})

it.concurrent('notes the root of the submitter’s tree and skips a conversation outside any tree', async () => {
  const f = await lander({})
  f.prepared.registry.install(lineage(f.host))
  // A second root, and a branch of it that lands; an unrooted conversation lands too.
  const other = await f.opened.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  const at = await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots.push(other.id)
    return (await tx.appendEntry(other.id, { kind: 'test.branch-point', data: {} })).id
  }, context)
  const branch = await other.fork(at, { ownership: { kind: 'ownerless' } }, context)
  await f.opened.harness.commit((tx) => f.service.create(tx, branch.id, f.projectRoot), context)
  await f.service.ready(branch.id, context)
  await commit((await f.service.get(branch.id, context))!.path, 'branch.txt')
  await f.service.submit(branch.id, 'None', context)
  expect((await submitted(f, branch.id))[0]).toContain('landed as')
  const unrooted = await f.create()
  await f.service.ready(unrooted, context)
  await commit((await f.service.get(unrooted, context))!.path, 'unrooted.txt')
  await f.service.submit(unrooted, 'None', context)
  expect((await submitted(f, unrooted))[0]).toContain('landed as')
  await reacted(f)
  const notes = async (id: ConversationId) => {
    const view = await (await f.opened.harness.conversation(id, context))!.context(context)
    return view.entries.filter((entry) => entry.kind === 'lineage.note')
  }
  await until(async () => (await notes(other.id)).length > 0)
  expect((await notes(other.id)).map((note) => (note.data as { from: number }).from)).toEqual([
    branch.id,
  ])
  expect(await rootNotes(f)).toHaveLength(0)
})

const messageLog = async (f: Awaited<ReturnType<typeof fixture>>) =>
  (await f.opened.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context))?.messages ?? []

async function lander(
  settings: JsonObject,
  existing?: Awaited<ReturnType<typeof repository>>,
  messagesEnabled = false,
) {
  const f = await fixture([], existing, messagesEnabled)
  f.host.projectSettings = async () => ({ lander: settings })
  return f
}
it.concurrent('lets an ownerless history fork submit its own workspace', async () => {
  const f = await lander({ checks: ['test -f base.txt'] })
  const entry = await f.opened.harness.commit(
    (tx) => tx.appendEntry(f.opened.root.id, { kind: 'test.branch-point', data: {} }),
    context,
  )
  const fork = await f.opened.root.fork(entry.id, { ownership: { kind: 'ownerless' } }, context)
  await f.opened.harness.commit((tx) => f.service.create(tx, fork.id, f.projectRoot), context)
  await f.service.ready(fork.id, context)
  await commit((await f.service.get(fork.id, context))!.path, 'branch.txt')
  const result = await f.call(fork.id, 'workspace', { action: 'submit', divergence: 'None' })
  expect(JSON.stringify(result)).toContain('position')
  const [report] = await submitted(f, fork.id)
  expect(report).toContain('landed as')
  expect(await readFile(join(f.projectRoot, 'branch.txt'), 'utf8')).toBe('branch.txt')
})
it.concurrent('records neither the submission nor the landing report in the message log', async () => {
  const f = await lander({}, undefined, true)
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await commit(workspace.path, 'first.txt')
  await commit(workspace.path, 'second.txt')
  const result = await f.service.submit(id, 'None', context)
  await submitted(f, id)
  expect(await messageLog(f)).toEqual([])
  const report = await f.opened.harness.commit(
    (tx) => tx.submissionByRequest(id, `lander:${result.id}`),
    context,
  )
  expect(report!.entry).toBeDefined()
})

const concludedIds = async (f: Awaited<ReturnType<typeof fixture>>) =>
  ((await f.opened.harness.snapshot(UiState, ROOT_CONVERSATION_ID, context))?.[
    'ext.conversations.concluded'
  ] ?? []) as number[]
/** A lander fixture with the real message branches provider, conclude and release. */
async function concluding() {
  const f = await lander({}, undefined, true)
  f.host.implement(
    ConversationsApi,
    conversations({
      concluded: async () => new Set<ConversationId>(),
      subject: async () => ({}),
      concludeIn: (tx, ids, by) => concludeIn(f.host, tx, ids, by),
      concludedIn,
      concludedOnceIn,
    }),
  )
  f.prepared.registry.install(lineage(f.host))
  const id = await f.create()
  await f.service.ready(id, context)
  await commit((await f.service.get(id, context))!.path, 'concluded.txt')
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Started, id)).by = ROOT_CONVERSATION_ID
  }, context)
  return { f, id }
}

it.concurrent('notes a clean landing without a branch run, concludes and releases it, and wakes its starter once across replay', async () => {
  const { f, id } = await concluding()
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ROOT_CONVERSATION_ID
  }, context)
  const workspace = (await f.service.get(id, context))!
  const task = f.service.Lander
  const report = task.definition.phases.report
  let replays = 0
  f.prepared.registry.install(
    defineExtension({
      ...workspaceExtension(f.host),
      tasks: [
        ...(workspaceExtension(f.host).tasks ?? []).filter(
          (item) => item.definition.name !== task.definition.name,
        ),
        {
          definition: {
            ...task.definition,
            phases: {
              ...task.definition.phases,
              report: async (...args: Parameters<typeof report>) => {
                const [current, runtime, ctx] = args
                // Commit conclusion and deliver the starter's input, but replay the report checkpoint.
                await report(
                  current,
                  {
                    ...runtime,
                    commit: (change, caller) =>
                      runtime.commit(async (...values) => {
                        await change(...values)
                        return undefined
                      }, caller),
                  },
                  ctx,
                )
                replays++
                await report(current, runtime, ctx)
              },
            },
          },
        },
      ],
    }),
  )
  const { id: submission } = await f.service.submit(id, 'None', context)
  expect(await submitted(f, id)).toHaveLength(1)
  await f.opened.root.waitForIdle(context)
  expect(replays).toBe(1)
  expect(await concludedIds(f)).toContain(id)
  expect((await f.service.get(id, context))!.state).toBe('removed')
  await expect(access(workspace.path)).rejects.toThrow('ENOENT')
  expect(await git(f.projectRoot, 'branch', '--list', workspace.branch)).toBe('')
  const checkReports = async () => {
    const requests = await f.opened.harness.commit(
      async (tx) => ({
        branch: await tx.submissionByRequest(id, `lander:${submission}`),
        starter: await tx.submissionByRequest(ROOT_CONVERSATION_ID, `lander:${submission}`),
      }),
      context,
    )
    expect(requests.branch).toMatchObject({ type: 'write' })
    expect(requests.starter).toMatchObject({
      type: 'input',
      status: 'done',
      answer: expect.any(Number),
    })
    const branch = (await f.opened.harness.conversation(id, context))!
    const entries = (await branch.context(context)).entries
    expect(entries.filter((entry) => entry.kind === 'pi.assistant')).toHaveLength(0)
    expect(entries.filter((entry) => entry.kind === 'workspaces.lander-report')).toHaveLength(1)
    const reports = (await f.opened.root.context(context)).entries.filter(
      (entry) => entry.kind === 'workspaces.lander-report',
    )
    expect(reports).toHaveLength(1)
    const sha = (reports[0].data as { outcome: { sha: string } }).outcome.sha.slice(0, 7)
    expect(reports[0].model?.[0]?.content).toMatch(
      new RegExp(`^#${id} .*landed as ${sha} on main\nDiverged: None\n#${id} is concluded[.]$`),
    )
    expect(
      JSON.stringify(entries.find((e) => e.kind === 'workspaces.lander-report')!.model),
    ).toContain('Commits:')
  }
  await checkReports()
  await f.reopen()
  await checkReports()
})
it.concurrent('keeps a landed branch and its checkout while a reply is under way and tells its starter', async () => {
  const { f, id } = await concluding()
  await f.opened.harness.commit(async (tx) => {
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    log.messages.push({
      id: log.next++,
      from: id,
      to: 'user',
      text: 'Review this?',
      at: 1,
      reply: true,
      state: 'sent',
    })
  }, context)
  await f.service.submit(id, 'None', context)
  await submitted(f, id)
  await f.opened.root.waitForIdle(context)
  expect(await concludedIds(f)).not.toContain(id)
  const workspace = (await f.service.get(id, context))!
  expect(workspace.state).toBe('ready')
  await access(workspace.path)
  const reports = (await f.opened.root.context(context)).entries.filter(
    (entry) => entry.kind === 'workspaces.lander-report',
  )
  expect(reports).toHaveLength(1)
  expect(JSON.stringify(reports[0].model)).toContain(
    `#${id} still has work under way; it reports when it stops and is concluded once a run ends with nothing under way.`,
  )
})
const routed = (f: Awaited<ReturnType<typeof fixture>>, id: ConversationId) =>
  until(async () => {
    await (await f.opened.harness.conversation(id, context))!.waitForIdle(context)
    return f.opened.harness.commit(async (tx) => {
      for (const status of ['pending', 'running', 'waiting', 'sleeping', 'completing'] as const)
        if (
          (await tx.scanTasks({ conversationId: id, kind: 'board.route', status }, 1)).items.length
        )
          return false
      return true
    }, context)
  })
async function landedWhileBusy() {
  const { f, id } = await concluding()
  const open = await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ROOT_CONVERSATION_ID
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    const message = log.next++
    log.messages.push({
      id: message,
      from: id,
      to: ROOT_CONVERSATION_ID,
      text: 'Review this?',
      at: 1,
      reply: true,
      state: 'delivered',
    })
    return message
  }, context)
  await f.service.submit(id, 'None', context)
  await submitted(f, id)
  await f.opened.root.waitForIdle(context)
  expect(await concludedIds(f)).not.toContain(id)
  const branchRuns = async (content = 'Report back.') => {
    const branch = (await f.opened.harness.conversation(id, context))!
    await (await branch.submit({ type: 'input', content }, context)).wait(context)
    await routed(f, id)
  }
  return { f, id, open, branchRuns }
}
const rootInputs = async (f: Awaited<ReturnType<typeof fixture>>, kind: string) =>
  (await f.opened.root.context(context)).entries.filter((entry) => entry.kind === kind)
it.concurrent("keeps a landed branch open while it waits on a notify for a sibling's verification", async () => {
  // Review of 0db0157: a notify must not hold back a branch's report, but a landing must not conclude the branch
  // before the notify it waits on fires.
  const { f, id } = await concluding()
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ROOT_CONVERSATION_ID
  }, context)
  const sibling = await f.opened.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  const branch = (await f.opened.harness.conversation(id, context))!
  await (
    await branch.submit(
      {
        type: 'input',
        content: `CALL ${JSON.stringify({ tool: 'notify', args: { id: sibling.id } })}`,
      },
      context,
    )
  ).wait(context)
  await routed(f, id)
  await f.service.submit(id, 'None', context)
  await submitted(f, id)
  await f.opened.root.waitForIdle(context)
  expect(await concludedIds(f)).not.toContain(id)
  expect((await f.service.get(id, context))?.landedOpen).toBeDefined()
})
it.concurrent('concludes a branch that landed while busy once its next run ends with nothing under way', async () => {
  const { f, id, open, branchRuns } = await landedWhileBusy()
  await f.opened.harness.commit(async (tx) => {
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    log.messages.find((m) => m.id === open)!.state = 'answered'
  }, context)
  await branchRuns()
  expect(await concludedIds(f)).toContain(id)
  expect((await f.service.get(id, context))?.landedOpen).toBeUndefined()
  await until(async () => (await f.service.get(id, context))?.state === 'removed')
  expect(await rootInputs(f, 'workspaces.still-open')).toHaveLength(0)
})
it.concurrent('leaves a branch open when a newer submission was queued before the busy landing reported', async () => {
  const { f, id } = await concluding()
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ROOT_CONVERSATION_ID
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    log.messages.push({
      id: log.next++,
      from: id,
      to: ROOT_CONVERSATION_ID,
      text: 'Review this?',
      at: 1,
      reply: true,
      state: 'sent',
    })
  }, context)
  const workspace = (await f.service.get(id, context))!
  f.host.projectSettings = async () => ({
    lander: {
      checks: [
        `gate='${join(f.directory, 'queued')}'; test ! -f newer.txt || gate='${join(f.directory, 'go')}'; while [ ! -f "$gate" ]; do sleep 0.02; done`,
      ],
    },
  })
  await f.service.submit(id, 'None', context)
  await commit(workspace.path, 'newer.txt')
  await f.service.submit(id, 'None', context)
  await writeFile(join(f.directory, 'queued'), '')
  await until(async () =>
    (await f.opened.harness.conversation(id, context))!
      .context(context)
      .then((view) => view.entries.some((entry) => entry.kind === 'workspaces.lander-report')),
  )
  await f.opened.harness.commit(async (tx) => {
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    for (const m of log.messages) if (m.from === id) m.state = 'answered'
  }, context)
  const branch = (await f.opened.harness.conversation(id, context))!
  await (await branch.submit({ type: 'input', content: 'Report back.' }, context)).wait(context)
  await routed(f, id)
  expect(await concludedIds(f)).not.toContain(id)
  await writeFile(join(f.directory, 'go'), '')
  await submitted(f, id)
})
it.concurrent.each([false, true])(
  'keeps the branch open after its newer submission was withdrawn (legacy=%s)',
  async (legacy) => {
    const { f, id } = await concluding()
    const held = heldCheck(f)
    f.host.projectSettings = async () => ({ lander: { checks: [held.command] } })
    const first = await f.service.submit(id, 'None', context)
    try {
      await held.started()
      const workspace = (await f.service.get(id, context))!
      await commit(workspace.path, 'newer.txt')
      const second = await f.service.submit(id, 'None', context)
      await f.opened.harness.commit(async (tx) => {
        const index = await tx.doc(Workspaces, ROOT_CONVERSATION_ID)
        const entry = index.queue.find((item) => item.id === second.id)!
        index.queue = index.queue.filter((item) => item.id !== second.id)
        if (legacy) {
          delete index.items[String(id)].latestSubmission
          index.results[second.id] = {
            outcome: 'withdrawn',
            conversationId: id,
            lander: second.lander,
            target: entry.target,
            tip: entry.tip,
            steps: entry.steps,
            at: entry.at,
            divergence: entry.divergence,
          }
        }
      }, context)
    } finally {
      await held.release()
    }
    expect(await submitted(f, id)).toEqual([expect.stringContaining(first.id)])
    expect(await concludedIds(f)).not.toContain(id)
    expect(await f.service.get(id, context)).toMatchObject({ state: 'ready' })
    expect((await f.service.get(id, context))?.landedOpen).toBeUndefined()
  },
)
it.concurrent('wakes the starter once when a landed branch ends a run still busy', async () => {
  const { f, id, branchRuns } = await landedWhileBusy()
  await branchRuns()
  await branchRuns()
  expect(await concludedIds(f)).not.toContain(id)
  const escalations = await rootInputs(f, 'workspaces.still-open')
  expect(escalations).toHaveLength(1)
  expect(
    await f.opened.harness.commit(
      (tx) =>
        tx.submissionByRequest(
          ROOT_CONVERSATION_ID,
          `landed-open:${(escalations[0].data as { submission: string }).submission}`,
        ),
      context,
    ),
  ).toMatchObject({ type: 'input' })
  expect(JSON.stringify(escalations[0].model)).toContain(`Landed branch #${id} is still open`)
})
it.concurrent('keeps a landed branch open while its background command runs and concludes it after the exit run', async () => {
  const { f, id, open, branchRuns } = await landedWhileBusy()
  f.prepared.registry.install(codingTools({ ...f.host, home: f.home, userHome: f.directory }))
  await f.opened.harness.commit(async (tx) => {
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    log.messages.find((m) => m.id === open)!.state = 'answered'
  }, context)
  const go = join(f.directory, 'go')
  const command = `until [ -e '${go}' ]; do sleep 0.05; done`
  await branchRuns(`CALL ${JSON.stringify({ tool: 'bash', args: { command, background: true } })}`)
  expect(await concludedIds(f)).not.toContain(id)
  await writeFile(go, '')
  await until(async () => (await concludedIds(f)).includes(id))
  const view = await (await f.opened.harness.conversation(id, context))!.context(context)
  expect(view.entries.filter((entry) => entry.kind === BackgroundEndedEntry.kind)).toHaveLength(1)
})
it.concurrent('wakes only the submitter on a failed landing and leaves it open', async () => {
  const { f, id } = await concluding()
  f.host.projectSettings = async () => ({ lander: { checks: ['exit 1'] } })
  const { id: submission } = await f.service.submit(id, 'None', context)
  const [report] = await submitted(f, id)
  expect(report).toContain('was not landed: check failed twice: exit 1')
  expect(await f.host.eventLog.recent({ events: [SubmissionFailed] })).toMatchObject([
    {
      fails: 'workspaces.landed',
      data: { submission, conversationId: id, reason: 'check failed twice: exit 1' },
    },
  ])
  expect(await concludedIds(f)).not.toContain(id)
  expect((await f.service.get(id, context))!.state).toBe('ready')
  const requests = await f.opened.harness.commit(
    async (tx) => ({
      branch: await tx.submissionByRequest(id, `lander:${submission}`),
      starter: await tx.submissionByRequest(ROOT_CONVERSATION_ID, `lander:${submission}`),
    }),
    context,
  )
  expect(requests.branch).toMatchObject({ type: 'input', status: 'done' })
  expect(requests.starter).toBeUndefined()
  expect(
    (await f.opened.root.context(context)).entries.filter(
      (entry) => entry.kind === 'workspaces.lander-report',
    ),
  ).toHaveLength(0)
})
it.concurrent('delivers a message to a resumed branch whose checkout conclude released', async () => {
  const { f, id } = await concluding()
  await f.service.submit(id, 'None', context)
  await until(async () => (await concludedIds(f)).includes(id))
  await until(async () => (await f.service.get(id, context))?.state === 'removed')
  const { path } = (await f.service.get(id, context))!
  // Release marks the record removed before it deletes the folder.
  await until(() =>
    access(path).then(
      () => false,
      () => true,
    ),
  )
  // Another branch landed meanwhile, so the resumed branch catches up on main.
  await commit(f.projectRoot, 'meanwhile.txt')
  await conversationActions.resume({ ids: [id] }, { host: f.host } as ActionContext)
  f.prepared.faux!.setResponses([() => fauxAssistantMessage('Back on it.')])
  const messages = f.host.want(MessagesApi)!
  const sent = await messages.send(
    ROOT_CONVERSATION_ID,
    { to: `#${id}`, text: 'Phase two, go.', reply: false },
    'resumed-message',
    context,
  )
  const stored = async () =>
    (await f.opened.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context))!.messages.find(
      (message) => message.id === sent,
    )!
  await until(async () => (await stored()).state !== 'sent')
  expect((await stored()).error).toBeUndefined()
  expect(await stored()).toMatchObject({ state: 'delivered', entry: expect.any(Number) })
  await f.opened.harness.waitForIdle(context)
  // Its run recreated the checkout.
  expect((await f.service.get(id, context))?.state).toBe('ready')
  await access(path)
})

it.concurrent('does not record a failed landing in the message log', async () => {
  const f = await lander({ checks: ['echo REJECTED; false'] }, undefined, true)
  const id = await f.create()
  await f.service.ready(id, context)
  await commit((await f.service.get(id, context))!.path)
  await f.service.submit(id, 'None', context)
  await submitted(f, id)
  expect(await messageLog(f)).toEqual([])
})
it.concurrent('lands two submissions in order onto a moved target and reports both', async () => {
  const f = await lander({ checks: ['test -f base.txt'] })
  const first = await f.create()
  const second = await f.create()
  await f.service.ready(first, context)
  await f.service.ready(second, context)
  const one = (await f.service.get(first, context))!
  const two = (await f.service.get(second, context))!
  await commit(one.path, 'one.txt')
  await commit(two.path, 'two.txt')
  await commit(f.projectRoot, 'moved.txt')
  const submittedFirst = await f.call(first, 'workspace', { action: 'submit', divergence: 'None' })
  expect(JSON.stringify(submittedFirst)).toContain('position')
  await f.service.submit(second, 'None', context)
  const [reportOne] = await submitted(f, first)
  const [reportTwo] = await submitted(f, second)
  expect(reportOne).toContain('landed as')
  expect(reportOne).toContain('one.txt')
  expect(reportOne).toContain('Not pushed.')
  expect(reportTwo).toContain('two.txt')
  expect(await git(f.projectRoot, 'log', '--first-parent', '--format=%s', '-3')).toMatch(
    new RegExp(
      `^Merge .* from #${second} into main\nMerge .* from #${first} into main\nmoved.txt$`,
    ),
  )
  expect(
    await git(
      f.projectRoot,
      'log',
      '-1',
      '--format=%(trailers:key=Ultimate-Conversation,valueonly)',
    ),
  ).toBe(String(second))
  expect(await git(f.projectRoot, 'status', '--porcelain')).toBe('')
  for (const name of ['one.txt', 'two.txt', 'moved.txt'])
    expect(await readFile(join(f.projectRoot, name), 'utf8')).toBe(name)
  expect((await f.service.get(second, context))!.landed).toBe(
    await git(f.projectRoot, 'rev-parse', 'HEAD'),
  )
  // Both submissions logged into one lander conversation, each ending with its landed outcome.
  const { id, metadata, cwd, kinds, log } = await landerLog(f)
  expect(metadata).toEqual({ title: '@lander', label: 'lander' })
  // The lander the submission created is standing at once: concluding it is refused.
  await expect(
    f.opened.harness.commit((tx) => concludeIn(f.host, tx, [id], 'user'), context),
  ).rejects.toThrow(`#${id} is a standing agent`)
  expect(cwd).toMatch(/\/lander\/[0-9a-f]{12}$/)
  expect(kinds.every((kind) => kind === 'ultimate.lander')).toBe(true)
  expect(reportOne).toContain(`lander conversation #${id}`)
  const [submissionOne, submissionTwo] = [...new Set(log.map((line) => line.submission))]
  expect(reportOne).toContain(`Submission ${submissionOne} (#${first}, `)
  expect(reportTwo).toContain(`Submission ${submissionTwo} (#${second}, `)
  const firstLog = log.filter((line) => line.submission === submissionOne)
  expect(firstLog.map((line) => line.step ?? line.outcome)).toEqual([
    'queued',
    'started',
    'preparing',
    'merging',
    'setting up',
    'checking: test -f base.txt',
    'checked: test -f base.txt',
    'fast-forwarding',
    'landed',
  ])
  expect(firstLog[5].runs).toBe('test -f base.txt')
  expect(firstLog[6].check).toEqual({ command: 'test -f base.txt', result: 'passed' })
  const landedOne = firstLog.at(-1)!
  expect(landedOne).toMatchObject({ conversationId: first, outcome: 'landed' })
  expect(landedOne.commits).toEqual([
    expect.stringContaining(`from #${first} into main`),
    expect.stringContaining('one.txt'),
  ])
  expect(landedOne.paths).toContain('one.txt')
  expect(landedOne.pushed).toBeUndefined()
  expect(log.filter((line) => line.submission === submissionTwo).at(-1)).toMatchObject({
    conversationId: second,
    outcome: 'landed',
    sha: await git(f.projectRoot, 'rev-parse', 'HEAD'),
  })
  const index = (await f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
  expect(index.results[submissionTwo]).toMatchObject({ outcome: 'landed' })
  // Lineage is disabled in this fixture: landings leave no root note.
  expect(await rootNotes(f)).toHaveLength(0)
})
it.concurrent('runs a check group concurrently and records each summary', async () => {
  const f = await fixture()
  /** Both checks must start before either gate is released; serial execution cannot pass. */
  const meet = (name: string) =>
    `mkfifo '${join(f.directory, name)}.gate'; touch '${join(f.directory, name)}'; read release < '${join(f.directory, name)}.gate'; printf 'log\\n\\033[32m${name} met\\033[0m\\n\\n'`
  const group = [meet('one'), meet('two')]
  f.host.projectSettings = async () => ({ lander: { checks: ['true', group] } })
  const id = await f.create()
  await f.service.ready(id, context)
  await commit((await f.service.get(id, context))!.path)
  await f.service.submit(id, 'None', context)
  await until(async () => {
    const started = await Promise.all(
      ['one', 'two'].map((name) =>
        access(join(f.directory, name)).then(
          () => true,
          () => false,
        ),
      ),
    )
    return started.every(Boolean)
  })
  await Promise.all(
    ['one', 'two'].map((name) => writeFile(join(f.directory, name) + '.gate', 'ready\n')),
  )
  const [report] = await submitted(f, id)
  expect(report).toContain('landed as')
  expect(report).not.toContain('Flaky')
  const checks = (await landerLog(f)).log.flatMap((line) => (line.check ? [line.check] : []))
  expect(checks[0]).toEqual({ command: 'true', result: 'passed' })
  // ANSI stripped, trailing blank lines skipped.
  expect(checks.slice(1)).toEqual(
    expect.arrayContaining(
      ['one met', 'two met'].map((summary) =>
        expect.objectContaining({ result: 'passed', summary }),
      ),
    ),
  )
  expect(checks).toHaveLength(3)
})
it.concurrent('reruns only the failing command of a group, reports its output twice failed, and lands a flaky one', async () => {
  const f = await lander({
    checks: [['echo PASSING_SUMMARY', 'echo CHECK_OUTPUT_TAIL; test ! -f fail.txt']],
  })
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const head = await git(f.projectRoot, 'rev-parse', 'HEAD')
  await commit(workspace.path, 'fail.txt')
  await f.service.submit(id, 'None', context)
  const [report] = await submitted(f, id)
  expect(report).toContain('check failed twice')
  expect(report).toContain('CHECK_OUTPUT_TAIL')
  expect(await git(f.projectRoot, 'rev-parse', 'HEAD')).toBe(head)
  const failed = (await landerLog(f)).log
  expect(
    failed.filter((line) => line.step?.startsWith('rerunning:')).map((line) => line.step),
  ).toEqual(['rerunning: echo CHECK_OUTPUT_TAIL; test ! -f fail.txt'])
  expect(failed.filter((line) => line.check).map((line) => line.check)).toEqual(
    expect.arrayContaining([
      { command: 'echo PASSING_SUMMARY', result: 'passed', summary: 'PASSING_SUMMARY' },
      { command: 'echo CHECK_OUTPUT_TAIL; test ! -f fail.txt', result: 'failed' },
    ]),
  )
  expect(failed.at(-1)).toMatchObject({
    outcome: 'failed',
    reason: 'check failed twice: echo CHECK_OUTPUT_TAIL; test ! -f fail.txt',
    output: expect.stringContaining('CHECK_OUTPUT_TAIL'),
  })
  expect(failed.at(-1)!.sha).toBeUndefined()
  // A failed landing leaves no note in the root.
  expect(await rootNotes(f)).toHaveLength(0)
  const marker = join(f.directory, 'flaky')
  f.host.projectSettings = async () => ({
    lander: {
      checks: [
        [
          'true',
          `if [ -f '${marker}' ]; then echo ok; exit 0; fi; touch '${marker}'; echo FIRST_RUN_FAILED; exit 1`,
        ],
      ],
    },
  })
  await git(workspace.path, 'rm', '-q', 'fail.txt')
  await git(workspace.path, 'commit', '-qm', 'fix')
  await f.service.submit(id, 'None', context)
  const reports = await submitted(f, id)
  expect(reports.at(-1)).toContain('landed as')
  expect(reports.at(-1)).toMatch(/Flaky: if \[.* · exit 1\\n/)
  const flaky = (await landerLog(f)).log
  expect(flaky.findLast((line) => line.check)!.check).toMatchObject({
    result: 'flaky',
    summary: 'ok',
  })
  // The run that failed keeps its output in the log, so the flake can be diagnosed later.
  expect(flaky.findLast((line) => line.check?.result === 'failed')).toMatchObject({
    output: expect.stringContaining('FIRST_RUN_FAILED'),
  })
  expect(flaky.at(-1)).toMatchObject({
    outcome: 'landed',
    flaky: [expect.stringMatching(/^if \[.* · exit 1$/)],
  })
  // Every run is one event, reruns included: the failing submission's, then the flaky one's.
  const checks = await f.host.eventLog.recent({ events: [CheckRan], limit: 20 })
  const runs = (submission: string) =>
    checks
      .filter((event) => event.data.submission === submission)
      .map((event) => `${event.data.command.split(' ', 2).join(' ')} ${event.data.result}`)
      .toSorted()
  const submissions = [...new Set(checks.map((event) => event.data.submission))]
  expect(submissions).toHaveLength(2)
  expect(runs(submissions[1])).toEqual([
    'echo CHECK_OUTPUT_TAIL; failed',
    'echo CHECK_OUTPUT_TAIL; failed',
    'echo PASSING_SUMMARY passed',
  ])
  expect(runs(submissions[0])).toEqual(['if [ failed', 'if [ flaky', 'true passed'])
  for (const event of checks) expect(event.data.ms).toEqual(expect.any(Number))
})
it.concurrent('fast-forwards the worktree that has the target checked out, past unrelated dirty files but not over overlapping ones', async () => {
  const f = await lander({})
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  // The target lives in another worktree than the project checkout.
  await git(f.projectRoot, 'switch', '-q', '-c', 'other')
  const elsewhere = join(f.directory, 'elsewhere')
  await git(f.projectRoot, 'worktree', 'add', '-q', elsewhere, 'main')
  await writeFile(join(elsewhere, 'unrelated.txt'), 'dirty')
  const tip = await commit(workspace.path)
  await f.service.submit(id, 'None', context)
  expect((await submitted(f, id))[0]).toContain('landed as')
  expect(await git(elsewhere, 'rev-parse', 'HEAD')).toBe(tip)
  expect(await readFile(join(elsewhere, 'change.txt'), 'utf8')).toBe('change.txt')
  expect(await readFile(join(elsewhere, 'unrelated.txt'), 'utf8')).toBe('dirty')
  expect(await git(f.projectRoot, 'status', '--porcelain')).toBe('')
  await writeFile(join(elsewhere, 'overlap.txt'), 'dirty')
  await commit(workspace.path, 'overlap.txt')
  await f.service.submit(id, 'None', context)
  const reports = await submitted(f, id)
  expect(reports.at(-1)).toContain('refused the fast-forward')
  expect(reports.at(-1)).toContain('overlap.txt')
  expect(await git(elsewhere, 'rev-parse', 'HEAD')).toBe(tip)
})
it.concurrent('counts checkouts by state, commits and uncommitted changes, and measures their disk once a minute', async () => {
  const f = await fixture()
  const landed = await f.create()
  const ahead = await f.create()
  const dirty = await f.create()
  const removed = await f.create()
  for (const id of [landed, ahead, dirty, removed]) await f.service.ready(id, context)
  await commit((await f.service.get(landed, context))!.path)
  await f.service.land(landed, context)
  await commit((await f.service.get(ahead, context))!.path, 'ahead.txt')
  await writeFile(join((await f.service.get(dirty, context))!.path, 'dirty.txt'), 'dirty')
  await f.service.discard(removed, context)
  const stats = await actions.stats({}, { host: f.host } as ActionContext)
  expect(stats).toEqual({
    total: 4,
    ready: 3,
    preparing: 0,
    failed: 0,
    removed: 1,
    landed: 1,
    ahead: 1,
    fresh: 1,
    dirty: 1,
  })
  const disk = await actions.disk({}, { host: f.host } as ActionContext)
  expect(disk.bytes).toBeGreaterThan(0)
  expect(await actions.disk({}, { host: f.host } as ActionContext)).toBe(disk)
  // Counting never removes anything.
  expect((await f.service.get(landed, context))!.state).toBe('ready')
})
it.concurrent('kills the whole process group of a running check when the lander is aborted', async () => {
  const f = await fixture()
  const pidFile = join(f.directory, 'child.pid')
  f.host.projectSettings = async () => ({
    // An indefinitely blocked child lets the test observe process-group cancellation, not elapsed time.
    lander: { checks: [`tail -f /dev/null & echo $! > '${pidFile}'; wait`] },
  })
  const id = await f.create()
  await f.service.ready(id, context)
  await commit((await f.service.get(id, context))!.path)
  await f.service.submit(id, 'None', context)
  await until(() =>
    readFile(pidFile, 'utf8').then(
      (text) => text.trim() !== '',
      () => false,
    ),
  )
  const pid = Number(await readFile(pidFile, 'utf8'))
  expect(() => process.kill(pid, 0)).not.toThrow()
  const index = (await f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context))!
  await f.opened.harness.abortTask(Object.values(index.landers)[0], context)
  await until(() => {
    try {
      process.kill(pid, 0)
      return false
    } catch {
      return true
    }
  }, 5000)
})
it.concurrent('runs worktree setup on the merged revision before the checks', async () => {
  const f = await fixture()
  await writeFile(join(f.projectRoot, '.gitignore'), 'have.txt\n')
  await writeFile(join(f.projectRoot, 'want.txt'), 'one')
  await git(f.projectRoot, 'add', '.')
  await git(f.projectRoot, 'commit', '-qm', 'setup inputs')
  f.host.projectSettings = async () => ({
    isolates: { worktree: { setup: ['cp want.txt have.txt'] } },
    lander: { checks: ['cmp want.txt have.txt'] },
  })
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  // The check passes only when setup copies the merged want.txt, not the target's.
  await writeFile(join(workspace.path, 'want.txt'), 'two')
  await git(workspace.path, 'commit', '-qam', 'needs setup')
  await f.service.submit(id, 'None', context)
  const [report] = await submitted(f, id)
  expect(report).toContain('landed as')
  expect(report).not.toContain('Flaky')
})
async function withRemote() {
  const paths = await repository()
  const bare = join(paths.directory, 'remote.git')
  await git(paths.directory, 'init', '-q', '--bare', '-b', 'main', bare)
  await git(paths.projectRoot, 'remote', 'add', 'origin', bare)
  await git(paths.projectRoot, 'push', '-q', 'origin', 'main')
  return { paths, bare }
}
/** Hold the lander's pushes from the project checkout with a pre-push hook until `release`. */
async function holdPush(f: Awaited<ReturnType<typeof fixture>>) {
  const started = join(f.directory, 'push-started')
  const gate = join(f.directory, 'push-gate')
  await writeFile(
    join(f.projectRoot, '.git/hooks/pre-push'),
    `#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' "$@" > '${started}'\nwhile [ ! -f '${gate}' ]; do sleep 0.02; done\n`,
    { mode: 0o755 },
  )
  return {
    started: () =>
      until(() =>
        access(started).then(
          () => true,
          () => false,
        ),
      ),
    arguments: () => readFile(started, 'utf8'),
    release: () => writeFile(gate, ''),
  }
}
const workspaceIndex = (f: Awaited<ReturnType<typeof fixture>>) =>
  f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context)

async function abortLanding(f: Awaited<ReturnType<typeof fixture>>) {
  const task = Object.values((await workspaceIndex(f))!.landers)[0]
  await f.opened.harness.abortTask(task, context)
  await until(
    async () =>
      (await f.opened.harness.commit((tx) => tx.task(task), context))?.state.status === 'terminal',
  )
}

it.concurrent('resumes a checked landing interrupted during push without checking it again', async () => {
  const { paths, bare } = await withRemote()
  const f = await lander({ push: 'origin', checks: ['true'] }, paths, true)
  const id = await f.create()
  await f.service.ready(id, context)
  const base = await git(f.projectRoot, 'rev-parse', 'main')
  const tip = await commit((await f.service.get(id, context))!.path, 'landed.txt')
  const push = await holdPush(f)
  const { id: submission } = await f.service.submit(id, 'None', context)
  try {
    await push.started()
    expect(await push.arguments()).toBe(`origin\n${bare}\n`)
    expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(base)
    await abortLanding(f)
  } finally {
    await push.release()
  }
  await f.reopen()
  expect(await submitted(f, id)).toEqual([expect.stringContaining('Pushed to origin/main.')])
  expect(await git(bare, 'rev-parse', 'main')).toBe(tip)
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(tip)
  const result = (await workspaceIndex(f))!.results[submission]
  expect(result.steps.filter((row) => row.step === 'checking: true')).toHaveLength(1)
  expect(await messageLog(f)).toEqual([])
})

async function interruptLegacyCheck(
  f: Awaited<ReturnType<typeof fixture>>,
  id: ConversationId,
  integrated: string,
  recorded: 'step' | 'log' | undefined,
  next?: ConversationId,
) {
  const base = await git(f.projectRoot, 'rev-parse', 'main')
  const held = heldCheck(f)
  f.host.projectSettings = async () => ({ lander: { checks: [held.command] } })
  const { id: submission } = await f.service.submit(id, 'None', context)
  try {
    await held.started()
    if (next !== undefined) await f.service.submit(next, 'None', context)
    await abortLanding(f)
  } finally {
    await held.release()
  }
  await f.opened.harness.commit(async (tx) => {
    const saved = (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue[0]
    saved.checked = { base, from: base, integrated, flaky: ['legacy check'] }
    if (recorded === 'step') saved.step = 'pushing to origin'
    if (recorded === 'log') saved.steps.push({ step: 'pushing to origin', at: Date.now() })
  }, context)
  return submission
}

it.concurrent.each([false, true])(
  'recovers the exact legacy checked commit (already pushed=%s)',
  async (published) => {
    const { paths, bare } = await withRemote()
    const f = await lander({}, paths)
    const id = await f.create()
    await f.service.ready(id, context)
    const base = await git(f.projectRoot, 'rev-parse', 'main')
    const tip = await commit((await f.service.get(id, context))!.path, 'legacy.txt')
    const integrated = await git(
      f.projectRoot,
      'commit-tree',
      `${tip}^{tree}`,
      '-p',
      base,
      '-m',
      'checked',
    )
    const submission = await interruptLegacyCheck(f, id, integrated, published ? 'step' : 'log')
    let local = integrated
    if (published) {
      await git(f.projectRoot, 'push', '-q', 'origin', `${integrated}:refs/heads/main`)
      local = await commit(f.projectRoot, 'later.txt')
      await writeFile(join(bare, 'hooks/pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    }
    f.host.projectSettings = async () => ({ lander: { push: 'origin', checks: ['false'] } })
    await f.reopen()
    expect(await submitted(f, id)).toEqual([expect.stringContaining('Pushed to origin/main.')])
    const result = (await workspaceIndex(f))!.results[submission]
    expect(result).toMatchObject({ outcome: 'landed', sha: integrated, flaky: ['legacy check'] })
    expect(result.local).toBe(published ? false : undefined)
    expect(result.steps.filter((row) => row.step === 'pushing to origin')).toHaveLength(
      published ? 0 : 2,
    )
    expect(await git(bare, 'rev-parse', 'main')).toBe(integrated)
    expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(local)
  },
)

it.concurrent.each([true, false])(
  'fails the legacy entry and advances the queue when the configured remote differs or is unknown (recorded=%s)',
  async (recorded) => {
    const { paths, bare } = await withRemote()
    const f = await lander({}, paths)
    const id = await f.create()
    const next = await f.create()
    await f.service.ready(id, context)
    await f.service.ready(next, context)
    const tip = await commit((await f.service.get(id, context))!.path, 'legacy.txt')
    const nextTip = await commit((await f.service.get(next, context))!.path, 'next.txt')
    const submission = await interruptLegacyCheck(f, id, tip, recorded ? 'log' : undefined, next)
    const replacement = join(f.directory, 'replacement.git')
    await git(f.directory, 'clone', '-q', '--bare', bare, replacement)
    await git(f.projectRoot, 'remote', 'add', 'replacement', replacement)
    await git(f.projectRoot, 'push', '-q', 'origin', `${tip}:refs/heads/main`)
    f.host.projectSettings = async () => ({ lander: { push: 'replacement' } })
    await f.reopen()
    const reason = recorded
      ? 'recorded a push to origin, but lander.push is replacement'
      : 'no recorded push remote'
    expect(await submitted(f, id)).toEqual([expect.stringContaining(reason)])
    expect((await workspaceIndex(f))!.results[submission].outcome).toBe('failed')
    expect(await submitted(f, next)).toEqual([
      expect.stringContaining('Pushed to replacement/main.'),
    ])
    expect(await git(bare, 'rev-parse', 'main')).toBe(tip)
    expect(await git(replacement, 'rev-parse', 'main')).toBe(nextTip)
  },
)

it.concurrent.each([false, true])(
  'reports a completed legacy landing at its recorded destination (local refusal=%s)',
  async (localRefused) => {
    const { paths, bare } = await withRemote()
    const f = await lander({}, paths)
    const id = await f.create()
    await f.service.ready(id, context)
    const base = await git(f.projectRoot, 'rev-parse', 'main')
    const tip = await commit((await f.service.get(id, context))!.path, 'legacy.txt')
    const held = heldCheck(f)
    f.host.projectSettings = async () => ({ lander: { checks: [held.command] } })
    const { id: submission } = await f.service.submit(id, 'None', context)
    try {
      await held.started()
      await abortLanding(f)
    } finally {
      await held.release()
    }
    const replacement = join(f.directory, 'replacement.git')
    await git(f.directory, 'clone', '-q', '--bare', bare, replacement)
    await git(f.projectRoot, 'push', '-q', 'origin', `${tip}:refs/heads/main`)
    await git(f.projectRoot, 'remote', 'add', 'replacement', replacement)
    if (!localRefused) await git(f.projectRoot, 'merge', '-q', '--ff-only', tip)
    const reason = localRefused ? 'Local main was not fast-forwarded: the target moved.' : undefined
    await f.opened.harness.commit(async (tx) => {
      const saved = (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue[0]
      saved.checked = { base, from: base, integrated: tip, flaky: [] }
      saved.landed = {
        sha: tip,
        base,
        commits: [`${tip.slice(0, 7)} legacy.txt`],
        paths: ['legacy.txt'],
        flaky: [],
        pushed: 'origin/main',
        ...(reason ? { reason } : {}),
      }
    }, context)
    f.host.projectSettings = async () => ({ lander: { push: 'replacement' } })
    await f.reopen()
    const [report] = await submitted(f, id)
    expect(report).toContain('Pushed to origin/main.')
    expect(report.includes('Local main was not fast-forwarded')).toBe(localRefused)
    const result = (await workspaceIndex(f))!.results[submission]
    expect(result).toMatchObject({
      outcome: 'landed',
      sha: tip,
      pushed: 'origin/main',
    })
    expect(result.local).toBe(localRefused ? false : undefined)
    expect(result.hint).toBe(reason)
    expect(await git(replacement, 'rev-parse', 'main')).toBe(base)
  },
)

it.concurrent.each([false, true])(
  'reports a landing recorded before an upgrade (offline=%s)',
  async (offline) => {
    const { paths, bare } = await withRemote()
    const f = await lander({}, paths)
    const id = await f.create()
    await f.service.ready(id, context)
    const held = heldCheck(f)
    f.host.projectSettings = async () => ({ lander: { checks: [held.command] } })
    const base = await git(f.projectRoot, 'rev-parse', 'main')
    const tip = await commit((await f.service.get(id, context))!.path, 'legacy.txt')
    const { id: submission } = await f.service.submit(id, 'None', context)
    try {
      await held.started()
      await abortLanding(f)
    } finally {
      await held.release()
    }
    await git(f.projectRoot, 'merge', '-q', '--ff-only', tip)
    await commit(f.projectRoot, 'later.txt')
    await f.opened.harness.commit(async (tx) => {
      const saved = (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue[0]
      saved.landed = {
        sha: tip,
        base,
        commits: [`${tip.slice(0, 7)} legacy.txt`],
        paths: ['legacy.txt'],
        flaky: [],
      }
    }, context)
    if (offline) await rename(bare, `${bare}.offline`)
    f.host.projectSettings = async () => ({ lander: { push: 'origin', checks: ['false'] } })
    await f.reopen()
    const report = offline ? 'Could not confirm it on origin/main.' : 'Pushed to origin/main.'
    expect(await submitted(f, id)).toEqual([expect.stringContaining(report)])
    expect((await workspaceIndex(f))!.results[submission]).toMatchObject({
      outcome: 'landed',
      sha: tip,
    })
    expect(await git(offline ? `${bare}.offline` : bare, 'rev-parse', 'main')).toBe(
      offline ? base : tip,
    )
  },
)

it.concurrent.each(['replacement', ''])(
  'checks the saved push remote of a legacy local landing (push=%s)',
  async (push) => {
    const { paths, bare } = await withRemote()
    const f = await lander({}, paths)
    const id = await f.create()
    await f.service.ready(id, context)
    const base = await git(bare, 'rev-parse', 'main')
    const tip = await commit((await f.service.get(id, context))!.path, 'legacy.txt')
    const submission = await interruptLegacyCheck(f, id, tip, 'log')
    await git(f.projectRoot, 'merge', '-q', '--ff-only', tip)
    await f.opened.harness.commit(async (tx) => {
      const saved = (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue[0]
      saved.landed = { base, sha: tip, commits: [], paths: ['legacy.txt'], flaky: [] }
      delete saved.checked
    }, context)
    await git(f.projectRoot, 'remote', 'add', 'replacement', bare)
    f.host.projectSettings = async () => ({ lander: { push } })
    await f.reopen()
    expect(await submitted(f, id)).toEqual([
      expect.stringContaining(
        push ? 'recorded a push to origin, but lander.push is replacement' : 'Not pushed.',
      ),
    ])
    expect((await workspaceIndex(f))!.results[submission].outcome).toBe(push ? 'failed' : 'landed')
    expect(await git(bare, 'rev-parse', 'main')).toBe(base)
  },
)

it.concurrent('recovers a legacy local fast-forward saved only as a checked integration', async () => {
  const f = await lander({})
  const id = await f.create()
  await f.service.ready(id, context)
  const tip = await commit((await f.service.get(id, context))!.path, 'legacy.txt')
  const submission = await interruptLegacyCheck(f, id, tip, undefined)
  await git(f.projectRoot, 'merge', '-q', '--ff-only', tip)
  const later = await commit(f.projectRoot, 'later.txt')
  f.host.projectSettings = async () => ({ lander: { checks: ['false'] } })
  await f.reopen()
  expect(await submitted(f, id)).toEqual([expect.stringContaining('Not pushed.')])
  expect((await workspaceIndex(f))!.results[submission]).toMatchObject({
    outcome: 'landed',
    sha: tip,
    flaky: ['legacy check'],
  })
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(later)
})

it.concurrent('advances the queue after a resumed local fast-forward is refused', async () => {
  const f = await lander({})
  const id = await f.create()
  const next = await f.create()
  await f.service.ready(id, context)
  await f.service.ready(next, context)
  const base = await git(f.projectRoot, 'rev-parse', 'main')
  const path = (await f.service.get(id, context))!.path
  await writeFile(join(path, 'base.txt'), 'submitted change')
  const tip = await commit(path)
  const nextTip = await commit((await f.service.get(next, context))!.path, 'unrelated.txt')
  const held = heldCheck(f)
  f.host.projectSettings = async () => ({ lander: { checks: [held.command] } })
  const first = await f.service.submit(id, 'None', context)
  let second: typeof first
  try {
    await held.started()
    second = await f.service.submit(next, 'None', context)
    await abortLanding(f)
  } finally {
    await held.release()
  }
  await f.opened.harness.commit(async (tx) => {
    const saved = (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).queue[0]
    saved.checked = { landing: { sha: tip, base, commits: [], paths: ['base.txt'], flaky: [] } }
  }, context)
  await writeFile(join(f.projectRoot, 'base.txt'), 'local edit')
  f.host.projectSettings = async () => ({})
  await f.reopen()
  expect(await submitted(f, id)).toEqual([expect.stringContaining('refused the fast-forward')])
  const { results } = (await workspaceIndex(f))!
  expect(results[first.id].outcome).toBe('failed')
  expect(results[second.id].outcome).toBe('landed')
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(nextTip)
  expect(await readFile(join(f.projectRoot, 'base.txt'), 'utf8')).toBe('local edit')
})

it.concurrent('leaves local main unchanged when a racing push requires a conflicting integration', async () => {
  const { paths, bare } = await withRemote()
  const f = await lander({ push: 'origin' }, paths)
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const base = await git(f.projectRoot, 'rev-parse', 'main')
  await writeFile(join(workspace.path, 'base.txt'), 'workspace')
  await commit(workspace.path)
  const push = await holdPush(f)
  await f.service.submit(id, 'None', context)
  let moved: string
  try {
    await push.started()
    const other = await remoteWriter(f.directory, bare)
    await writeFile(join(other, 'base.txt'), 'remote')
    moved = await commit(other, 'remote.txt')
    await git(other, 'push', '-q', 'origin', 'main')
  } finally {
    await push.release()
  }
  const [report] = await submitted(f, id)
  expect(report).toContain('was not landed: it conflicts with main in:')
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(base)
  expect(await git(bare, 'rev-parse', 'main')).toBe(moved)
})

async function remoteWriter(directory: string, bare: string) {
  const other = join(directory, 'other')
  await git(directory, 'clone', '-q', bare, other)
  await git(other, 'config', 'user.email', 'test@example.com')
  await git(other, 'config', 'user.name', 'Test')
  return other
}

it.concurrent.each(['local', 'remote'])(
  'rebases onto an advanced %s main and releases the workspace',
  async (advanced) => {
    const { paths, bare } = await withRemote()
    await git(paths.projectRoot, 'remote', 'set-url', 'origin', '../remote.git')
    const checks = join(paths.directory, 'checks')
    const f = await lander(
      { rebase: true, push: 'origin', checks: [`echo "$ULTIMATE_LANDER_BASE" >> '${checks}'`] },
      paths,
    )
    const id = await f.create()
    await f.service.ready(id, context)
    const workspace = (await f.service.get(id, context))!
    const original = await commit(workspace.path, 'submitted.txt')
    const other = advanced === 'local' ? f.projectRoot : await remoteWriter(f.directory, bare)
    const moved = await commit(other, 'meanwhile.txt')
    if (advanced === 'remote') {
      await git(other, 'tag', 'main', `${moved}^`)
      await git(other, 'push', '-q', 'origin', 'refs/heads/main', 'refs/tags/main')
    }
    await f.service.submit(id, 'None', context)
    expect(await submitted(f, id)).toEqual([expect.stringContaining('Pushed to origin/main.')])
    const landed = await git(f.projectRoot, 'rev-parse', 'main')
    expect(landed).not.toBe(original)
    expect(await git(bare, 'rev-parse', 'refs/heads/main')).toBe(landed)
    expect(await git(f.projectRoot, 'rev-parse', 'refs/remotes/origin/main')).toBe(landed)
    expect(await git(f.projectRoot, 'rev-list', '--parents', '-1', landed)).toBe(
      `${landed} ${moved}`,
    )
    expect(await readFile(checks, 'utf8')).toBe(`${moved}\n`)
    expect(await f.service.pending([id], context)).toEqual([])
    expect(await f.service.release([id], context)).toEqual([])
    expect(await git(f.projectRoot, 'branch', '--list', workspace.branch)).toBe('')
  },
)

it.concurrent('replays a first submission after main reverts an equivalent patch', async () => {
  const f = await lander({ rebase: true })
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await writeFile(join(workspace.path, 'base.txt'), 'updated')
  await git(workspace.path, 'commit', '-qam', 'submitted patch')
  await writeFile(join(f.projectRoot, 'base.txt'), 'updated')
  await git(f.projectRoot, 'commit', '-qam', 'equivalent patch on main')
  await git(f.projectRoot, 'revert', '--no-edit', 'HEAD')
  await f.service.submit(id, 'None', context)
  expect(await submitted(f, id)).toEqual([expect.stringContaining('landed as')])
  expect(await readFile(join(f.projectRoot, 'base.txt'), 'utf8')).toBe('updated')
  expect(await f.service.pending([id], context)).toEqual([])
  expect((await f.service.info(id, context))?.ahead).toBe(0)

  await commit(workspace.path, 'next.txt')
  expect(await f.service.pending([id], context)).toEqual([{ id, uncommitted: 0, unlanded: 1 }])
  await f.service.submit(id, 'None', context)
  expect(await submitted(f, id)).toHaveLength(2)
  expect(await readFile(join(f.projectRoot, 'base.txt'), 'utf8')).toBe('updated')
  expect(await readFile(join(f.projectRoot, 'next.txt'), 'utf8')).toBe('next.txt')
})

it.concurrent('keeps a file that both tips add when the workspace removes and adds it again', async () => {
  const f = await lander({ rebase: true })
  const id = await f.create()
  await f.service.ready(id, context)
  const { path } = (await f.service.get(id, context))!
  await commit(path, 'x')
  await git(path, 'rm', 'x')
  await git(path, 'commit', '-qm', 'remove x')
  await commit(path, 'x')
  await writeFile(join(f.projectRoot, 'x'), 'x')
  await git(f.projectRoot, 'add', 'x')
  await git(f.projectRoot, 'commit', '-qm', 'independently add x')
  const base = await git(f.projectRoot, 'rev-parse', 'main')
  await f.service.submit(id, 'None', context)
  expect(await submitted(f, id)).toEqual([expect.stringContaining('landed as')])
  expect(await readFile(join(f.projectRoot, 'x'), 'utf8')).toBe('x')
  expect(await git(f.projectRoot, 'log', '--reverse', '--format=%s', `${base}..main`)).toBe(
    'remove x\nx',
  )
})

it.concurrent('refuses a fork from part of a previous landing and keeps its last submitted tip', async () => {
  const f = await lander({ rebase: true })
  const sourceFile = join(f.projectRoot, 'base.txt')
  await writeFile(sourceFile, 'top\nmiddle\nbottom\n')
  await git(f.projectRoot, 'commit', '-qam', 'three lines')
  const id = await f.create()
  await f.service.ready(id, context)
  const { path } = (await f.service.get(id, context))!
  const a = await commit(path, 'a.txt')
  await writeFile(join(path, 'base.txt'), 'top\nmiddle\nb\n')
  await git(path, 'commit', '-qam', 'B')
  const b = await git(path, 'rev-parse', 'HEAD')
  const mainContent = 'main\nmiddle\nbottom\n'
  await writeFile(sourceFile, mainContent)
  await git(f.projectRoot, 'commit', '-qam', 'change context around B')
  await f.service.submit(id, 'None', context)
  expect(await submitted(f, id)).toEqual([expect.stringContaining('landed as')])
  await git(f.projectRoot, 'revert', '--no-edit', 'main')
  const reverted = await git(f.projectRoot, 'rev-parse', 'main')
  await git(path, 'reset', '--hard', a)
  await commit(path, 'c.txt')
  const { id: submission } = await f.service.submit(id, 'None', context)
  const reason = `This branch no longer builds on its last landing (${b.slice(0, 7)}). Rebase it onto main and submit again.`
  expect((await submitted(f, id)).at(-1)).toContain(reason)
  expect((await workspaceIndex(f))!.results[submission]).toMatchObject({
    outcome: 'failed',
    reason,
  })
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(reverted)

  await git(path, 'reset', '--hard', b)
  await commit(path, 'd.txt')
  await f.service.submit(id, 'None', context)
  expect((await submitted(f, id)).at(-1)).toContain('landed as')
  expect(await git(f.projectRoot, 'rev-parse', 'main^')).toBe(reverted)
  expect(await readFile(sourceFile, 'utf8')).toBe(mainContent)
  expect(await readFile(join(f.projectRoot, 'd.txt'), 'utf8')).toBe('d.txt')
})

it.concurrent('replays every commit after the last landing, including a shared commit main later reverted', async () => {
  const f = await lander({ rebase: true })
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await commit(workspace.path, 'first.txt')
  await f.service.submit(id, 'None', context)
  expect(await submitted(f, id)).toEqual([expect.stringContaining('landed as')])

  const shared = await commit(f.projectRoot, 'reverted.txt')
  await git(workspace.path, 'merge', '-q', '--ff-only', shared)
  await commit(workspace.path, 'second.txt')
  await git(f.projectRoot, 'revert', '--no-edit', shared)
  const reverted = await git(f.projectRoot, 'rev-parse', 'main')
  const { id: submission } = await f.service.submit(id, 'None', context)
  expect(await submitted(f, id)).toHaveLength(2)
  expect((await workspaceIndex(f))!.results[submission]).toMatchObject({
    outcome: 'landed',
    paths: ['reverted.txt', 'second.txt'],
  })
  expect(await git(f.projectRoot, 'rev-parse', 'main~2')).toBe(reverted)
  expect(await readFile(join(f.projectRoot, 'reverted.txt'), 'utf8')).toBe('reverted.txt')
})

it.concurrent.each(['merge', 'diverged targets'])(
  'refuses rebase with %s and leaves the target unchanged',
  async (kind) => {
    const { paths, bare } = await withRemote()
    const f = await lander({ rebase: true, push: 'origin' }, paths)
    const id = await f.create()
    await f.service.ready(id, context)
    const workspace = (await f.service.get(id, context))!
    await commit(workspace.path, 'submitted.txt')
    let remote = await git(bare, 'rev-parse', 'main')
    let reason: string
    if (kind === 'merge') {
      await git(workspace.path, 'checkout', '-qb', 'side')
      await commit(workspace.path, 'side.txt')
      await git(workspace.path, 'checkout', '-q', workspace.branch)
      await git(workspace.path, 'merge', '-q', '--no-ff', 'side')
      reason = 'the submitted range contains a merge commit'
    } else {
      await commit(f.projectRoot, 'local.txt')
      const other = await remoteWriter(f.directory, bare)
      remote = await commit(other, 'remote.txt')
      await git(other, 'push', '-q', 'origin', 'main')
      reason = 'local main and origin/main have diverged'
    }
    const local = await git(f.projectRoot, 'rev-parse', 'main')
    await f.service.submit(id, 'None', context)
    expect(await submitted(f, id)).toEqual([expect.stringContaining(reason)])
    expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(local)
    expect(await git(bare, 'rev-parse', 'main')).toBe(remote)
  },
)

it.concurrent('records a successful push when local main moved during it', async () => {
  const { paths, bare } = await withRemote()
  const f = await lander({ rebase: true, push: 'origin' }, paths)
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const tip = await commit(workspace.path, 'submitted.txt')
  const push = await holdPush(f)
  await f.service.submit(id, 'None', context)
  let moved: string
  try {
    await push.started()
    moved = await commit(f.projectRoot, 'local.txt')
  } finally {
    await push.release()
  }
  expect(await submitted(f, id)).toEqual([
    expect.stringContaining('Local main was not fast-forwarded'),
  ])
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(moved)
  expect(await git(bare, 'rev-parse', 'main')).toBe(tip)
  expect(await f.host.eventLog.recent({ events: [SubmissionLanded] })).toMatchObject([
    { data: { sha: tip, pushed: 'origin/main', local: false } },
  ])
  expect(await f.service.release([id], context)).toEqual([])
  expect(await git(f.projectRoot, 'rev-parse', workspace.branch)).toBe(tip)
})

it.concurrent('steers a busy submitter with a rebase conflict and leaves both targets in place', async () => {
  const { paths, bare } = await withRemote()
  const f = await lander({ rebase: true, push: 'origin' }, paths)
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const base = await git(f.projectRoot, 'rev-parse', 'main')
  await writeFile(join(workspace.path, 'base.txt'), 'workspace')
  await commit(workspace.path)
  const other = await remoteWriter(f.directory, bare)
  await writeFile(join(other, 'base.txt'), 'remote')
  const moved = await commit(other, 'remote.txt')
  await git(other, 'push', '-q', 'origin', 'main')
  const busy = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  f.prepared.faux!.setResponses([
    async () => {
      busy.resolve()
      await finish.promise
      return fauxAssistantMessage('done')
    },
    () => fauxAssistantMessage('fixing the conflict'),
  ])
  const conversation = (await f.opened.harness.conversation(id, context))!
  await conversation.submit({ type: 'input', content: 'Hold this run' }, context)
  try {
    await busy.promise
    await f.service.submit(id, 'None', context)
    const inbox = () => f.opened.harness.snapshot(InboxDoc, id, context)
    await until(async () => Boolean((await inbox())?.items.length))
    expect((await inbox())?.items).toEqual([
      expect.objectContaining({ mode: 'steer', content: expect.stringContaining('base.txt') }),
    ])
  } finally {
    finish.resolve()
  }
  expect(await submitted(f, id)).toEqual([expect.stringContaining('it conflicts with main in:')])
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(base)
  expect(await git(bare, 'rev-parse', 'main')).toBe(moved)
})

it.concurrent('stops after two rejected pushes without advancing either target', async () => {
  const { paths, bare } = await withRemote()
  const runs = join(paths.directory, 'pushes')
  await writeFile(
    join(bare, 'hooks/pre-receive'),
    `#!/bin/sh\necho rejected >> '${runs}'\nexit 1\n`,
    { mode: 0o755 },
  )
  const f = await lander({ rebase: true, push: 'origin' }, paths)
  const id = await f.create()
  await f.service.ready(id, context)
  const base = await git(f.projectRoot, 'rev-parse', 'main')
  await commit((await f.service.get(id, context))!.path, 'submitted.txt')
  await f.service.submit(id, 'None', context)
  expect(await submitted(f, id)).toEqual([expect.stringContaining('origin/main rejected the push')])
  expect(await readFile(runs, 'utf8')).toBe('rejected\nrejected\n')
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(base)
  expect(await git(bare, 'rev-parse', 'main')).toBe(base)
})

it.concurrent.each([false, true])(
  'refuses a remote repointed after the initial fetch during checks (restart=%s)',
  async (restart) => {
    const { paths, bare } = await withRemote()
    const base = await git(bare, 'rev-parse', 'main')
    const replacement = `${bare} `
    await git(paths.directory, 'clone', '-q', '--bare', bare, replacement)
    const other = await remoteWriter(paths.directory, bare)
    const remoteTip = await commit(other, 'only-on-origin.txt')
    await git(other, 'push', '-q', 'origin', 'main')
    const f = await lander({}, paths)
    const id = await f.create()
    await f.service.ready(id, context)
    await commit((await f.service.get(id, context))!.path, 'submitted.txt')
    const held = heldCheck(f)
    f.host.projectSettings = async () => ({
      lander: { rebase: true, push: 'origin', checks: [held.command] },
    })
    const { id: submission } = await f.service.submit(id, 'None', context)
    try {
      await held.started()
      if (restart) await abortLanding(f)
      await git(f.projectRoot, 'remote', 'set-url', 'origin', replacement)
    } finally {
      await held.release()
    }
    if (restart) await f.reopen()
    expect(await submitted(f, id)).toEqual([
      expect.stringContaining('Push URLs for origin changed'),
    ])
    expect((await workspaceIndex(f))!.results[submission].outcome).toBe('failed')
    expect(await git(replacement, 'rev-parse', 'main')).toBe(base)
    expect(await git(bare, 'rev-parse', 'main')).toBe(remoteTip)
    expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(base)
  },
)

it.concurrent.each(['before push', 'during push', 'during a push that loses its acknowledgement'])(
  'fails the landing when the push URLs change %s',
  async (when) => {
    const { paths, bare: original } = await withRemote()
    const bare = join(paths.directory, 'remote=original.git')
    await rename(original, bare)
    await git(paths.projectRoot, 'remote', 'set-url', 'origin', bare)
    const replacement = join(paths.directory, 'replacement.git')
    await git(paths.directory, 'clone', '-q', '--bare', bare, replacement)
    if (when === 'during a push that loses its acknowledgement') {
      const wrapper = join(paths.directory, 'receive-pack')
      await writeFile(wrapper, '#!/bin/sh\ngit receive-pack "$@" || exit $?\nexit 1\n', {
        mode: 0o755,
      })
      await git(paths.projectRoot, 'config', 'remote.origin.receivepack', wrapper)
    }
    const f = await lander({ push: 'origin' }, paths)
    const id = await f.create()
    await f.service.ready(id, context)
    const base = await git(f.projectRoot, 'rev-parse', 'main')
    const tip = await commit((await f.service.get(id, context))!.path, 'submitted.txt')
    if (when !== 'before push')
      await writeFile(
        join(f.projectRoot, '.git/hooks/pre-push'),
        `#!/bin/sh\ngit remote set-url --push origin '${replacement}'\n`,
        { mode: 0o755 },
      )
    let changed = false
    const detach = onCommit(f.opened.harness, ({ changes }) => {
      if (changed || when !== 'before push') return
      for (const change of changes) {
        if (
          change.type !== 'document' ||
          change.kind !== 'change' ||
          change.record.kind !== Workspaces.definition.kind
        )
          continue
        const { checked } = (change.value as unknown as WorkspaceIndex).queue[0] ?? {}
        if (!checked || !('landing' in checked) || !checked.push) continue
        const options = { cwd: f.projectRoot }
        execFileSync('git', ['remote', 'set-url', '--push', 'origin', replacement], options)
        execFileSync('git', ['config', `url.${replacement}.insteadOf`, bare], options)
        changed = true
      }
    })
    try {
      const { id: submission } = await f.service.submit(id, 'None', context)
      expect(await submitted(f, id)).toEqual([
        expect.stringContaining('Push URLs for origin changed'),
      ])
      expect((await workspaceIndex(f))!.results[submission]).toMatchObject({ outcome: 'failed' })
      expect((await workspaceIndex(f))!.results[submission].pushed).toBeUndefined()
    } finally {
      detach()
    }
    expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(base)
    expect(await git(bare, 'rev-parse', 'main')).toBe(when === 'before push' ? base : tip)
    expect(await git(replacement, 'rev-parse', 'main')).toBe(base)
  },
)

it.concurrent('reuses the submission when a push loses its acknowledgement and the remote disappears', async () => {
  const { paths, bare } = await withRemote()
  const checks = join(paths.directory, 'checks')
  const f = await lander(
    { rebase: true, push: 'origin', checks: [`echo check >> '${checks}'`] },
    paths,
  )
  const offline = `${bare}.offline`
  const wrapper = join(f.directory, 'receive-pack')
  await writeFile(
    wrapper,
    `#!/bin/sh\ngit receive-pack "$@" || exit $?\nmv '${bare}' '${offline}' || exit $?\nexit 1\n`,
    { mode: 0o755 },
  )
  await git(f.projectRoot, 'config', 'remote.origin.receivepack', wrapper)
  const id = await f.create()
  await f.service.ready(id, context)
  const base = await git(f.projectRoot, 'rev-parse', 'main')
  const tip = await commit((await f.service.get(id, context))!.path, 'submitted.txt')
  const { id: submission } = await f.service.submit(id, 'None', context)
  const task = Object.values((await workspaceIndex(f))!.landers)[0]
  await until(
    async () =>
      (await f.opened.harness.commit((tx) => tx.task(task), context))?.state.status === 'terminal',
  )
  expect((await workspaceIndex(f))!.queue).toMatchObject([{ id: submission }])
  expect(f.notice).toHaveBeenCalledWith(expect.stringContaining('Could not confirm'))
  expect(await git(offline, 'rev-parse', 'main')).toBe(tip)
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(base)
  await rename(offline, bare)
  expect(await f.service.submit(id, 'None', context)).toMatchObject({ id: submission, position: 1 })
  expect(await submitted(f, id)).toEqual([expect.stringContaining('Pushed to origin/main.')])
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(tip)
  expect(await git(bare, 'rev-parse', 'main')).toBe(tip)
  expect(await readFile(checks, 'utf8')).toBe('check\n')
})

it.concurrent('finishes a partial push without reintegrating the submission', async () => {
  const { paths, bare } = await withRemote()
  const second = join(paths.directory, 'second.git')
  await git(paths.directory, 'clone', '-q', '--bare', bare, second)
  const hook = join(second, 'hooks/pre-receive')
  await writeFile(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  await git(paths.projectRoot, 'config', `url.${second}.insteadOf`, 'secondary:')
  await git(paths.projectRoot, 'config', `url.${bare}.insteadOf`, second)
  for (const url of [bare, 'secondary:'])
    await git(paths.projectRoot, 'config', '--add', 'remote.origin.pushurl', url)
  const f = await lander({ rebase: true, push: 'origin', checks: ['true'] }, paths)
  const id = await f.create()
  await f.service.ready(id, context)
  const base = await git(f.projectRoot, 'rev-parse', 'main')
  const tip = await commit((await f.service.get(id, context))!.path, 'submitted.txt')
  const { id: submission } = await f.service.submit(id, 'None', context)
  const task = Object.values((await workspaceIndex(f))!.landers)[0]
  await until(
    async () =>
      (await f.opened.harness.commit((tx) => tx.task(task), context))?.state.status === 'terminal',
  )
  expect(await git(bare, 'rev-parse', 'main')).toBe(tip)
  expect(await git(second, 'rev-parse', 'main')).toBe(base)
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(base)
  await unlink(hook)
  expect(await f.service.submit(id, 'None', context)).toMatchObject({ id: submission })
  expect(await submitted(f, id)).toEqual([expect.stringContaining('Pushed to origin/main.')])
  expect(await git(second, 'rev-parse', 'main')).toBe(tip)
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(tip)
  const result = (await workspaceIndex(f))!.results[submission]
  expect(result.steps.filter((row) => row.step === 'checking: true')).toHaveLength(1)
})
it.concurrent('resumes checks after a restart without rerunning passed ones and keeps flaky notes', async () => {
  const f = await fixture()
  const log = join(f.directory, 'runs')
  const marker = join(f.directory, 'failed-once')
  const gate = join(f.directory, 'rerun-gate')
  f.host.projectSettings = async () => ({
    lander: {
      checks: [
        `echo first >> '${log}'`,
        `echo second >> '${log}'; if [ ! -f '${marker}' ]; then touch '${marker}'; exit 1; fi; while [ ! -f '${gate}' ]; do sleep 0.05; done`,
      ],
    },
  })
  const id = await f.create()
  await f.service.ready(id, context)
  await commit((await f.service.get(id, context))!.path)
  await f.service.submit(id, 'None', context)
  const runs = () => readFile(log, 'utf8').catch(() => '')
  await until(async () => (await runs()) === 'first\nsecond\nsecond\n')
  const merged = await git(
    join(f.home, 'lander', (await readdir(join(f.home, 'lander')))[0]),
    'rev-parse',
    'HEAD',
  )
  await f.reopen()
  await writeFile(gate, '')
  const [report] = await submitted(f, id)
  expect(await runs()).toBe('first\nsecond\nsecond\nsecond\n')
  expect(report).toContain('landed as')
  expect(report).toMatch(/Flaky: echo second.* · exit 1\\n/)
  expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(merged)
})
it.concurrent('starts a lander for queued submissions left by a lander task that ended', async () => {
  const f = await lander({})
  const id = await f.create()
  await f.service.ready(id, context)
  await commit((await f.service.get(id, context))!.path, 'left.txt')
  // A held check keeps the first task landing; then it ends without draining its queue.
  const gate = join(f.directory, 'gate')
  f.host.projectSettings = async () => ({
    lander: { checks: [`while [ ! -f '${gate}' ]; do sleep 0.05; done`] },
  })
  await f.service.submit(id, 'None', context)
  const index = () => f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context)
  await until(async () => (await index())!.queue[0]?.state === 'landing')
  const first = Object.values((await index())!.landers)[0]
  await f.opened.harness.abortTask(first, context)
  await until(
    async () =>
      (await f.opened.harness.commit((tx) => tx.task(first), context))!.state.status === 'terminal',
  )
  expect((await index())!.queue).toMatchObject([{ state: 'queued' }])
  await writeFile(gate, '')
  await f.reopen()
  const second = Object.values((await index())!.landers)[0]
  expect(second).not.toBe(first)
  expect((await submitted(f, id))[0]).toContain('landed as')
  expect(await readFile(join(f.projectRoot, 'left.txt'), 'utf8')).toBe('left.txt')
  // Opening again with nothing queued starts nothing.
  await f.reopen()
  expect((await index())!.landers).toEqual({})
})

it.concurrent('starts an isolated branch of a tally whose first request sees its ready checkout', async () => {
  const f = await fixture()
  // Its prompt task delivers the first input.
  f.prepared.registry.install(lineage(f.host))
  await seedTally(f.opened.harness)
  const { id } = await startBranch(
    f.host,
    { from: ROOT_CONVERSATION_ID, prompt: 'ASK where am I?', isolated: true },
    context,
  )
  // The root is a tally that never runs, so it gets no checkout; its branch does.
  const conversation = (await f.opened.harness.conversation(id, context))!
  await until(async () => f.asked.length > 0)
  await conversation.waitForIdle(context)
  const workspace = (await f.service.get(id, context))!
  expect(workspace.state).toBe('ready')
  expect((await conversation.agent(context)).cwd).toBe(workspace.path)
  const [request] = f.asked
  expect(JSON.stringify(request.messages)).toContain(`Workspace: ${workspace.path}`)
  expect(await f.service.get(ROOT_CONVERSATION_ID, context)).toBeUndefined()
})

it.concurrent('refuses input to the model-free lander conversation', async () => {
  const f = await lander({})
  const { id } = await landerLog(f)
  const conversation = (await f.opened.harness.conversation(id, context))!
  await expect(
    conversation.submit({ type: 'input', content: 'What landed?' }, context),
  ).rejects.toThrow('The lander runs no model; its conversation is the landing log')
})
it.concurrent('gives the standing lander a checkout at the target tip before any submission', async () => {
  const f = await lander({})
  const { id, cwd } = await landerLog(f)
  expect(cwd).toMatch(/\/lander\/[0-9a-f]{12}$/)
  expect(await git(cwd!, 'rev-parse', 'HEAD')).toBe(await git(f.projectRoot, 'rev-parse', 'HEAD'))
  // Opening again keeps the checkout and updates an existing lander's old title.
  await writeFile(join(cwd!, 'kept.txt'), 'kept')
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Metadata, id)).title = 'Lander · main'
  }, context)
  await f.reopen()
  expect(await readFile(join(cwd!, 'kept.txt'), 'utf8')).toBe('kept')
  expect((await landerLog(f)).metadata).toEqual({ title: '@lander', label: 'lander' })
})

/** A check that marks `started` and waits for `gate`; both files live in the test directory. */
function heldCheck(f: Awaited<ReturnType<typeof fixture>>, then = 'true') {
  const started = join(f.directory, 'check-started')
  const gate = join(f.directory, 'check-gate')
  return {
    command: `touch '${started}'; while [ ! -f '${gate}' ]; do sleep 0.05; done; ${then}`,
    started: () =>
      until(() =>
        access(started).then(
          () => true,
          () => false,
        ),
      ),
    release: () => writeFile(gate, ''),
  }
}

it.concurrent('does not replay the reverted patch when reopening a preserved workspace', async () => {
  const { paths, bare } = await withRemote()
  const f = await fixture([], paths)
  const held = heldCheck(f)
  f.host.projectSettings = async () => ({
    lander: { rebase: true, push: 'origin', checks: [held.command] },
  })
  const id = await f.create()
  await f.service.ready(id, context)
  const { path, branch } = (await f.service.get(id, context))!
  const first = await commit(path, 'first.txt')
  await commit(f.projectRoot, 'meanwhile.txt')
  await f.service.submit(id, 'None', context)
  let second: string
  try {
    await held.started()
    second = await commit(path, 'second.txt')
  } finally {
    await held.release()
  }
  expect(await submitted(f, id)).toEqual([expect.stringContaining('Pushed to origin/main.')])
  expect(await git(f.projectRoot, 'rev-parse', 'main')).not.toBe(first)
  expect(await f.service.release([id], context)).toEqual([])
  await expect(access(path)).rejects.toThrow('ENOENT')
  expect(await git(f.projectRoot, 'rev-parse', branch)).toBe(second)

  await git(f.projectRoot, 'revert', '--no-edit', 'main')
  const reverted = await git(f.projectRoot, 'rev-parse', 'main')
  await f.service.ready(id, context)
  await f.service.submit(id, 'None', context)
  expect((await submitted(f, id)).at(-1)).toContain('Pushed to origin/main.')
  expect(await git(f.projectRoot, 'rev-parse', 'main^')).toBe(reverted)
  expect(await git(bare, 'rev-parse', 'main')).toBe(await git(f.projectRoot, 'rev-parse', 'main'))
  await expect(access(join(f.projectRoot, 'first.txt'))).rejects.toThrow('ENOENT')
  expect(await readFile(join(f.projectRoot, 'second.txt'), 'utf8')).toBe('second.txt')
})

it.concurrent('does not push a checked no-op landing past a local revert', async () => {
  const { paths, bare } = await withRemote()
  const f = await fixture([], paths)
  const id = await f.create()
  await f.service.ready(id, context)
  const { path } = (await f.service.get(id, context))!
  await commit(path, 'submitted.txt')
  const remote = await git(bare, 'rev-parse', 'main')
  await writeFile(join(f.projectRoot, 'submitted.txt'), 'submitted.txt')
  await git(f.projectRoot, 'add', 'submitted.txt')
  await git(f.projectRoot, 'commit', '-qm', 'equivalent patch on main')
  const local = await git(f.projectRoot, 'rev-parse', 'main')
  const held = heldCheck(f, `test "$(git rev-parse HEAD)" = '${local}'`)
  f.host.projectSettings = async () => ({
    lander: { rebase: true, push: 'origin', checks: [held.command] },
  })
  await f.service.submit(id, 'None', context)
  try {
    await held.started()
    await git(f.projectRoot, 'revert', '--no-edit', local)
  } finally {
    await held.release()
  }
  expect(await submitted(f, id)).toEqual([
    expect.stringContaining('main moved during checks; submit again'),
  ])
  expect(await git(f.projectRoot, 'rev-parse', 'main^')).toBe(local)
  expect(await git(bare, 'rev-parse', 'main')).toBe(remote)
})

it.concurrent('lands only the commit every check ran on, never one added to its checkout meanwhile', async () => {
  const f = await fixture()
  const held = heldCheck(f)
  f.host.projectSettings = async () => ({ lander: { checks: [held.command] } })
  const id = await f.create()
  await f.service.ready(id, context)
  await commit((await f.service.get(id, context))!.path, 'submitted.txt')
  const head = await git(f.projectRoot, 'rev-parse', 'HEAD')
  await f.service.submit(id, 'None', context)
  await held.started()
  // As a tool call started before the landing would: no hook stops it.
  await commit(join(f.home, 'lander', (await readdir(join(f.home, 'lander')))[0]), 'sneaked.txt')
  await held.release()
  const [report] = await submitted(f, id)
  expect(report).toContain('was not landed: the integration checkout changed during checks')
  expect(await git(f.projectRoot, 'rev-parse', 'HEAD')).toBe(head)
})

it.concurrent('reports a merge that fails without conflicts by its error, not as a conflict', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const tip = await commit((await f.service.get(id, context))!.path)
  const head = await git(f.projectRoot, 'rev-parse', 'HEAD')
  const merge = await holdGit(f.projectRoot, 'merge', true)
  await f.service.submit(id, 'None', context)
  await merge.started()
  await merge.release()
  const [report] = await submitted(f, id)
  expect(report).toContain(`was not landed: merging ${tip.slice(0, 7)} failed:`)
  expect(report).toContain('Ref update refused by the test hook')
  expect(report).not.toContain('conflicts')
  expect(await git(f.projectRoot, 'rev-parse', 'HEAD')).toBe(head)
})

it.concurrent('resumes a group after a restart without a third run of its twice-failed member', async () => {
  const f = await fixture()
  const runs = join(f.directory, 'runs')
  const held = heldCheck(f)
  const failing = `echo failing >> '${runs}'; echo FAILING_OUTPUT; exit 1`
  f.host.projectSettings = async () => ({ lander: { checks: [[failing, held.command]] } })
  const id = await f.create()
  await f.service.ready(id, context)
  await commit((await f.service.get(id, context))!.path)
  const head = await git(f.projectRoot, 'rev-parse', 'HEAD')
  const { id: submission } = await f.service.submit(id, 'None', context)
  const index = () => f.opened.harness.snapshot(Workspaces, ROOT_CONVERSATION_ID, context)
  const task = Object.values((await index())!.landers)[0]
  // The failing member's rerun outcome is stored while its sibling still runs.
  await until(async () => {
    const record = await f.opened.harness.commit((tx) => tx.task(task), context)
    return record?.memos?.[`check:${submission}:1:0.0:rerun`] !== undefined
  })
  await held.started()
  await f.reopen()
  await held.release()
  const [report] = await submitted(f, id)
  expect(await readFile(runs, 'utf8')).toBe('failing\nfailing\n')
  expect(report).toContain(`was not landed: check failed twice: ${failing}`)
  expect(report).toContain('FAILING_OUTPUT')
  expect((await index())!.results[submission]).toMatchObject({
    outcome: 'failed',
    output: expect.stringContaining('FAILING_OUTPUT'),
  })
  expect(await git(f.projectRoot, 'rev-parse', 'HEAD')).toBe(head)
})

it.concurrent('pending warns about branch commits; release keeps only dirty or detached work and input restores branch commits', async () => {
  const f = await fixture()
  const clean = await f.create()
  const dirty = await f.create()
  const ahead = await f.create()
  for (const id of [clean, dirty, ahead]) await f.service.ready(id, context)
  const cleanWorkspace = (await f.service.get(clean, context))!
  const dirtyWorkspace = (await f.service.get(dirty, context))!
  const aheadWorkspace = (await f.service.get(ahead, context))!
  await commit(cleanWorkspace.path)
  await f.service.land(clean, context)
  await writeFile(join(dirtyWorkspace.path, 'dirty.txt'), 'dirty')
  const aheadTip = await commit(aheadWorkspace.path, 'ahead.txt')
  const expected = [
    { id: dirty, uncommitted: 1, unlanded: 0 },
    { id: ahead, uncommitted: 0, unlanded: 1 },
  ]
  expect(
    await actions.pending({ ids: [clean, dirty, ahead] }, { host: f.host } as ActionContext),
  ).toEqual(expected)
  // An in-flight row's work: every ready worktree, the landed one with nothing left, an unknown id left out.
  expect(
    await actions.progress({ ids: [clean, dirty, ahead, 999] }, { host: f.host } as ActionContext),
  ).toEqual([{ id: clean, uncommitted: 0, unlanded: 0 }, ...expected])
  expect(await f.service.release([clean, dirty, ahead], context)).toEqual([expected[0]])
  await expect(access(cleanWorkspace.path)).rejects.toThrow('ENOENT')
  expect(await git(f.projectRoot, 'worktree', 'list', '--porcelain')).not.toContain(
    cleanWorkspace.path,
  )
  expect(await git(f.projectRoot, 'branch', '--list', cleanWorkspace.branch)).toBe('')
  expect((await f.service.get(clean, context))!.state).toBe('removed')
  expect(await readFile(join(dirtyWorkspace.path, 'dirty.txt'), 'utf8')).toBe('dirty')
  await expect(access(aheadWorkspace.path)).rejects.toThrow('ENOENT')
  expect((await f.service.get(ahead, context))!.state).toBe('removed')
  expect(await git(f.projectRoot, 'rev-parse', aheadWorkspace.branch)).toBe(aheadTip)
  expect(JSON.stringify(await f.call(ahead, 'bash', { command: 'git rev-parse HEAD' }))).toContain(
    aheadTip,
  )
  expect(await readFile(join(aheadWorkspace.path, 'ahead.txt'), 'utf8')).toBe('ahead.txt')
  await git(aheadWorkspace.path, 'checkout', '--detach')
  const detachedTip = await commit(aheadWorkspace.path, 'detached.txt')
  expect(await f.service.release([ahead], context)).toEqual([
    { id: ahead, uncommitted: 0, unlanded: 1 },
  ])
  expect((await f.service.get(ahead, context))!.state).toBe('ready')
  expect(await git(aheadWorkspace.path, 'rev-parse', 'HEAD')).toBe(detachedTip)
  expect(await git(f.projectRoot, 'rev-parse', aheadWorkspace.branch)).toBe(aheadTip)
  expect(await f.service.release([clean], context)).toEqual([])
})

it('sweep removes unrecorded clean worktrees and merged branches but keeps and reports dirty ones', async () => {
  const f = await fixture()
  await mkdir(join(f.home, 'worktrees'), { recursive: true })
  const clean = join(f.home, 'worktrees', '999')
  const dirty = join(f.home, 'worktrees', '998')
  await git(f.projectRoot, 'worktree', 'add', clean, '-b', 'ultimate/x-999')
  await git(f.projectRoot, 'worktree', 'add', dirty, '-b', 'ultimate/x-998')
  await writeFile(join(dirty, 'draft.txt'), 'draft')
  expect(await f.service.sweep(context)).toEqual([dirty])
  await expect(access(clean)).rejects.toThrow('ENOENT')
  expect(await git(f.projectRoot, 'branch', '--list', 'ultimate/x-999')).toBe('')
  expect(await readFile(join(dirty, 'draft.txt'), 'utf8')).toBe('draft')
  expect(await git(f.projectRoot, 'worktree', 'list', '--porcelain')).toContain(dirty)
  expect(await git(f.projectRoot, 'branch', '--list', 'ultimate/x-998')).toContain('ultimate/x-998')
  expect(f.notice.mock.calls.map(([message]) => message).join('\n')).toContain(
    `unrecorded worktrees with changes: ${dirty}`,
  )
})
it.concurrent('release includes transitively owned checkouts but not unrelated conversations', async () => {
  const f = await fixture()
  const parent = await f.create()
  await f.service.ready(parent, context)
  const Owner = defineTask<null, { phase: 'done' }, null>({
    name: 'test.owner',
    version: 1,
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
    initial: () => ({ phase: 'done' }),
    phases: {
      done: (_task, runtime, ctx) =>
        runtime.commit(
          () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
          ctx,
        ),
    },
  })
  f.prepared.registry.install(defineExtension({ name: 'test-owner', tasks: [Owner] }))
  const childOf = async (owner: ConversationId) => {
    const id = await f.opened.harness.commit(async (tx) => {
      const taskId = await tx.createTask(Owner, null, {
        conversationId: owner,
        ownership: { kind: 'conversation' },
        background: true,
      })
      const child = await tx.createConversation({ ownership: { kind: 'task', taskId } })
      await f.service.create(tx, child.id, f.projectRoot)
      return child.id
    }, context)
    f.opened.harness.resume()
    await f.service.ready(id, context)
    return id
  }
  const child = await childOf(parent)
  const grandchild = await childOf(child)
  const unrelated = await f.create()
  await f.service.ready(unrelated, context)
  const dirty = (await f.service.get(grandchild, context))!
  await writeFile(join(dirty.path, 'dirty.txt'), 'dirty')
  const expected = [{ id: grandchild, uncommitted: 1, unlanded: 0 }]
  expect(await f.service.pending([parent], context)).toEqual(expected)
  expect(await f.service.release([parent], context)).toEqual([
    ...expected,
    { id: child, uncommitted: 0, unlanded: 0, descendant: grandchild },
    { id: parent, uncommitted: 0, unlanded: 0, descendant: child },
  ])
  for (const id of [parent, child]) {
    const workspace = (await f.service.get(id, context))!
    expect(workspace.state).toBe('ready')
    await access(workspace.path)
  }
  expect((await f.service.get(unrelated, context))!.state).toBe('ready')
})

it.concurrent('release keeps a busy clean checkout without waiting', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  f.prepared.faux!.setResponses([
    async () => {
      await gate
      return fauxAssistantMessage('done')
    },
  ])
  const conversation = (await f.opened.harness.conversation(id, context))!
  const submission = await conversation.submit({ type: 'input', content: 'hold' }, context)
  try {
    expect(await f.service.release([id], context)).toEqual([
      { id, uncommitted: 0, unlanded: 0, busy: expect.stringMatching(/running|queued/) },
    ])
    expect((await f.service.get(id, context))!.state).toBe('ready')
  } finally {
    finish()
    await submission.wait(context)
    await conversation.waitForIdle(context)
  }
})

it.concurrent('next input recreates a released checkout at the current target and reruns setup before the model', async () => {
  const f = await fixture(['printf setup > setup-marker; printf setup-marker > .gitignore'])
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  // Commit setup output so release can safely remove the checkout.
  await git(workspace.path, 'add', '.gitignore')
  await git(workspace.path, 'commit', '-m', 'ignore setup marker')
  await f.service.land(id, context)
  expect(await f.service.release([id], context)).toEqual([])
  const tip = await commit(f.projectRoot, 'new-target.txt')
  let requested = false
  f.prepared.faux!.setResponses([
    async () => {
      expect((await f.service.get(id, context))!.state).toBe('ready')
      expect(await git(workspace.path, 'rev-parse', 'HEAD')).toBe(tip)
      expect(await readFile(join(workspace.path, 'setup-marker'), 'utf8')).toBe('setup')
      requested = true
      return fauxAssistantMessage('recreated')
    },
  ])
  const conversation = (await f.opened.harness.conversation(id, context))!
  await (await conversation.submit({ type: 'input', content: 'resume' }, context)).wait(context)
  await conversation.waitForIdle(context)
  expect(requested).toBe(true)
  expect((await f.service.get(id, context))!).toMatchObject({
    state: 'ready',
    path: workspace.path,
    base: tip,
  })
  expect(await git(workspace.path, 'status', '--porcelain')).toBe('')
})

it.concurrent('open reconciles concluded checkouts in the background', async () => {
  const f = await fixture()
  const concluded = await f.create()
  const active = await f.create()
  for (const id of [concluded, active]) await f.service.ready(id, context)
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(UiState, ROOT_CONVERSATION_ID))['ext.conversations.concluded'] = [concluded]
  }, context)
  f.host.implement(
    ConversationsApi,
    conversations({
      concluded: async () => new Set([concluded]),
    }),
  )
  await f.reopen()
  await until(async () =>
    access((await f.service.get(concluded, context))!.path).then(
      () => false,
      () => true,
    ),
  )
  await expect(access((await f.service.get(concluded, context))!.path)).rejects.toThrow('ENOENT')
  expect((await f.service.get(active, context))!.state).toBe('ready')
})

it.concurrent('release handles failed checkouts but never removes detached unlanded work', async () => {
  const f = await fixture()
  const failed = await f.create()
  const detached = await f.create()
  for (const id of [failed, detached]) await f.service.ready(id, context)
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).items[String(failed)].state = 'failed'
  }, context)
  const failedWorkspace = (await f.service.get(failed, context))!
  await writeFile(join(failedWorkspace.path, 'output.txt'), 'failed setup output')
  expect(await f.service.pending([failed], context)).toEqual([
    { id: failed, uncommitted: 1, unlanded: 0 },
  ])
  expect(await f.service.release([failed], context)).toEqual([
    { id: failed, uncommitted: 1, unlanded: 0 },
  ])
  await unlink(join(failedWorkspace.path, 'output.txt'))
  expect(await f.service.release([failed], context)).toEqual([])
  const workspace = (await f.service.get(detached, context))!
  await git(workspace.path, 'checkout', '--detach')
  const tip = await commit(workspace.path)
  expect(await f.service.release([detached], context)).toEqual([
    { id: detached, uncommitted: 0, unlanded: 1 },
  ])
  expect((await f.service.get(detached, context))!.state).toBe('ready')
  expect(
    JSON.stringify(await f.call(detached, 'bash', { command: 'git rev-parse HEAD' })),
  ).toContain(tip)
  expect(await git(workspace.path, 'rev-parse', 'HEAD')).toBe(tip)
})

it.concurrent('release keeps a checkout whose commits git cannot read, naming the object', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await git(workspace.path, 'checkout', '--detach')
  const lost = await commit(workspace.path, 'lost.txt')
  await commit(workspace.path, 'tip.txt')
  const objects = await git(
    workspace.path,
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'objects',
  )
  await unlink(join(objects, lost.slice(0, 2), lost.slice(2)))
  await expect(f.service.pending([id], context)).rejects.toThrow(`Could not read ${lost}`)
  expect(await f.service.release([id], context)).toEqual([
    { id, uncommitted: 0, unlanded: 0, reason: expect.stringContaining(`Could not read ${lost}`) },
  ])
  expect((await f.service.get(id, context))!.state).toBe('ready')
  expect(await readFile(join(workspace.path, 'tip.txt'), 'utf8')).toBe('tip.txt')
})

it.concurrent('aborting release finishes the current checkout and leaves the remaining batch untouched', async () => {
  const f = await fixture()
  const ids = [await f.create(), await f.create(), await f.create()]
  for (const id of ids) await f.service.ready(id, context)
  const workspacesBefore = await Promise.all(ids.map((id) => f.service.get(id, context)))
  const deletingBranch = await holdGit(f.projectRoot, 'branch')
  const controller = new AbortController()
  let finished = false
  const releasing = f.service.release(ids, context, controller.signal).then((kept) => {
    finished = true
    return kept
  })
  try {
    // Hold the first checkout's final branch deletion, after its folder has been removed.
    await deletingBranch.started()
    controller.abort()
    expect(finished).toBe(false)
    await expect(access(workspacesBefore[0]!.path)).rejects.toThrow('ENOENT')
  } finally {
    await deletingBranch.release()
    await releasing
  }
  expect(finished).toBe(true)
  expect(await git(f.projectRoot, 'branch', '--list', workspacesBefore[0]!.branch)).toBe('')
  const registered = await git(f.projectRoot, 'worktree', 'list', '--porcelain')
  for (let i = 1; i < ids.length; i++) {
    const workspace = workspacesBefore[i]!
    expect((await f.service.get(ids[i], context))!.state).toBe('ready')
    await access(workspace.path)
    expect(registered).toContain(workspace.path)
    expect(await git(f.projectRoot, 'branch', '--list', workspace.branch)).toContain(
      workspace.branch,
    )
  }
})

it.concurrent('input admitted after release marks removed waits for deletion and recreates a usable checkout', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const harness = f.opened.harness
  const original = harness.commit.bind(harness)
  let proceed!: () => void
  let reached!: () => void
  const gate = new Promise<void>((resolve) => {
    proceed = resolve
  })
  const marked = new Promise<void>((resolve) => {
    reached = resolve
  })
  let held = false
  const spy = vi
    .spyOn(harness, 'commit')
    .mockImplementation(
      async <T>(change: (tx: Tx) => T | Promise<T>, ctx: typeof context): Promise<T> => {
        const result = await original(change, ctx)
        if (!held && (await f.service.get(id, context))!.state === 'removed') {
          held = true
          reached()
          await gate
        }
        return result
      },
    )
  const releasing = f.service.release([id], context)
  const conversation = (await harness.conversation(id, context))!
  let request!: Promise<Submission>
  try {
    await marked
    // The idle check and removed state are committed, but filesystem removal has not started.
    await access(workspace.path)
    request = conversation.submit({ type: 'input', content: 'resume during release' }, context)
    await request
  } finally {
    proceed()
    await releasing
    spy.mockRestore()
  }
  await (await request).wait(context)
  await conversation.waitForIdle(context)
  expect((await f.service.get(id, context))!.state).toBe('ready')
  await access(workspace.path)
  expect(await git(workspace.path, 'rev-parse', 'HEAD')).toBe(
    await git(f.projectRoot, 'rev-parse', 'HEAD'),
  )
})

it.concurrent.each([false, true])(
  'reopen finishes an interrupted release (folder already removed: %s)',
  async (removed) => {
    const f = await fixture()
    const id = await f.create()
    await f.service.ready(id, context)
    const workspace = (await f.service.get(id, context))!
    if (removed) await git(workspace.source, 'worktree', 'remove', workspace.path)
    // Both interruption windows: old removal-before-state, and state-before-removal.
    await f.opened.harness.commit(async (tx) => {
      ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).items[String(id)].state = removed
        ? 'ready'
        : 'removed'
    }, context)
    f.host.implement(
      ConversationsApi,
      conversations({
        concluded: async () => new Set([id]),
      }),
    )
    await f.reopen()
    await until(async () => !(await git(f.projectRoot, 'branch', '--list', workspace.branch)))
    expect((await f.service.get(id, context))!.state).toBe('removed')
    await expect(access(workspace.path)).rejects.toThrow('ENOENT')
    await f.call(id, 'bash', { command: 'pwd' })
    expect((await f.service.get(id, context))!.state).toBe('ready')
    await access(workspace.path)
  },
)

it.concurrent('reconcile and recreate keep new work found in an interrupted removal', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await writeFile(join(workspace.path, 'precious.txt'), 'keep me')
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).items[String(id)].state = 'removed'
  }, context)
  expect(await f.service.release([id], context)).toEqual([{ id, uncommitted: 1, unlanded: 0 }])
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).items[String(id)].state = 'removed'
  }, context)
  await f.call(id, 'bash', { command: 'cat precious.txt' })
  expect((await f.service.get(id, context))!.state).toBe('ready')
  expect(await readFile(join(workspace.path, 'precious.txt'), 'utf8')).toBe('keep me')
})

async function nestedFixture() {
  const f = await fixture()
  const parent = await f.create()
  await f.service.ready(parent, context)
  const parentWorkspace = (await f.service.get(parent, context))!
  await f.call(parent, 'subagent', {
    action: 'start',
    agent: 'worker',
    task: 'finish',
    isolate: 'worktree',
  })
  const child = Object.values(
    (await f.opened.harness.snapshot(Subagents, parent, context))!.agents,
  )[0].conversationId
  const childWorkspace = (await f.service.get(child, context))!
  return { f, parent, child, parentWorkspace, childWorkspace }
}
it.concurrent.each<JsonObject>([{ checks: ['true'] }, { rebase: true }])(
  'subagent land refuses a project lander with %j, and still lands into a coordinator worktree',
  async (settings) => {
    const { f, parent, child, parentWorkspace, childWorkspace } = await nestedFixture()
    f.host.projectSettings = async () => ({ lander: settings })
    const tip = await commit(childWorkspace.path)
    const landed = await f.call(parent, 'subagent', { action: 'land', id: child })
    expect(JSON.stringify(landed)).toContain('Landed commits')
    expect(await git(parentWorkspace.path, 'rev-parse', 'HEAD')).toBe(tip)
    const main = await git(f.projectRoot, 'rev-parse', 'main')
    await f.call(f.opened.root.id, 'subagent', {
      action: 'start',
      agent: 'worker',
      task: 'finish',
      isolate: 'worktree',
    })
    const direct = Object.values(
      (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!.agents,
    )[0].conversationId
    await commit((await f.service.get(direct, context))!.path, 'direct.txt')
    const refused = await f.call(f.opened.root.id, 'subagent', { action: 'land', id: direct })
    expect(JSON.stringify(refused)).toContain('workspace submit')
    expect(await git(f.projectRoot, 'rev-parse', 'main')).toBe(main)
  },
)
it.concurrent('nested isolates release child before its source parent and can recreate both', async () => {
  const { f, parent, child, parentWorkspace, childWorkspace } = await nestedFixture()
  expect(childWorkspace.source).toBe(parentWorkspace.path)
  expect(await f.service.release([parent], context)).toEqual([])
  for (const workspace of [childWorkspace, parentWorkspace]) {
    await expect(access(workspace.path)).rejects.toThrow('ENOENT')
    expect(await git(f.projectRoot, 'branch', '--list', workspace.branch)).toBe('')
  }
  expect(await f.service.release([parent], context)).toEqual([])
  await f.call(child, 'bash', { command: 'pwd' })
  for (const id of [parent, child]) {
    const workspace = (await f.service.get(id, context))!
    expect(workspace.state).toBe('ready')
    await access(workspace.path)
  }
})
it.concurrent('a dirty nested isolate keeps its source parent checkout', async () => {
  const { f, parent, child, parentWorkspace, childWorkspace } = await nestedFixture()
  expect(childWorkspace.source).toBe(parentWorkspace.path)
  await writeFile(join(childWorkspace.path, 'precious.txt'), 'keep me')
  expect(await f.service.release([parent], context)).toEqual([
    { id: child, uncommitted: 1, unlanded: 0 },
    { id: parent, uncommitted: 0, unlanded: 0, descendant: child },
  ])
  for (const workspace of [childWorkspace, parentWorkspace]) await access(workspace.path)
})

it.concurrent('failed setup while recreating a discarded branch preserves its unlanded commits', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const tip = await commit(workspace.path)
  await f.service.discard(id, context)
  f.host.projectSettings = async () => ({ isolates: { worktree: { setup: ['exit 1'] } } })
  await f.call(id, 'bash', { command: 'pwd' })
  expect((await f.service.get(id, context))!.state).toBe('failed')
  expect(await git(f.projectRoot, 'rev-parse', workspace.branch)).toBe(tip)
})

it('resuming a child after its removal keeps the parent in the same release batch', async () => {
  const { f, parent, child, parentWorkspace, childWorkspace } = await nestedFixture()
  const deletingChildBranch = await holdGit(f.projectRoot, 'branch')
  const queues = f.host.resource('workspaces.land', () => new Map<string, Promise<unknown>>())
  const queued = vi.spyOn(queues, 'set')
  const releasing = f.service.release([parent], context)
  const conversation = (await f.opened.harness.conversation(child, context))!
  let request!: Promise<Submission>
  try {
    await deletingChildBranch.started()
    expect((await f.service.get(child, context))!.state).toBe('removed')
    await expect(access(childWorkspace.path)).rejects.toThrow('ENOENT')
    request = conversation.submit(
      { type: 'input', content: 'resume child between removals' },
      context,
    )
    await request
    // The child readies its parent, then holds the parent's source queue while waiting for child removal.
    await until(
      () => queued.mock.calls.filter(([source]) => source === parentWorkspace.source).length >= 2,
    )
  } finally {
    await deletingChildBranch.release()
  }
  const kept = await releasing
  queued.mockRestore()
  await (await request).wait(context)
  await conversation.waitForIdle(context)
  expect(kept).toEqual([{ id: parent, uncommitted: 0, unlanded: 0, descendant: child }])
  for (const id of [parent, child]) {
    const workspace = (await f.service.get(id, context))!
    expect(workspace.state).toBe('ready')
    await access(workspace.path)
  }
})

it.concurrent('releases a detached checkout with no commits outside its branch or target and recreates at the target', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const tip = await commit(workspace.path)
  await f.service.land(id, context)
  await git(workspace.path, 'checkout', '--detach', workspace.base)
  expect(await f.service.release([id], context)).toEqual([])
  expect((await f.service.get(id, context))!.state).toBe('removed')
  await expect(access(workspace.path)).rejects.toThrow('ENOENT')
  expect(JSON.stringify(await f.call(id, 'bash', { command: 'git rev-parse HEAD' }))).toContain(tip)
  expect((await f.service.get(id, context))!.state).toBe('ready')
})

it.concurrent('a branch deletion failure after removing the worktree stays removed and the next request recreates it', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  const branch = await holdGit(f.projectRoot, 'branch', true)
  const releasing = f.service.release([id], context)
  try {
    await branch.started()
    await expect(access(workspace.path)).rejects.toThrow('ENOENT')
  } finally {
    await branch.release()
  }
  expect(await releasing).toEqual([{ id, uncommitted: 0, unlanded: 0, reason: expect.any(String) }])
  expect((await f.service.get(id, context))!).toMatchObject({
    state: 'removed',
    error: expect.any(String),
  })
  expect(await git(f.projectRoot, 'worktree', 'list', '--porcelain')).not.toContain(workspace.path)
  const result = await f.call(id, 'bash', { command: 'pwd' })
  expect(JSON.stringify(result)).toContain(workspace.path)
  expect((await f.service.get(id, context))!.state).toBe('ready')
  await access(workspace.path)
})

it.concurrent('a persistent branch deletion failure blocks tools with its reason while the model can explain', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await writeFile(
    join(f.projectRoot, '.git/hooks/reference-transaction'),
    `#!/bin/sh
cat >/dev/null
[ "$1" = prepared ] || exit 0
case "$(ps -ww -p "$PPID" -o args=)" in "git branch -D "* | */"git branch -D "*) exit 1 ;; esac
`,
    { mode: 0o755 },
  )
  const kept = await f.service.release([id], context)
  expect(kept).toEqual([{ id, uncommitted: 0, unlanded: 0, reason: expect.any(String) }])
  const result = await f.call(id, 'write_commit')
  expect(result?.role === 'toolResult' && result.isError).toBe(true)
  expect(
    result?.role === 'toolResult' &&
      result.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n'),
  ).toContain(kept[0].reason!)
  expect(f.writes).toBe(0)
  const conversation = (await f.opened.harness.conversation(id, context))!
  const view = await conversation.context(context)
  const reply = view.entries
    .flatMap((entry) => entry.model ?? [])
    .findLast((message) => message.role === 'assistant')
  expect(
    reply?.role === 'assistant' &&
      reply.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n'),
  ).toContain(kept[0].reason!)
  expect((await f.service.get(id, context))!).toMatchObject({
    state: 'removed',
    error: kept[0].reason,
  })
  await expect(access(workspace.path)).rejects.toThrow('ENOENT')
})

it.concurrent('recovery does not mark an unregistered folder ready or run tools there', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await f.service.release([id], context)
  await mkdir(workspace.path)
  await writeFile(join(workspace.path, 'unrelated.txt'), 'keep me')
  const result = await f.call(id, 'write_commit')
  expect(result?.role === 'toolResult' && result.isError).toBe(true)
  expect(JSON.stringify(result)).toContain('Workspace is removed:')
  expect(f.writes).toBe(0)
  expect((await f.service.get(id, context))!.state).toBe('removed')
  expect(await readFile(join(workspace.path, 'unrelated.txt'), 'utf8')).toBe('keep me')
})

it.concurrent('a tool call recreates a released checkout over a leftover folder of ignored files', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await f.service.release([id], context)
  // A dev server still running in the released folder writes its cache back.
  await writeFile(join(f.projectRoot, '.git/info/exclude'), '.vite/\n')
  await mkdir(join(workspace.path, '.vite/deps'), { recursive: true })
  await writeFile(join(workspace.path, '.vite/deps/chunk.js'), '')
  const result = await f.call(id, 'bash', { command: 'pwd' })
  expect(JSON.stringify(result)).toContain(workspace.path)
  expect(JSON.stringify(result)).not.toContain('Workspace is removed')
  expect((await f.service.get(id, context))!.state).toBe('ready')
  await expect(access(join(workspace.path, '.vite'))).rejects.toThrow('ENOENT')
})
it.concurrent('a tool call mid-run recreates a checkout released after the run began', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  f.prepared.faux!.setResponses([
    async () => {
      await git(workspace.source, 'worktree', 'remove', workspace.path)
      await f.opened.harness.commit(async (tx) => {
        ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).items[String(id)].state = 'removed'
      }, context)
      return fauxAssistantMessage(fauxToolCall('write_commit', {}), { stopReason: 'toolUse' })
    },
    fauxAssistantMessage('done'),
  ])
  const result = await f.call(id, 'write_commit')
  expect(result?.role === 'toolResult' && result.isError).toBe(false)
  expect(f.writes).toBe(1)
  expect((await f.service.get(id, context))!.state).toBe('ready')
})

/** A ready workspace whose worktree Git removed, leaving its folder with only ignored local state, as `wrangler dev` does. */
async function leftover(unlanded: boolean) {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  if (unlanded) await commit(workspace.path, 'unlanded.txt')
  else {
    await commit(workspace.path)
    await f.service.land(id, context)
  }
  await git(workspace.source, 'worktree', 'remove', workspace.path)
  await mkdir(join(workspace.path, '.wrangler'), { recursive: true })
  await writeFile(join(workspace.path, '.wrangler/state.json'), '{}')
  return { f, id, workspace }
}
it.concurrent('release removes the leftover folder of a worktree Git already removed', async () => {
  const { f, id, workspace } = await leftover(false)
  expect(await f.service.pending([id], context)).toEqual([])
  expect(await f.service.release([id], context)).toEqual([])
  await expect(access(workspace.path)).rejects.toThrow('ENOENT')
  expect(await git(f.projectRoot, 'branch', '--list', workspace.branch)).toBe('')
  expect((await f.service.get(id, context))!.state).toBe('removed')
  expect(await git(f.projectRoot, 'status', '--porcelain')).toBe('')
})
it.concurrent('release keeps the unlanded branch of a worktree Git already removed', async () => {
  const { f, id, workspace } = await leftover(true)
  const tip = await git(f.projectRoot, 'rev-parse', workspace.branch)
  expect(await f.service.pending([id], context)).toEqual([])
  expect(await f.service.release([id], context)).toEqual([])
  expect(await git(f.projectRoot, 'rev-parse', workspace.branch)).toBe(tip)
  expect((await f.service.get(id, context))!.state).toBe('removed')
  await expect(access(workspace.path)).rejects.toThrow('ENOENT')
})
it.concurrent('release never removes a registered checkout whose .git file is broken', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  await writeFile(join(workspace.path, 'precious.txt'), 'keep me')
  await writeFile(join(workspace.path, '.git'), 'gitdir: /nowhere\n')
  expect(await f.service.release([id], context)).toEqual([
    {
      id,
      uncommitted: 0,
      unlanded: 0,
      reason: expect.stringMatching(
        /not a git repository|gitfile does not point to a valid repository/,
      ),
    },
  ])
  expect((await f.service.get(id, context))!).toMatchObject({
    state: 'ready',
    path: workspace.path,
  })
  expect(await readFile(join(workspace.path, 'precious.txt'), 'utf8')).toBe('keep me')
})
it.concurrent('release leaves a folder that a failed preparation found at the path', async () => {
  const f = await fixture()
  const id = await f.create()
  const workspace = (await f.service.get(id, context))!
  await mkdir(workspace.path, { recursive: true })
  await writeFile(join(workspace.path, 'foreign.txt'), 'not ours')
  await f.service.ready(id, context)
  expect((await f.service.get(id, context))!.state).toBe('failed')
  expect(await f.service.release([id], context)).toEqual([
    {
      id,
      uncommitted: 0,
      unlanded: 0,
      reason: expect.stringContaining('not a registered checkout'),
    },
  ])
  expect(await readFile(join(workspace.path, 'foreign.txt'), 'utf8')).toBe('not ours')
})

it.concurrent('the tool gate blocks a checkout removed after the provider request began', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  f.prepared.faux!.setResponses([
    async () => {
      await git(workspace.source, 'worktree', 'remove', workspace.path)
      return fauxAssistantMessage(fauxToolCall('write_commit', {}), { stopReason: 'toolUse' })
    },
    fauxAssistantMessage('blocked'),
  ])
  const result = await f.call(id, 'write_commit')
  expect(result?.role === 'toolResult' && result.isError).toBe(true)
  expect(JSON.stringify(result)).toContain('Workspace checkout is missing or unregistered:')
  expect(f.writes).toBe(0)
})

it.concurrent('the tool gate names a git failure instead of a missing checkout', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  f.prepared.faux!.setResponses([
    async () => {
      await git(workspace.source, 'config', 'core.sparseCheckout', 'core.sparseCheckoutCone')
      return fauxAssistantMessage(fauxToolCall('write_commit', {}), { stopReason: 'toolUse' })
    },
    fauxAssistantMessage('blocked'),
  ])
  const result = await f.call(id, 'write_commit')
  expect(result?.role === 'toolResult' && result.isError).toBe(true)
  const text = JSON.stringify(result)
  expect(text).toContain('Workspace check failed: git worktree list:')
  expect(text).toContain("bad boolean config value 'core.sparseCheckoutCone'")
  expect(text).not.toContain('missing or unregistered')
  expect(f.writes).toBe(0)
})

it.concurrent('a conversation whose checkout is gone can still message', async () => {
  const f = await fixture()
  const id = await f.create()
  await f.service.ready(id, context)
  const workspace = (await f.service.get(id, context))!
  f.prepared.faux!.setResponses([
    async () => {
      await git(workspace.source, 'worktree', 'remove', workspace.path)
      return fauxAssistantMessage(fauxToolCall('write_commit', {}), { stopReason: 'toolUse' })
    },
    fauxAssistantMessage(fauxToolCall('message', {}), { stopReason: 'toolUse' }),
    fauxAssistantMessage('reported'),
  ])
  await f.call(id, 'write_commit')
  const conversation = (await f.opened.harness.conversation(id, context))!
  const results = (await conversation.context(context)).entries
    .filter((entry) => entry.kind === 'pi.tool-result')
    .map((entry) => entry.model?.[0])
  expect(results).toHaveLength(2)
  const [blocked, sent] = results
  // Every tool is blocked, with a reason that names the way out; `message` goes through.
  expect(blocked?.role === 'toolResult' && blocked.isError).toBe(true)
  expect(JSON.stringify(blocked)).toContain('Workspace checkout is missing or unregistered:')
  expect(JSON.stringify(blocked)).toContain('Report it in your final answer')
  expect(sent?.role === 'toolResult' && sent.isError).toBe(false)
  expect(JSON.stringify(sent)).toContain('Message 1 sent.')
  expect(f.writes).toBe(0)
})
