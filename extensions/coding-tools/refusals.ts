import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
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

function seconds(duration: string) {
  const match = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(duration)
  if (!match) return undefined
  return Number(match[1]) * { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[match[2]]!
}

const deleters = new Set(['rm', 'rmdir', 'unlink', 'mv'])
const shells = new Set(['sh', 'bash', 'zsh', 'dash'])
const findActions = new Set(['-exec', '-execdir', '-ok', '-okdir'])
const findOptions = /^-(?!follow$)([HLPEXdsx]*f.*|[HLPEXdsx]+|O\d)$/
const findOperands = new Set(['-name', '-iname', '-path', '-ipath', '-regex', '-iregex', '-lname'])

type Scope = { homes: readonly string[]; cwds: Set<string | undefined>; lost?: boolean }
const mostCwds = 16
const forked = (scope: Scope): Scope => ({ ...scope, cwds: new Set(scope.cwds) })

function deleteTargets(args: readonly string[], words: readonly Word[]) {
  const end = args.includes('--') ? args.indexOf('--') : args.length
  return words.filter((_, index) => index > end || (index < end && !args[index].startsWith('-')))
}

const here: Word = { type: 'Word', text: '.', value: '.', pos: 0, end: 0 }

function targets(
  name: string,
  words: readonly Word[],
): { found: Word[]; follows?: string; attached?: string } {
  const args = words.map((word) => word.value)
  if (deleters.has(name)) return { found: deleteTargets(args, words) }
  if (name !== 'find') return { found: [] }
  let start = 0
  let follows: string | undefined
  const roots: Word[] = []
  for (; start < args.length; start++) {
    const arg = args[start]
    if (arg === '-D') start++
    else if (arg === '--') {
      start++
      break
    } else if (findOptions.test(arg)) {
      for (let at = 1; at < arg.length; at++) {
        const flag = arg[at]
        if ('HLP'.includes(flag)) follows = flag === 'L' ? arg : undefined
        if (flag !== 'f') continue
        const rest = arg.slice(at + 1)
        if (rest && words[start].parts?.some((part) => part.type !== 'Literal'))
          return { found: [], attached: words[start].text }
        roots.push(
          rest ? { ...words[start], value: rest, text: rest, parts: undefined } : words[++start],
        )
        break
      }
    } else break
  }
  const stop = args.findIndex((arg, index) => index >= start && /^[-(!]/.test(arg))
  roots.push(...words.slice(start, stop === -1 ? undefined : stop))
  const found: Word[] = []
  let deletes = false
  for (let index = stop === -1 ? args.length : stop; index < args.length; index++) {
    const arg = args[index]
    if (findOperands.has(arg)) index++
    if (arg === '-follow') follows = arg
    if (arg === '-delete') deletes = true
    if (!findActions.has(arg)) continue
    const close = args.findIndex(
      (one, at) => at > index && (one === ';' || (one === '+' && args[at - 1] === '{}')),
    )
    const range = [index + 2, close === -1 ? args.length : close] as const
    index = range[1]
    if (!deleters.has(basename(args[range[0] - 1] ?? ''))) continue
    deletes = true
    found.push(
      ...deleteTargets(args.slice(...range), words.slice(...range)).filter(
        (word) => word.value !== '{}',
      ),
    )
  }
  if (!deletes) return { found: [] }
  if (!roots.length) roots.push(here)
  return { found: [...roots, ...found].filter(Boolean), follows }
}

const canonical = (path: string) =>
  path
    .replace(/^\/System\/Volumes\/Data(?=\/)/, '')
    .replace(/^\/(etc|var|tmp)(?=\/|$)/, '/private/$1')

function physical(path: string) {
  let real = '/'
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') real = dirname(real)
    else {
      const next = join(real, segment)
      real = existsSync(next) ? realpathSync.native(next) : next
    }
  }
  return canonical(real)
}

const underHome = [
  ['Library'],
  ['Library', 'Caches'],
  ['Library', 'Developer', 'CoreSimulator', 'Devices'],
  ['Library', 'Developer', 'Xcode', 'DerivedData'],
] as const

function protectedRoot(real: string, home: string) {
  const within = (root: string) => real === root || real.startsWith(`${root}/`)
  const [library, caches, devices, derived] = underHome.map((parts) => join(home, ...parts))
  if (
    within(caches) ||
    (within(devices) && real !== devices) ||
    (within(derived) && real !== derived)
  )
    return undefined
  if (within(library)) return library
  if (within('/private/tmp') || within('/private/var/folders')) return undefined
  return ['/Library', '/Applications', '/System', '/usr', '/private'].find(within)
}

function knownPrefix(
  parts: readonly WordPart[],
  home: string,
  cwd: string | undefined,
  quoted: boolean,
): { text: string; complete: boolean; glob?: boolean } {
  let text = ''
  for (const [index, part] of parts.entries()) {
    if (part.type === 'DoubleQuoted') {
      const inner = knownPrefix(part.parts, home, cwd, true)
      text += inner.text
      if (!inner.complete) return { text, complete: false, glob: inner.glob }
      continue
    }
    if (part.type === 'Literal' && !quoted && /[*?[]/.test(part.value)) {
      const glob = expanded(part, home, quoted, index === 0) ?? ''
      return { text: text + glob.slice(0, glob.search(/[*?[]/)), complete: false, glob: true }
    }
    const piece =
      cwd && /^\$\{?PWD\}?$/.test(part.text) ? cwd : expanded(part, home, quoted, index === 0)
    if (piece === undefined) return { text, complete: false }
    text += piece
  }
  return { text, complete: true }
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'

function reached(word: Word, home: string, cwd: string | undefined, follows: boolean) {
  const parts = word.parts ?? [{ type: 'Literal', value: word.value, text: word.text } as WordPart]
  const { text, complete, glob } = knownPrefix(parts, home, cwd, false)
  if ((!text.startsWith('/') && !cwd) || (!text && !glob)) return undefined
  const path = text.startsWith('/') ? text : `${cwd}/${text}`
  const realHome = physical(home)
  const check = (real: string) =>
    real === '/' || real === realHome ? real : protectedRoot(real, realHome)
  if (!complete) {
    const partial = path.endsWith('/') ? '' : basename(path)
    const real = physical(path.endsWith('/') ? path : parentOf(path))
    if (real === '/') return real
    if (!partial || (real === realHome && 'library'.startsWith(partial.toLowerCase())))
      return check(real) ?? (real === realHome ? join(real, 'Library') : undefined)
    return check(join(real, partial))
  }
  const link = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()
  if (!link) return check(physical(path))
  return (
    check(canonical(join(physical(parentOf(path)), basename(path)))) ??
    (follows ? check(physical(path)) : undefined)
  )
}

const guarded = (part: WordPart) =>
  part.type === 'ParameterExpansion' &&
  part.operation?.type === 'Default' &&
  (part.operation.operator === ':?' ||
    (/^:[-=]$/.test(part.operation.operator) &&
      part.operation.operand.value !== '' &&
      (part.operation.operand.parts ?? []).every(
        (one) => one.type === 'Literal' || one.type === 'SingleQuoted',
      )))

const alwaysSet = /^\$\{?(HOME|PWD)\}?$/
const expansions = new Set(['SimpleExpansion', 'ParameterExpansion', 'CommandExpansion'])

function unguardedStart(word: Word) {
  const parts = word.parts ?? []
  const quoted = parts[0]?.type === 'DoubleQuoted' ? parts[0].parts : undefined
  const first = quoted ? quoted[0] : parts[0]
  const next = quoted ? (quoted[1] ?? parts[1]) : parts[1]
  if (!first || !expansions.has(first.type) || guarded(first) || alwaysSet.test(first.text))
    return undefined
  return next && /^["']?\//.test(next.text) ? first : undefined
}

function deletionRefusal(name: string, words: readonly Word[], scope: Scope) {
  const { found, follows, attached } = targets(name, words)
  if (attached)
    return `Refused \`find ${attached}\`: the guard cannot read a quoted or expanded root attached to \`-f\`. Pass the root as its own argument: \`find -f <root> …\` or \`find <root> …\`.`
  if (found.length && follows)
    return `Refused \`find ${follows}\` with a deletion: it follows every symlink below the search root, so it can delete inside a protected folder a link points to. Drop the \`L\`/\`-follow\`; find then deletes links, not what they point to.`
  for (const word of found) {
    const start = unguardedStart(word)
    if (start) {
      const variable =
        start.type === 'ParameterExpansion'
          ? start.parameter
          : start.type === 'SimpleExpansion'
            ? start.text.slice(1)
            : undefined
      const safe = variable
        ? `\`${word.text.replace(start.text, `\${${variable}:?}`)}\``
        : `\`DIR=${start.text}\` first, then \`${word.text.replace(start.text, '${DIR:?}')}\``
      return `Refused \`${name} ${word.text}\`: when \`${start.text}\` is empty (unset, or a command that failed and printed nothing), this deletes \`${word.text.replace(start.text, '').replaceAll('"', '')}\` from \`/\`, as an agent once emptied /Library/Application Support. Use ${safe}: the shell then stops with an error instead.`
    }
    const parts = word.parts ?? [
      { type: 'Literal', value: word.value, text: word.text } as WordPart,
    ]
    const absolute = scope.homes.every((home) =>
      knownPrefix(parts, home, undefined, false).text.startsWith('/'),
    )
    if (scope.lost && !absolute)
      return `Refused \`${name} ${word.text}\`: the command changes directory too often to tell where this relative path points. Split it into separate calls, or give the target as an absolute path.`
    for (const home of scope.homes) {
      const root = [...scope.cwds]
        .map((cwd) => reached(word, home, cwd, name === 'find' || name === 'mv'))
        .find(Boolean)
      if (root)
        return `Refused \`${name} ${word.text}\`: it reaches \`${root}\`, which holds the system or the user's own data, and agents never delete or move anything there (only ~/Library/Caches, Xcode's DerivedData, simulator devices under ~/Library/Developer/CoreSimulator/Devices/<udid>, /tmp and /var/folders are open). If it really has to go, show the user the exact command and let them run it.`
    }
  }
  return undefined
}

function changedDirectory(name: string, words: readonly Word[], scope: Scope) {
  if (name !== 'cd' && name !== 'pushd') return
  const operand = words.find((word) => !word.value.startsWith('-'))
  const text = operand ? pathOf(operand, scope.homes[0] ?? '/') : scope.homes[0]
  const moved = Array.from(scope.cwds, (cwd) =>
    text === undefined || (!text.startsWith('/') && !cwd) ? undefined : resolve(cwd ?? '/', text),
  )
  for (const cwd of moved) scope.cwds.add(cwd)
  if (scope.cwds.size > mostCwds) {
    scope.cwds = new Set([undefined])
    scope.lost = true
  }
}

function commandRefusal(
  command: Command,
  flags: { interruptible?: boolean; background?: boolean },
  scope: Scope,
): string | undefined {
  const { homes } = scope
  const all = program(command)
  const [name = '', ...args] = all
  const words = command.args.slice(command.args.length - args.length)
  const plain = words.flatMap((word) => (word.type === 'Word' ? [word] : []))
  const deletion = deletionRefusal(basename(name), plain, scope)
  if (deletion) return deletion
  changedDirectory(name, plain, scope)
  const inline = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/.test(arg))
  if (shells.has(basename(name)) && inline !== -1 && args[inline + 1] !== undefined) {
    const found = refusalIn(args[inline + 1], flags, forked(scope))
    if (found) return found
  }
  if (
    ((name === 'pkill' || name === 'killall') && !args.some((arg) => probes.has(arg))) ||
    (name === 'fuser' && args.includes('-k'))
  )
    return `\`${name}\` stops processes by name or port, which hits other conversations' servers or Ultimate itself. Stop a process you started with \`background: true\` by its process group: \`kill -- -<pgid>\`, with the pgid from that call's result (\`Started in the background as process group <pgid>\`); leave processes you did not start alone.`
  if (httpClients.has(name) && /^\/api\/restart\/?$/.test(onlyRequestUrl(args)?.pathname ?? ''))
    return 'Restarting the host through `/api/restart` skips the checks the `restart` tool makes. Call the `restart` tool instead, after the change has landed in the running clone.'
  if (name === 'sleep' && !flags.interruptible && !flags.background) {
    const total = args.reduce((sum, arg) => sum + (seconds(arg) ?? 0), 0)
    if (total > longestPoll)
      return `A sleep of ${total} s blocks steering for that long. To wait or poll, pass \`interruptible: true\` and sleep at most ${longestPoll} s per check; for a long-running process, start it with \`background: true\` and end your turn: its exit wakes you.`
  }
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
  flags: { interruptible?: boolean; background?: boolean },
  scope: Scope,
): string | undefined {
  const each = (nodes: readonly (PipelineNode | CompoundList | Statement)[]) => {
    for (const child of nodes) {
      const found = nodeRefusal(child, flags, scope)
      if (found) return found
    }
    return undefined
  }
  switch (node.type) {
    case 'Statement':
      return node.command.type === 'AndOr'
        ? each(node.command.commands)
        : nodeRefusal(node.command, flags, scope)
    case 'CompoundList':
      return each(node.commands)
    case 'Command':
      return commandRefusal(node, flags, scope)
    case 'Pipeline':
      return each(node.commands)
    case 'Redirected':
    case 'Time':
    case 'Negation':
      return node.command ? nodeRefusal(node.command, flags, scope) : undefined
    case 'While':
      return each([node.clause, node.body])
    case 'Subshell':
      return nodeRefusal(node.body, flags, forked(scope))
    case 'BraceGroup':
    case 'For':
    case 'Select':
    case 'ArithmeticFor':
      return nodeRefusal(node.body, flags, scope)
    case 'If':
      return each([node.clause, node.then, ...(node.else ? [node.else] : [])])
    case 'Case':
      return each(node.items.map((item) => item.body))
    case 'Function':
    case 'Coproc':
      return node.body.type === 'Command'
        ? commandRefusal(node.body, flags, scope)
        : nodeRefusal(node.body, flags, scope)
    case 'TestCommand':
    case 'ArithmeticCommand':
    default:
      return undefined
  }
}

function refusalIn(
  command: string,
  flags: { interruptible?: boolean; background?: boolean },
  scope: Scope,
): string | undefined {
  const script = parse(command)
  if (script.errors?.length) return undefined
  const last = script.commands.at(-1)
  if (last?.background)
    return flags.background
      ? 'With `background: true`, leave out the trailing `&`: the shell would exit at once, and its process group would be stopped with the command in it.'
      : 'A command ending in `&` leaves a process no one stops or hears from. Pass `background: true` instead: it starts the command in its own process group, returns its log and kill command, and wakes you when it ends.'
  for (const statement of script.commands) {
    const found = nodeRefusal(statement, flags, scope)
    if (found) return found
  }
  return undefined
}

export const bashRefusal = (
  command: string,
  flags: { interruptible?: boolean; background?: boolean },
  homes: readonly string[],
  cwd?: string,
) => refusalIn(command, flags, { homes, cwds: new Set([cwd]) })

export const readRefusal = (absolutePath: string, homes: readonly string[]) =>
  secretStores(homes).has(resolve(absolutePath)) ? secretStoreRefusal : undefined

export const urlReadRefusal = (path: string) =>
  /^https?:\/\//i.test(path)
    ? `${path} is a URL: read opens local files only. Fetch it with web_fetch when that tool is available, or with curl in bash.`
    : undefined
