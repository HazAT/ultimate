import type { Context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import {
  defineDoc,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolPark,
} from '@earendil-works/pi-durable'
import { getOrThrow } from '@earendil-works/pi-durable/env'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { parse } from 'unbash'
import type { ExtensionHost } from '../../server/extensions.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

const topics = {
  'write-extension': 'extensions. Use actions, not fetch; import through extension contracts.',
  'solid-ui': 'Solid UI. Read the Solid 2.0 and ui-sdk guides; reuse kit controls.',
}
type SkillName = keyof typeof topics

export const SkillHints = defineDoc<Partial<Record<SkillName, true>>>({
  kind: 'coding-tools.skill-hints',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

type HintApi = Pick<ToolExecutionApi, 'commit' | 'snapshot' | 'conversationId' | 'env'>

function reportFailure(error: unknown) {
  console.error('coding-tools: skill hint check failed:', error)
}

export async function createsExtension(path: string, api: HintApi, context: Context) {
  if (!api.env || !path.includes('extensions/')) return false
  try {
    const absolute = getOrThrow(await api.env.absolutePath(path.replace(/^@/, ''), context))
    const match = /^(.*)\/extensions\/([^/]+)\//.exec(absolute)
    if (!match) return false
    const parent = match[1] || '/'
    const root = basename(parent) === '.ultimate' ? dirname(parent) : parent
    if (
      root !== resolve(api.env.cwd) &&
      !getOrThrow(await api.env.exists(join(root, '.git'), context))
    )
      return false
    return !getOrThrow(await api.env.exists(join(parent, 'extensions', match[2]), context))
  } catch (error) {
    reportFailure(error)
    return false
  }
}

function shellReads(source: string, cwd: string) {
  if (!source.includes('SKILL.md')) return []
  const script = parse(source)
  if (script.errors?.length) return []
  const paths: string[] = []
  for (const { command, background } of script.commands) {
    if (background || (command.type === 'AndOr' && command.operators.includes('||'))) continue
    for (const step of command.type === 'AndOr' ? command.commands : [command]) {
      for (const call of step.type === 'Pipeline' ? step.commands : [step]) {
        if (call.type !== 'Command') continue
        const name = basename(call.name?.value ?? '')
        if (name !== 'cd' && name !== 'cat' && name !== 'sed') continue
        const args = call.args.flatMap((arg) =>
          arg.type === 'Word'
            ? [
                resolve(
                  cwd,
                  arg.text.startsWith('~/') ? join(homedir(), arg.value.slice(2)) : arg.value,
                ),
              ]
            : [],
        )
        if (name === 'cd') {
          if (step.type !== 'Pipeline' && args.length === 1) cwd = args[0]
        } else {
          paths.push(...args.filter((path) => basename(path) === 'SKILL.md'))
        }
      }
    }
  }
  return paths
}

export function skillHints(discover: ExtensionHost['skills']) {
  async function mark(names: SkillName[], api: HintApi, context: Context) {
    return api.commit(async (tx) => {
      const seen = await tx.doc(SkillHints, api.conversationId)
      return names.filter((name) => {
        if (seen[name]) return false
        seen[name] = true
        return true
      })
    }, context)
  }

  async function recordReads(paths: string[], api: HintApi, context: Context) {
    if (!paths.length || !api.env) return
    const names = discover(api.env.cwd).flatMap(({ name, filePath }) =>
      Object.hasOwn(topics, name) && paths.includes(filePath) ? [name as SkillName] : [],
    )
    if (names.length) await mark(names, api, context)
  }

  return {
    read: (path: string, api: HintApi, context: Context) =>
      recordReads(basename(path) === 'SKILL.md' ? [path] : [], api, context).catch(reportFailure),
    async bash(command: string, api: HintApi, context: Context) {
      try {
        if (api.env) await recordReads(shellReads(command, api.env.cwd), api, context)
      } catch (error) {
        reportFailure(error)
      }
    },
    async afterChange<Details extends JsonValue>(
      result: ToolExecutionResult<Details> | ToolPark,
      path: string,
      newExtension: boolean,
      api: HintApi,
      context: Context,
    ): Promise<ToolExecutionResult<Details> | ToolPark> {
      if (result.kind || result.isError || !result.output || !api.env) return result
      const [text, ...rest] = result.output
      if (text?.type !== 'text') return result
      const candidates: SkillName[] = []
      if (newExtension) candidates.push('write-extension')
      if (path.endsWith('.solid.tsx')) candidates.push('solid-ui')
      if (!candidates.length) return result
      try {
        const seen = await api.snapshot(SkillHints, api.conversationId, context)
        const pending = candidates.filter((name) => !seen?.[name])
        if (!pending.length) return result
        const discovered = new Map(
          discover(api.env.cwd)
            .filter((skill) => !skill.disableModelInvocation)
            .map(({ name, filePath }) => [name, filePath]),
        )
        const available = pending.filter((name) => discovered.has(name))
        if (!available.length) return result
        const claimed = await mark(available, api, context)
        if (!claimed.length) return result
        const hint = claimed
          .map(
            (name) =>
              `\nBefore going on, read ${discovered.get(name)}: it carries the rules this project expects for ${topics[name]}`,
          )
          .join('')
        return {
          ...result,
          output: [{ ...text, text: text.text + hint }, ...rest],
        }
      } catch (error) {
        reportFailure(error)
        return result
      }
    },
  }
}
