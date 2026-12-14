import { parse } from 'unbash'
import type { Command, CompoundList, PipelineNode, Statement } from 'unbash'

const wrappers = new Set([
  'timeout',
  'sudo',
  'env',
  'nice',
  'nohup',
  'command',
  'exec',
  'stdbuf',
  'npx',
  'bunx',
])
const packageManagers = new Set(['pnpm', 'npm', 'yarn', 'bun'])
const flagsWithValue = new Set(['-C', '--dir', '--prefix', '--cwd', '-F', '--filter', '-w'])
const envFlagsWithValue = new Set(['-u', '--unset'])

const literal = (word: Command['args'][number] | Command['name']) =>
  word?.type === 'Word' ? word.value : (word?.text ?? '')

function program(command: Command) {
  const all = [command.name, ...command.args].map(literal)
  let index = 0
  while (wrappers.has(all[index] ?? '')) {
    const wrapper = all[index++]
    while (/^(-|\d|\w+=)/.test(all[index] ?? ''))
      index += wrapper === 'env' && envFlagsWithValue.has(all[index]) ? 2 : 1
  }
  return all.slice(index)
}

function operands(manager: string, args: readonly string[]) {
  const found: string[] = []
  for (let index = 0; index < args.length; index++) {
    const pnpmWorkspaceRoot = manager === 'pnpm' && args[index] === '-w'
    if (flagsWithValue.has(args[index]) && !pnpmWorkspaceRoot) index++
    else if (!args[index].startsWith('-')) found.push(args[index])
  }
  return found
}

const isTestScript = (name = '') => name === 'test' || name.startsWith('test:')

function runsTests([name = '', ...args]: readonly string[]): boolean {
  if (packageManagers.has(name)) {
    const [sub, script] = operands(name, args)
    if (!sub) return false
    if (isTestScript(sub) || (sub === 'run' && isTestScript(script))) return true
    const rest = args.slice(args.indexOf(sub) + 1)
    return runsTests(sub === 'exec' || sub === 'dlx' ? rest : [sub, ...rest])
  }
  if (name === 'vitest' || name === 'pytest') return true
  if (name === 'uv') {
    const rest = args.slice(args.indexOf('run') + 1)
    return (
      args.includes('run') && runsTests(rest.slice(rest.findIndex((arg) => !arg.startsWith('-'))))
    )
  }
  if (/^python3?$/.test(name)) {
    const module = args.findIndex((arg) => !arg.startsWith('-'))
    return args[module - 1] === '-m' && (args[module] === 'pytest' || args[module] === 'unittest')
  }
  if (name === 'vp') return operands(name, args)[0] === 'test'
  if (name === 'node') {
    const script = args.findIndex((arg) => !arg.startsWith('-'))
    const flags = script === -1 ? args : args.slice(0, script)
    return flags.includes('--test') || /(^|\/)scripts\/test\.ts$/.test(args[script] ?? '')
  }
  return false
}

type Node = PipelineNode | CompoundList | Statement

function commands(node: Node): Command[] {
  const each = (nodes: readonly Node[]) => nodes.flatMap(commands)
  switch (node.type) {
    case 'Statement':
      return node.command.type === 'AndOr' ? each(node.command.commands) : commands(node.command)
    case 'CompoundList':
      return each(node.commands)
    case 'Command':
      return [node]
    case 'Pipeline':
      return each(node.commands)
    case 'Redirected':
    case 'Time':
    case 'Negation':
      return node.command ? commands(node.command) : []
    case 'While':
      return each([node.clause, node.body])
    case 'Subshell':
    case 'BraceGroup':
    case 'For':
    case 'Select':
    case 'ArithmeticFor':
      return commands(node.body)
    case 'If':
      return each([node.clause, node.then, ...(node.else ? [node.else] : [])])
    case 'Case':
      return each(node.items.map((item) => item.body))
    case 'Function':
    case 'Coproc':
      return commands(node.body)
    case 'TestCommand':
    case 'ArithmeticCommand':
    default:
      return []
  }
}

const expands = /[$`]|[<>]\(/

function plain(command: Command, source: string) {
  return (
    !command.redirects.length &&
    command.prefix.every((item) => item.type === 'Assignment' && item.value.type === 'Word') &&
    !expands.test(source.slice(command.pos, command.end))
  )
}

function cdInto(node: Statement['command'], found: Command, source: string) {
  if (node.type !== 'AndOr' || node.operators.join() !== '&&' || node.commands[1] !== found)
    return undefined
  const [cd] = node.commands
  if (
    cd.type !== 'Command' ||
    literal(cd.name) !== 'cd' ||
    cd.args.length !== 1 ||
    cd.prefix.length
  )
    return undefined
  return plain(cd, source) ? literal(cd.args[0]) : undefined
}

export function testCommand(
  source: string,
): { matched: string; alone: boolean; dir?: string } | undefined {
  const script = parse(source)
  if (script.errors?.length) return undefined
  const found = script.commands.flatMap(commands).find((command) => runsTests(program(command)))
  if (!found) return undefined
  const [statement] = script.commands
  const dir = cdInto(statement.command, found, source)
  return {
    matched: source.slice(found.pos, found.end),
    alone:
      script.commands.length === 1 &&
      !statement.background &&
      (statement.command === found || dir !== undefined) &&
      plain(found, source),
    ...(dir === undefined ? {} : { dir }),
  }
}
