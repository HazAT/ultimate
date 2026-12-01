#!/usr/bin/env node
import { appendFileSync, existsSync } from 'node:fs'
import { setTimeout } from 'node:timers/promises'

const args = process.argv.slice(2)
appendFileSync('agy-calls.jsonl', `${JSON.stringify(args)}\n`)
const task = args[1]
const resumed = args.includes('--conversation')
  ? args[args.indexOf('--conversation') + 1]
  : undefined
const id = resumed ?? 'agy-1'
const print = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)
const result = (fields) =>
  print({
    event: 'result',
    result: {
      conversation_id: id,
      duration_seconds: 1,
      num_turns: 1,
      usage: { total_tokens: 1234 },
      ...fields,
    },
  })

if (task === 'logged out') {
  process.stderr.write('Error: authentication required\n')
  process.exit(1)
}
print({ event: 'init', conversation_id: id, init: { cwd: process.cwd(), tools: ['run_command'] } })
if (task === 'wait for go') while (!existsSync('go')) await setTimeout(20)
if (task === 'internal') {
  result({ status: 'ERROR', response: '', error: 'internal error' })
  process.exit(1)
}
if (task === 'crash') {
  process.stderr.write('agy: something broke\n')
  process.exit(3)
}
result({ status: 'SUCCESS', response: `Did: ${task}${resumed ? ` (continued ${resumed})` : ''}` })
