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
  'mv',
  'install',
  'tee',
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

type Word = NonNullable<Command['name']>
type WordPart = NonNullable<Word['parts']>[number]

function expanded(
  part: WordPart,
  home: string,
  quoted: boolean,
  first: boolean,
): string | undefined {
  switch (part.type) {
    case 'Literal':
      return !quoted && first && /^~(\/|$)/.test(part.text)
        ? home + part.value.slice(1)
        : part.value
    case 'SingleQuoted':
      return part.value
    case 'DoubleQuoted':
      return joined(part.parts, home, true)
    case 'SimpleExpansion':
    case 'ParameterExpansion':
      return /^\$\{?HOME\}?$/.test(part.text) ? home : undefined
    case 'AnsiCQuoted':
    case 'ArithmeticExpansion':
    case 'BraceExpansion':
    case 'CommandExpansion':
    case 'ExtendedGlob':
    case 'LocaleString':
    case 'ProcessSubstitution':
    default:
      return undefined
  }
}

function joined(parts: readonly WordPart[], home: string, quoted: boolean) {
  let text = ''
  for (const [index, part] of parts.entries()) {
    const piece = expanded(part, home, quoted, index === 0)
    if (piece === undefined) return undefined
    text += piece
  }
  return text
}

const pathOf = (word: Word, home: string) =>
  word.parts
    ? joined(word.parts, home, false)
    : expanded(
        { type: 'Literal', value: word.value, text: word.text } as WordPart,
        home,
        false,
        true,
      )

const secretStores = (homes: readonly string[]) =>
  new Set(homes.map((home) => join(home, '.ultimate/secrets.json')))

const readsStore = (word: Word, homes: readonly string[]) =>
  homes.some((home) => {
    const path = pathOf(word, home)
    return path !== undefined && path.startsWith('/') && secretStores(homes).has(resolve(path))
  })

export const secretStoreRefusal =
  "~/.ultimate/secrets.json holds the user's secrets, and agents never read, print, copy or write it: a hand-written entry can break every secret. The user manages them in the Secrets panel (⌘K → Secrets), whose set action is the user's alone: when a tool reports a missing or unreadable secret, tell the user its name and to set it there."

const literal = (word: Command['args'][number] | Command['name']) =>
  word?.type === 'Word' ? word.value : (word?.text ?? '')

const jqFlags =
  /^(-[nrcjaesSCM]+|--(null-input|raw-output|compact-output|join-output|ascii-output|exit-status|slurp|sort-keys|color-output|monochrome-output|tab))$/

function jqArgumentValue(args: readonly string[], target: number) {
  for (let index = 0; index < target; index++) {
    const arg = args[index]
    if (/^--(arg|argjson)$/.test(arg)) {
      if (index + 2 === target) return true
      index += 2
    } else if (arg.startsWith('-') && !jqFlags.test(arg)) return false
  }
  return false
}

function lookup(args: readonly string[]) {
  for (const arg of args) {
    if (!arg.startsWith('-')) return false
    if (/[vV]/.test(arg)) return true
  }
  return false
}

function program(command: Command) {
  const all = [command.name, ...command.args].map(literal)
  if (all[0] === 'command' && lookup(all.slice(1))) return []
  let index = 0
  while (wrappers.has(all[index] ?? '')) {
    index++
    while (/^(-|\d|\w+=)/.test(all[index] ?? '')) index++
  }
  return all.slice(index)
}

const plainFlags = new Set([
  '-s',
  '-S',
  '-sS',
  '-f',
  '-fsS',
  '-v',
  '-q',
  '-L',
  '--silent',
  '--fail',
])

function onlyRequestUrl(args: readonly string[]) {
  const operands: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (/^(-X|--request)$/.test(arg) && /^[A-Z]+$/.test(args[index + 1] ?? '')) index++
    else if (plainFlags.has(arg)) continue
    else if (arg.startsWith('-')) return undefined
    else operands.push(arg)
  }
  if (operands.length !== 1) return undefined
  try {
    return new URL(/^https?:\/\//.test(operands[0]) ? operands[0] : `http://${operands[0]}`)
  } catch {
    return undefined
  }
}

const probes = new Set(['-V', '--version', '-h', '--help', '-l', '--list'])
const lookups = new Set(['ps', 'pgrep', 'pidof', 'lsof', 'fuser'])
const xargsValues =
  /^(-[nIPLsdEa]|--(max-args|replace|max-procs|max-lines|max-chars|delimiter|eof|arg-file))$/

type Flags = { interruptible?: boolean; background?: boolean; fromLookup?: boolean }

const runsLookup = (node: PipelineNode | Statement): boolean =>
  node.type === 'Statement'
    ? node.command.type === 'AndOr'
      ? node.command.commands.some(runsLookup)
      : runsLookup(node.command)
    : node.type === 'Pipeline'
      ? node.commands.some(runsLookup)
      : node.type === 'Command' && lookups.has(program(node)[0] ?? '')

const substitutesLookup = (parts: readonly WordPart[] = []): boolean =>
  parts.some((part) =>
    part.type === 'DoubleQuoted'
      ? substitutesLookup(part.parts)
      : part.type === 'CommandExpansion' && !!part.script?.commands.some(runsLookup),
  )

function xargsKill(args: readonly string[]) {
  let index = 0
  while (args[index]?.startsWith('-')) index += xargsValues.test(args[index]) ? 2 : 1
  return args[index] === 'kill' ? args.slice(index + 1) : undefined
}

function seconds(duration: string) {
  const match = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(duration)
  if (!match) return undefined
  return Number(match[1]) * { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[match[2]]!
}

const root = /^\/+$/

function findPaths(args: readonly string[]) {
  let index = 0
  while (/^-[HLP]+$|^-O\d*$/.test(args[index] ?? '') || args[index] === '-D')
    index += args[index] === '-D' ? 2 : 1
  const paths: string[] = []
  while (index < args.length && !/^[-(!,]/.test(args[index])) paths.push(args[index++])
  return paths
}

function searchPaths(args: readonly string[], noPattern: boolean) {
  const positional: string[] = []
  let patternGiven = noPattern
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--') {
      positional.push(...args.slice(index + 1))
      break
    }
    if (/^(-[a-zA-Z]*[ef]|--(regexp|file))$/.test(arg)) {
      patternGiven = true
      index++
    } else if (/^--(regexp|file)=/.test(arg)) patternGiven = true
    else if (!arg.startsWith('-')) positional.push(arg)
  }
  return patternGiven ? positional : positional.slice(1)
}

function walksRoot(name: string, args: readonly string[]) {
  if (name === 'find') return findPaths(args).some((path) => root.test(path))
  if (name === 'rg')
    return searchPaths(args, args.includes('--files')).some((path) => root.test(path))
  if (
    name === 'grep' &&
    args.some((arg) => /^(-[a-zA-Z]*[rR][a-zA-Z]*|--(dereference-)?recursive)$/.test(arg))
  )
    return searchPaths(args, false).some((path) => root.test(path))
  return false
}

function commandRefusal(
  command: Command,
  flags: Flags,
  homes: readonly string[],
): string | undefined {
  const all = program(command)
  const [name = '', ...args] = all
  const killArgs = name === 'kill' ? args : name === 'xargs' ? xargsKill(args) : undefined
  const killsLookup =
    killArgs !== undefined &&
    !killArgs.includes('-0') &&
    (flags.fromLookup ||
      (name === 'kill' &&
        command.args.some((word) => word.type === 'Word' && substitutesLookup(word.parts))))
  if (
    ((name === 'pkill' || name === 'killall') && !args.some((arg) => probes.has(arg))) ||
    (name === 'fuser' && args.includes('-k')) ||
    killsLookup
  )
    return `${killsLookup ? '`kill` on PIDs from a process lookup' : `\`${name}\``} stops processes by name or port, which hits other conversations' servers or Ultimate itself. Stop a process you started with \`background: true\` by its process group: \`kill -- -<pgid>\`, with the pgid from that call's result (\`Started in the background as process group <pgid>\`); leave processes you did not start alone.`
  if (httpClients.has(name) && /^\/api\/restart\/?$/.test(onlyRequestUrl(args)?.pathname ?? ''))
    return 'Restarting the host through `/api/restart` skips the checks the `restart` tool makes. Call the `restart` tool instead, after the change has landed in the running clone.'
  if (name === 'sleep' && !flags.interruptible && !flags.background) {
    const total = args.reduce((sum, arg) => sum + (seconds(arg) ?? 0), 0)
    if (total > longestPoll)
      return `A sleep of ${total} s blocks steering for that long. To wait or poll, pass \`interruptible: true\` and sleep at most ${longestPoll} s per check; for a long-running process, start it with \`background: true\` and end your turn: its exit wakes you.`
  }
  if (walksRoot(name, args))
    return `\`${name}\` over \`/\` walks the whole filesystem and runs into the bash timeout before it finds anything. Search a scoped path instead (the project, \`~\`, a known prefix such as \`/usr/local\` or \`/opt\`), list the project's files with \`git ls-files\`, or find a program with \`command -v\`.`
  const words = command.args.slice(command.args.length - args.length)
  const operands = !secretReaders.has(name)
    ? []
    : name === 'jq'
      ? words.filter((_, index) => !jqArgumentValue(args, index))
      : words
  const inputs = command.redirects.flatMap((redirect) =>
    redirect.type === 'Redirect' && redirect.target ? [redirect.target] : [],
  )
  if ([...operands, ...inputs].some((word) => word.type === 'Word' && readsStore(word, homes)))
    return secretStoreRefusal
  return undefined
}

function nodeRefusal(
  node: PipelineNode | CompoundList | Statement,
  flags: Flags,
  homes: readonly string[],
): string | undefined {
  const each = (nodes: readonly (PipelineNode | CompoundList | Statement)[]) => {
    for (const child of nodes) {
      const found = nodeRefusal(child, flags, homes)
      if (found) return found
    }
    return undefined
  }
  switch (node.type) {
    case 'Statement':
      return node.command.type === 'AndOr'
        ? each(node.command.commands)
        : nodeRefusal(node.command, flags, homes)
    case 'CompoundList':
      return each(node.commands)
    case 'Command':
      return commandRefusal(node, flags, homes)
    case 'Pipeline': {
      let fromLookup = flags.fromLookup
      for (const child of node.commands) {
        const found = nodeRefusal(child, { ...flags, fromLookup }, homes)
        if (found) return found
        fromLookup ||= runsLookup(child)
      }
      return undefined
    }
    case 'Redirected':
    case 'Time':
    case 'Negation':
      return node.command ? nodeRefusal(node.command, flags, homes) : undefined
    case 'While':
      return each([node.clause, node.body])
    case 'Subshell':
    case 'BraceGroup':
    case 'For':
    case 'Select':
    case 'ArithmeticFor':
      return nodeRefusal(node.body, flags, homes)
    case 'If':
      return each([node.clause, node.then, ...(node.else ? [node.else] : [])])
    case 'Case':
      return each(node.items.map((item) => item.body))
    case 'Function':
    case 'Coproc':
      return node.body.type === 'Command'
        ? commandRefusal(node.body, flags, homes)
        : nodeRefusal(node.body, flags, homes)
    case 'TestCommand':
    case 'ArithmeticCommand':
    default:
      return undefined
  }
}

export function bashRefusal(
  command: string,
  flags: { interruptible?: boolean; background?: boolean },
  homes: readonly string[],
): string | undefined {
  const script = parse(command)
  if (script.errors?.length) return undefined
  const last = script.commands.at(-1)
  if (last?.background)
    return flags.background
      ? 'With `background: true`, leave out the trailing `&`: the shell would exit at once, and its process group would be stopped with the command in it.'
      : 'A command ending in `&` leaves a process no one stops or hears from. Pass `background: true` instead: it starts the command in its own process group, returns its log and kill command, and wakes you when it ends.'
  for (const statement of script.commands) {
    const found = nodeRefusal(statement, flags, homes)
    if (found) return found
  }
  return undefined
}

export const readRefusal = (absolutePath: string, homes: readonly string[]) =>
  secretStores(homes).has(resolve(absolutePath)) ? secretStoreRefusal : undefined

export const urlReadRefusal = (path: string) =>
  /^https?:\/\//i.test(path)
    ? `${path} is a URL: read opens local files only. Fetch it with web_fetch when that tool is available, or with curl in bash.`
    : undefined
