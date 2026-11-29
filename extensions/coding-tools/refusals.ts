import { join, resolve } from 'node:path'
import { parse } from 'unbash'
import type { Command, CompoundList, PipelineNode, Statement } from 'unbash'

const wrappers = new Set(['timeout', 'sudo', 'env', 'nice', 'nohup', 'command', 'exec', 'stdbuf'])
const httpClients = new Set(['curl', 'wget', 'http', 'https', 'xh'])
const secretReaders = new Set([
  'cat',
  'less',
  'more',
  'head',
  'tail',
  'jq',
  'cp',
  'scp',
  'base64',
  'xxd',
  'od',
  'strings',
  'bat',
  'sed',
  'awk',
  'python',
  'python3',
  'node',
])
const longestPoll = 30

const secretStore = (path: string, userHome: string) =>
  new RegExp(
    `^(~|\\$HOME|\\$\\{HOME\\}|${userHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})/\\.ultimate/secrets\\.json$`,
  ).test(path)

export const secretStoreRefusal =
  "~/.ultimate/secrets.json holds the user's secrets, and agents never read, print or copy it. The user manages them in the Secrets panel (⌘K → Secrets): when a tool reports a missing secret, tell the user its name and to add it there."

const literal = (word: Command['args'][number] | Command['name']) =>
  (word?.text ?? '').replace(/^"(.*)"$/, '$1')

function program(command: Command) {
  const all = [command.name, ...command.args].map(literal)
  if (all[0] === 'command' && /^-[vV]$/.test(all[1] ?? '')) return []
  let index = 0
  while (wrappers.has(all[index] ?? '')) {
    index++
    while (/^(-|\d|\w+=)/.test(all[index] ?? '')) index++
  }
  return all.slice(index)
}

const restartUrl =
  /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\]|[\w.-]+)(:\d+)?\/api\/restart\/?$/

function seconds(duration: string) {
  const match = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(duration)
  if (!match) return undefined
  return Number(match[1]) * { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[match[2]]!
}

function commandRefusal(
  command: Command,
  flags: { interruptible?: boolean; background?: boolean },
  userHome: string,
): string | undefined {
  const [name = '', ...args] = program(command)
  if (name === 'pkill' || name === 'killall' || (name === 'fuser' && args.includes('-k')))
    return `\`${name}\` stops processes by name or port, which hits other conversations' servers or Ultimate itself. Stop a process you started in the background with the kill command its start returned (\`kill -- -<pgid>\`); leave processes you did not start alone.`
  if (httpClients.has(name) && args.some((arg) => restartUrl.test(arg.replace(/^'(.*)'$/, '$1'))))
    return 'Restarting the host through `/api/restart` skips the checks the `restart` tool makes. Call the `restart` tool instead, after the change has landed in the running clone.'
  if (name === 'sleep' && !flags.interruptible && !flags.background) {
    const total = args.reduce((sum, arg) => sum + (seconds(arg) ?? 0), 0)
    if (total > longestPoll)
      return `A sleep of ${total} s blocks steering for that long. To wait or poll, pass \`interruptible: true\` and sleep at most ${longestPoll} s per check; for a long-running process, start it with \`background: true\`.`
  }
  const inputs = command.redirects.flatMap((redirect) =>
    redirect.type === 'Redirect' && redirect.operator === '<' && redirect.target
      ? [literal(redirect.target)]
      : [],
  )
  if (
    [...(secretReaders.has(name) ? args : []), ...inputs].some((path) =>
      secretStore(path, userHome),
    )
  )
    return secretStoreRefusal
  return undefined
}

function nodeRefusal(
  node: PipelineNode | CompoundList | Statement,
  flags: { interruptible?: boolean; background?: boolean },
  userHome: string,
): string | undefined {
  const each = (nodes: readonly (PipelineNode | CompoundList | Statement)[]) => {
    for (const child of nodes) {
      const found = nodeRefusal(child, flags, userHome)
      if (found) return found
    }
    return undefined
  }
  switch (node.type) {
    case 'Statement':
      return node.command.type === 'AndOr'
        ? each(node.command.commands)
        : nodeRefusal(node.command, flags, userHome)
    case 'CompoundList':
      return each(node.commands)
    case 'Command':
      return commandRefusal(node, flags, userHome)
    case 'Pipeline':
      return each(node.commands)
    case 'Redirected':
    case 'Time':
    case 'Negation':
      return node.command ? nodeRefusal(node.command, flags, userHome) : undefined
    case 'While':
      return each([node.clause, node.body])
    case 'Subshell':
    case 'BraceGroup':
    case 'For':
    case 'Select':
    case 'ArithmeticFor':
      return nodeRefusal(node.body, flags, userHome)
    case 'If':
      return each([node.clause, node.then, ...(node.else ? [node.else] : [])])
    case 'Case':
      return each(node.items.map((item) => item.body))
    case 'Function':
    case 'Coproc':
      return node.body.type === 'Command'
        ? commandRefusal(node.body, flags, userHome)
        : nodeRefusal(node.body, flags, userHome)
    case 'TestCommand':
    case 'ArithmeticCommand':
    default:
      return undefined
  }
}

export function bashRefusal(
  command: string,
  flags: { interruptible?: boolean; background?: boolean },
  userHome: string,
): string | undefined {
  const script = parse(command)
  if (script.errors?.length) return undefined
  const last = script.commands.at(-1)
  if (last?.background)
    return flags.background
      ? 'With `background: true`, leave out the trailing `&`: the shell would exit at once, and its process group would be stopped with the command in it.'
      : 'A command ending in `&` leaves a process no one stops or hears from. Pass `background: true` instead: it starts the command in its own process group, returns its log and kill command, and wakes you when it ends.'
  for (const statement of script.commands) {
    const found = nodeRefusal(statement, flags, userHome)
    if (found) return found
  }
  return undefined
}

export const readRefusal = (absolutePath: string, userHome: string) =>
  resolve(absolutePath) === join(userHome, '.ultimate/secrets.json')
    ? secretStoreRefusal
    : undefined
