import { parse } from 'unbash'
import type { Command, CompoundList, PipelineNode, Statement, Word } from 'unbash'

const wrappers = new Set(['timeout', 'sudo', 'env', 'nice', 'nohup', 'command', 'exec', 'stdbuf'])
const packageManagers = new Set(['pnpm', 'npm', 'yarn', 'bun'])
const flagsWithValue = new Set(['-C', '--dir', '--prefix', '--cwd', '-F', '--filter'])

const literal = (word: Command['args'][number] | Command['name']) =>
  word?.type === 'Word' ? word.value : (word?.text ?? '')

function program(command: Command) {
  const all = [command.name, ...command.args].map(literal)
  let index = 0
  while (wrappers.has(all[index] ?? '')) {
    index++
    while (/^(-|\d|\w+=)/.test(all[index] ?? '')) index++
  }
  return all.slice(index)
}

function operands(args: readonly string[]) {
  const found: string[] = []
  for (let index = 0; index < args.length; index++) {
    if (flagsWithValue.has(args[index])) index++
    else if (!args[index].startsWith('-')) found.push(args[index])
  }
  return found
}

const isTestScript = (name = '') => name === 'test' || name.startsWith('test:')

function runsTests(command: Command) {
  const [name = '', ...args] = program(command)
  if (packageManagers.has(name)) {
    const [sub, script] = operands(args)
    return isTestScript(sub) || (sub === 'run' && isTestScript(script))
  }
  if (name === 'vitest') return true
  if (name === 'vp') return operands(args)[0] === 'test'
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

const substitutes = (word: Word) =>
  (word.parts ?? []).some(
    (part) =>
      part.type === 'CommandExpansion' ||
      part.type === 'ProcessSubstitution' ||
      (part.type === 'DoubleQuoted' &&
        part.parts.some((child) => child.type === 'CommandExpansion')),
  )

function plain(command: Command) {
  const words = [
    ...(command.name ? [command.name] : []),
    ...command.args.flatMap((arg) => (arg.type === 'Word' ? [arg] : [])),
    ...command.prefix.flatMap((item) =>
      item.type === 'Assignment' && item.value.type === 'Word' ? [item.value] : [],
    ),
  ]
  return (
    !command.redirects.length &&
    command.prefix.every((item) => item.type === 'Assignment' && item.value.type === 'Word') &&
    !words.some(substitutes)
  )
}

export function testCommand(source: string): { matched: string; alone: boolean } | undefined {
  const script = parse(source)
  if (script.errors?.length) return undefined
  const found = script.commands.flatMap(commands).find(runsTests)
  if (!found) return undefined
  const [statement] = script.commands
  return {
    matched: source.slice(found.pos, found.end),
    alone:
      script.commands.length === 1 &&
      !statement.background &&
      statement.command === found &&
      plain(found),
  }
}
