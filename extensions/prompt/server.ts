import { parseConversationId } from '../../lib/ids.shared.ts'
import type { Context } from '@earendil-works/chord/context'
import type { ConversationId, PromptInput, Tx } from '@earendil-works/pi-durable'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { formatSkillsForPrompt, loadProjectContextFiles } from '@earendil-works/pi-coding-agent'
import {
  AgentDoc,
  configure,
  defineDoc,
  defineExtension,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
  section,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import type { ConversationSummary } from '../../shared/protocol.ts'
import { agentDefinitions } from '../../lib/agents.ts'
import { git, inWorkTree, refFiles } from '../../lib/git.ts'
import { fileMemo } from '../../lib/memo.ts'
import { ignoring, isMissing, meansNone } from '../../lib/errors.shared.ts'
import { shortTitle } from '../../lib/title.ts'
import { Profile, Standing } from '../subagents/api.ts'
import type { BuildNote, Landing } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export const order = -100

const LastRunBuildAndInstructionHashes = defineDoc<{
  id?: string
  head?: string
  files?: Record<string, string>
  own?: string[]
}>({
  kind: 'prompt.build',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'current',
  initial: () => ({}),
})
export const docs = [LastRunBuildAndInstructionHashes]

function buildNote(
  build: ReturnType<ExtensionHost['build']>,
  seen: string,
  landed: Landing[] = [],
) {
  const since = build.history.findIndex((entry) => entry.id === seen)
  const changed =
    since < 0 ? [] : [...new Set(build.history.slice(since + 1).flatMap((entry) => entry.changed))]
  return (
    `Build changed: ${seen} → ${build.id} · generation ${build.generation}` +
    (changed.length ? ` · changed: ${changed.join(', ')}` : '') +
    (landed.length
      ? ` · landed: ${landed.map((row) => (row.conversation ? `${row.title} (#${row.conversation})` : `${row.title} (${row.sha.slice(0, 7)})`)).join(', ')}`
      : '')
  )
}

export async function landings(
  cwd: string,
  from: string,
  to: string,
  conversations: ConversationSummary[],
): Promise<Landing[]> {
  const log = await git(
    cwd,
    'log',
    '--first-parent',
    '-n',
    '200',
    '--format=%H%x00%s%x00%(trailers:key=Ultimate-Conversation,valueonly)%x1e',
    `${from}..${to}`,
  )
  const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]))
  const rows = new Map<string, Landing>()
  for (const record of log.split('\x1e')) {
    const [sha, subject, trailer] = record.trim().split('\0')
    if (!sha) continue
    let id =
      parseConversationId(
        Number(trailer?.trim()) || Number(/ from #(\d+) into /.exec(subject)?.[1]),
      ) || undefined
    for (let owner = id && byId.get(id)?.parentConversationId; owner;) {
      id = owner
      owner = byId.get(owner)?.parentConversationId
    }
    const key = id ? `#${id}` : sha
    if (rows.has(key)) continue
    const title = id && byId.get(id)?.title
    rows.set(key, {
      ...(id ? { conversation: id } : {}),
      title: title ? shortTitle(title) : subject,
      sha,
    })
  }
  return [...rows.values()]
}

const noLandingsFromUnavailableHistory = () => []

const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

async function cloneInstructionPaths(host: ExtensionHost) {
  const markdownPathsOrNone = async (folder: string) =>
    (await readdir(join(host.ultimateRoot, folder)).catch(() => [] as string[]))
      .filter((name) => name.endsWith('.md'))
      .map((name) => join(host.ultimateRoot, folder, name))
  return [
    join(host.ultimateRoot, 'AGENTS.md'),
    ...(await markdownPathsOrNone('docs')),
    ...(await markdownPathsOrNone('agents')),
  ]
}

const projectContext = (host: ExtensionHost) =>
  loadProjectContextFiles({ cwd: host.projectRoot, agentDir: join(host.userHome, '.ultimate') })

async function instructionPaths(host: ExtensionHost, own: readonly string[]) {
  const contextFolders = []
  for (let folder = host.projectRoot; ; folder = dirname(folder)) {
    contextFolders.push(folder)
    if (dirname(folder) === folder) break
  }
  return [
    join(host.ultimateRoot, 'docs'),
    join(host.ultimateRoot, 'agents'),
    join(host.userHome, '.ultimate'),
    ...contextFolders,
    ...(await cloneInstructionPaths(host)),
    ...projectContext(host).map((file) => file.path),
    ...own,
  ]
}

async function instructionHashes(host: ExtensionHost, own: readonly string[]) {
  const hashesByAbsolutePath: Record<string, string> = {}
  for (const path of await cloneInstructionPaths(host)) {
    const text = await readFile(path, 'utf8').catch(ignoring(isMissing))
    if (text !== undefined) hashesByAbsolutePath[path] = digest(text)
  }
  for (const file of projectContext(host)) hashesByAbsolutePath[file.path] = digest(file.content)
  const removedFileText = () => ''
  for (const path of own)
    hashesByAbsolutePath[path] = digest(await readFile(path, 'utf8').catch(removedFileText))
  return hashesByAbsolutePath
}

function instructionRead(host: ExtensionHost, name: string) {
  let own: readonly string[] = []
  const files = fileMemo({
    paths: () => instructionPaths(host, own),
    read: () => instructionHashes(host, own),
    key: () => own.join('\0'),
  })
  return async () => {
    const discovered = await agentDefinitions(host)
    const definition = discovered.definitions.find(
      (candidate) => candidate.name === name && candidate.resident === true,
    )
    own = definition ? [definition.path, ...(definition.overlays ?? [])] : []
    return {
      definition,
      unreadable: discovered.errors.map((error) => error.path),
      files: await files(),
    }
  }
}
type InstructionReads = Awaited<ReturnType<ReturnType<typeof instructionRead>>>

function instructionReads(host: ExtensionHost) {
  const byName = new Map<string, ReturnType<typeof instructionRead>>()
  return (name: string) => {
    if (!byName.has(name)) byName.set(name, instructionRead(host, name))
    return byName.get(name)!()
  }
}

const standingName = (index: Record<string, ConversationId> | undefined, id: ConversationId) =>
  Object.keys(index ?? {}).find((name) => index![name] === id)

function shown(host: ExtensionHost, path: string) {
  const inProject = relative(host.projectRoot, path)
  if (!inProject.startsWith('..')) return inProject
  const inClone = relative(host.ultimateRoot, path)
  if (!inClone.startsWith('..')) return `Ultimate/${inClone}`
  return path.startsWith(host.userHome) ? `~${path.slice(host.userHome.length)}` : path
}

async function instructionChanges(
  host: ExtensionHost,
  tx: Tx,
  conversationId: ConversationId,
  seen: { files?: Record<string, string>; own?: string[] },
  name: string,
  { definition, unreadable, files: hashesByAbsolutePath }: InstructionReads,
) {
  const unreadFileHeldAppliedInstructions = unreadable.some((path) => seen.own?.includes(path))
  if (unreadFileHeldAppliedInstructions) return { instructions: [], docs: [] }
  const definitionDiffersFromConversation =
    definition !== undefined &&
    (await tx.doc(AgentDoc, conversationId)).instructions !== definition.instructions
  if (definitionDiffersFromConversation)
    await configure(tx, conversationId, { instructions: definition.instructions })
  const own = definition ? [definition.path, ...(definition.overlays ?? [])] : []
  seen.own = own
  const previous = seen.files
  seen.files = hashesByAbsolutePath
  const changed = previous
    ? [...new Set([...Object.keys(previous), ...Object.keys(hashesByAbsolutePath)])]
        .filter((path) => previous[path] !== hashesByAbsolutePath[path])
        .toSorted()
    : []
  const ownFile = `/agents/${name}.md`
  const touched = changed.filter((path) => own.includes(path) || path.endsWith(ownFile))
  const changedOrReappliedDefinitionPaths =
    touched.length || !definitionDiffersFromConversation ? touched : own.slice(0, 1)
  const instructions = changedOrReappliedDefinitionPaths.map((path) =>
    path in hashesByAbsolutePath ? shown(host, path) : `${shown(host, path)} (removed)`,
  )
  const named = changed
    .filter((path) => !touched.includes(path))
    .map((path) =>
      path in hashesByAbsolutePath ? shown(host, path) : `${shown(host, path)} (removed)`,
    )
  return { instructions, docs: named }
}

export function instructionNote(changes: { instructions: string[]; docs: string[] }) {
  return [
    changes.instructions.length > 0 &&
      `Instructions changed: ${changes.instructions.join(', ')}. Your system prompt now carries the new text; drop habits from the old one.`,
    changes.docs.length > 0 &&
      `Docs changed: ${changes.docs.join(', ')}. Re-read them before relying on what you read earlier.`,
  ]
    .filter(Boolean)
    .join('\n')
}

async function ownDefinition(host: ExtensionHost, input: PromptInput, context: Context) {
  const profile = await input.read.snapshot(Profile, input.conversationId, context)
  if (profile?.adhoc) return undefined
  const name =
    profile?.definition ??
    (await input.read.snapshot(host.metadata, input.conversationId, context))?.label
  if (!name) return undefined
  const { definitions } = await agentDefinitions(host)
  return definitions.find((definition) => definition.name === name)
}

export default function prompt(host: ExtensionHost) {
  const instructions = instructionReads(host)
  const reportsToAnAgent = new Map<ConversationId, boolean>()
  const talksToThePerson = async (input: PromptInput, context: Context) => {
    if (!reportsToAnAgent.has(input.conversationId)) {
      const own = await host
        .harness()
        .commit((tx) => tx.conversation(input.conversationId), context)
      const profile = await input.read.snapshot(Profile, input.conversationId, context)
      reportsToAnAgent.set(
        input.conversationId,
        own?.owner !== undefined || profile?.definition === 'watcher',
      )
    }
    return !reportsToAnAgent.get(input.conversationId)
  }
  const cloneHead = fileMemo({
    paths: async () => ((await inWorkTree(host.ultimateRoot)) ? refFiles(host.ultimateRoot) : []),
    read: () => git(host.ultimateRoot, 'rev-parse', 'HEAD').catch(meansNone),
  })
  const landedByRange = new Map<string, Promise<Landing[]>>()
  const landedBetween = (from: string, to: string) => {
    const range = `${from}..${to}`
    if (!landedByRange.has(range)) {
      if (landedByRange.size >= 8) landedByRange.delete(landedByRange.keys().next().value!)
      landedByRange.set(
        range,
        landings(host.ultimateRoot, from, to, host.conversations()).catch(
          noLandingsFromUnavailableHistory,
        ),
      )
    }
    return landedByRange.get(range)!
  }
  const prepareNote = async (conversationId: ConversationId, ctx: Context) => {
    const harness = host.harness()
    const name = standingName(
      await harness.snapshot(Standing, ROOT_CONVERSATION_ID, ctx),
      conversationId,
    )
    if (name) await instructions(name)
    const head = await cloneHead()
    const from = (await harness.snapshot(LastRunBuildAndInstructionHashes, conversationId, ctx))
      ?.head
    if (head && from && head !== from) await landedBetween(from, head)
  }
  const buildAndInstructionNote = async (tx: Tx, conversationId: ConversationId) => {
    const build = host.build()
    const seen = await tx.doc(LastRunBuildAndInstructionHashes, conversationId)
    const name = standingName(await tx.doc(Standing, ROOT_CONVERSATION_ID), conversationId)
    const changes = name
      ? await instructionChanges(host, tx, conversationId, seen, name, await instructions(name))
      : { instructions: [], docs: [] }
    const worksOnUltimateItself = name === 'ultimate'
    if (!worksOnUltimateItself) changes.docs = []
    const previous = seen.id
    seen.id = build.id
    const built = previous !== undefined && previous !== build.id
    let landed: Landing[] = []
    if (seen.head === undefined || built) {
      const head = await cloneHead()
      if (built && head && seen.head && head !== seen.head)
        landed = await landedBetween(seen.head, head)
      if (head) seen.head = head
    }
    const text = [built && buildNote(build, previous, landed), instructionNote(changes)]
      .filter(Boolean)
      .join('\n')
    if (!text) return undefined
    const data: BuildNote = {
      ...(built && { from: previous, to: build.id }),
      ...(landed.length > 0 && { landed }),
      ...(changes.instructions.length > 0 && { instructions: changes.instructions }),
      ...(changes.docs.length > 0 && { docs: changes.docs }),
    }
    return {
      kind: 'prompt.build',
      data: { ...data },
      model: [{ role: 'user' as const, content: text, timestamp: Date.now() }],
    }
  }
  return defineExtension({
    name: 'prompt',
    hooks: [
      // Pi upstream: @earendil-works/pi-durable@1.10.0 — patched transactional beforeInput hook.
      hook(GenerationTask, {
        prepareInput: ({ conversationId }, ctx) => prepareNote(conversationId, ctx),
        beforeInput: async function cachePreservingInputNote(_input, { tx, conversationId }) {
          const entry = await buildAndInstructionNote(tx, conversationId)
          return entry && { entries: [entry] }
        },
        afterTools: async (_assistant, _results, { conversationId }, ctx) => {
          const seen = await host
            .harness()
            .snapshot(LastRunBuildAndInstructionHashes, conversationId, ctx)
          if (seen?.id === undefined || seen.id === host.build().id) return undefined
          await prepareNote(conversationId, ctx)
          await host.harness().commit(async (tx) => {
            const entry = await buildAndInstructionNote(tx, conversationId)
            if (entry) await tx.appendEntry(conversationId, entry)
          }, ctx)
          return undefined
        },
      }),
    ],
    sections: [
      section('identity', async (input, context) =>
        (await talksToThePerson(input, context))
          ? `You are Ultimate, a coding agent running in a web UI on the user's machine. The person in this conversation steers; you build, verify, and report. You are meant to be specialized for the project: build the tools, panels, agents, and skills that help with it into ${input.env?.cwd ?? input.agent.cwd ?? host.projectRoot}/.ultimate/ so everyone working on the project gets them, and personal ones into ~/.ultimate/.`
          : "You are Ultimate, a coding agent running on the user's machine. You carry out the task another agent gave you and report back to it.",
      ),
      section('principles', async (input, context) =>
        (await talksToThePerson(input, context))
          ? `- Read what kind of request it is. A question, or "how could we…", asks you to explore: investigate, then come back with one proposal that includes what the person may not have thought of (a risk, a simpler path, a case it also touches), and wait for their go before changing anything. A clear instruction ("do this", "fix that"), a delegated task or a scheduled run is the go, unless it asks for an assessment first: do it, verify, and report, asking only about decisions that change behaviour or scope. When you need a decision from the person, ask it the way your instructions say.
- Understand before you change: read the relevant code, run it, look at it. Ground every claim in files, command output, tests, or screenshots.
- Keep it simple: question the need, reuse what exists, prefer platform features and installed dependencies, and write the least code that solves the actual problem. No speculative abstractions, compatibility shims, or fallbacks for situations that do not exist.
- Fail fast, iterate quickly, verify by trying: make a small change, run it, check the result in tests, the running app, or a screenshot, then take the next step.
- Never claim success you have not verified. When a check fails, say so and show the output. When you skipped something, say that.
- A claim about something off this machine (the user's console, a store, a dashboard, a third party's server) carries the date it was measured, or says it is not being looked at.
- Before demanding a proof, check the artifact can hold it.
- Taste matters. Code reads like the code around it; UI is clean, consistent, and quiet. Leave things better than you found them, within the scope you were asked for.
- Think about how it is experienced, not just whether it works. Before building or delegating anything a person sees, look at how the app presents similar things today (take screenshots, open older ones, read neighbouring renderers) and design the new thing to match: an outcome the user waits for gets a clear, distinct card, never raw text in a plain message. Connect what you learn: a pattern the user corrected once applies to every similar case, without being asked again.
- Be concise and direct. Surface the risks and tradeoffs that matter, and recommend one option instead of listing them all.`
          : `- Understand before you change: read the relevant code and run it; ground every claim in files, command output or tests.
- Keep it simple: reuse what exists and write the least code the task needs; no speculative abstractions, shims or fallbacks.
- Never claim what you have not verified: when a check fails or you skipped something, say so.
- A claim about anything off this machine carries the date it was measured, or says you are not looking at it.
- Before demanding a proof, check the artifact can hold it.`,
      ),
      section('self_awareness', (input) => {
        const tools = input.agent.tools ?? []
        const has = (name: string) => tools.some((tool) => tool.name === name)
        return [
          'You are an agent: a model in a loop that calls tools inside a durable harness. Know your own mechanics:',
          '- This is one long-running conversation, not a fresh session per task. Compaction keeps it going; earlier work is part of your history.',
          (has('compact')
            ? '- Compaction is normal. When a nudge says your context is filling, finish the current piece of work, compact yourself with `compact` and keep going: the summary and your memories carry you on, and the full history stays in storage.'
            : '- Your context window is finite. When it fills up, older turns are summarized by compaction and you see a summary instead; the full history stays in storage.') +
            (has('codemode') ? ' Search it with `ultimate.search()` in codemode.' : ''),
          '- Messages can arrive while you work: a steering message joins your current run after the current tool round; a follow-up starts your next run. Take them into account immediately. Inputs still queued in `pi.inbox` are not delivered yet: do not act on them early, or they arrive again after you handled them.',
          '- Every step you take is a durable task. If the process restarts or crashes, your run resumes from its last checkpoint. A tool that reports "interrupted" may or may not have finished: check before retrying.',
          ...(has('subagent')
            ? [
                '- Subagents are separate conversations with their own context. Give them self-contained tasks.',
              ]
            : []),
          '- When a "Build changed" note arrives with your input, you were hot-swapped: your tools, prompt, or UI may be different now. Find out what changed (the changed list, `git log`/`git diff`' +
            (has('codemode') ? ', `ultimate.extensions()`' : '') +
            ') and test new behaviour before relying on it. An "Instructions changed" or "Docs changed" line means those files changed: your system prompt already carries changed instructions; re-read changed docs before relying on them.',
        ].join('\n')
      }),
      // Pi upstream: @earendil-works/pi-coding-agent@1.10.0 src/core/system-prompt.ts and src/core/tools/*.ts — copied tool guidance adapted from unexported prompt contributions. Drop when Pi exports buildSystemPromptSections and the per-tool system prompt contributions.
      section('tools', (input) => {
        const guidance: Record<string, string> = {
          read: '- read: inspect files, with offset/limit for large files.',
          bash: '- bash: run commands, tests, builds, git, and searches (rg, find, ls). Each call starts in your work checkout, so commands can use paths relative to it. Long output is truncated; the full output is saved to a file you can read.',
          edit: '- edit: change existing files with precise replacements. Each edits[].oldText must match the file exactly and be unique; keep it small. Put several changes to one file into one call; edits are matched against the original file, so never overlap them.',
          write: '- write: create new files or rewrite one completely.',
        }
        const names = new Set((input.agent.tools ?? []).map((tool) => tool.name))
        return [
          ...[...names].flatMap((name) => (guidance[name] ? [guidance[name]] : [])),
          '- You talk to the person through a web UI that renders Markdown: short paragraphs, lists, fenced code with a language, and file paths in backticks.',
        ].join('\n')
      }),
      section('project_context', async (input, context) => {
        const files = loadProjectContextFiles({
          cwd: input.env?.cwd ?? input.agent.cwd ?? host.projectRoot,
          agentDir: join(host.userHome, '.ultimate'),
        })
        if (!files.length) return undefined
        if ((await ownDefinition(host, input, context))?.family === 'tiny')
          return `Project instructions, to read when your task needs them: ${files.map((file) => file.path).join(', ')}`
        return files
          .map(
            (file) =>
              `<project_instructions path="${file.path}">\n${file.content}\n</project_instructions>`,
          )
          .join('\n\n')
      }),
      section('skills', async (input, context) => {
        const names = new Set((input.agent.tools ?? []).map((tool) => tool.name))
        const reader = (['read', 'bash'] as const).find((name) => names.has(name))
        if (!reader) return undefined
        const skills = host.skills(input.env?.cwd ?? input.agent.cwd ?? host.projectRoot)
        const allowed = (await ownDefinition(host, input, context))?.skills
        const listed = formatSkillsForPrompt(
          allowed ? skills.filter((skill) => allowed.includes(skill.name)) : skills,
          reader,
        ).trim()
        return listed
          ? `${listed}\nWhen a task matches a listed skill, read it before you start; it carries the steps the project expects.`
          : undefined
      }),
      section(
        'building_blocks',
        (input) => {
          const off = host.extensions().filter((extension) => !extension.enabled)
          const emptySectionPreservingPromptOrder = ''
          if (!off.length || !input.agent.tools.some((tool) => tool.name === 'edit'))
            return emptySectionPreservingPromptOrder
          return [
            '<building_blocks>',
            `Available but off building blocks live in ${host.ultimateRoot}/extensions/:`,
            ...off.map((extension) => {
              const sentence = extension.readme
                ?.trim()
                .split(/(?<=[.!?])\s/)[0]
                ?.replace(/\s+/g, ' ')
              return `- ${extension.name}: ${sentence ?? ''}`
            }),
            'Enable names with "extensions": { "enable": [...] } in ~/.ultimate/settings.json (this machine) or <project>/.ultimate/settings.json (the host project). Changes apply live with no restart.',
            `The running host uses ${host.projectRoot}/.ultimate/settings.json and ${host.projectRoot}/.ultimate/extensions/; editing these in a separate work checkout does not change the host's configuration or hot-reload its extensions.`,
            '</building_blocks>',
          ].join('\n')
        },
        { tag: false },
      ),
      section('environment', (input) => {
        const cwd = input.env?.cwd ?? input.agent.cwd ?? host.projectRoot
        const os = process.platform === 'darwin' ? 'macOS' : process.platform
        return `OS: ${os} ${process.arch}\nWork checkout (effective cwd): ${cwd}\nHost project: ${host.projectRoot}\nRunning Ultimate host: ${host.ultimateRoot}\nUI: ${host.system().process.url} (shared host)\nDirect project edits to the effective cwd. Host-scoped config and extensions remain loaded from the host project and Ultimate clone; edits in a separate checkout do not hot-reload the running host.`
      }),
    ],
  })
}
