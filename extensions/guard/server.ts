import type { JsonValue } from '@earendil-works/chord/json'
import { defineExtension, hook, ToolTask } from '@earendil-works/pi-durable'
import type { ToolExecutionResult } from '@earendil-works/pi-durable'

const USER_SECRET_STORE = /(?:^|[/\\])\.ultimate[/\\]secrets\.json$/i
const GRADLE_PROPERTIES = /^gradle\.properties$/i
const ENV_FILE = /^\.env(?:$|\.)/i
const SECRET_NAME = /secret|credential/i
const KEYSTORE = /\.(?:p12|pfx|jks|keystore)$/i
const PROPERTIES = /\.properties$/i
const WORD = /[^\s'"`;|&()<>=]+/g

const baseName = (path: string) => path.replace(/^@/, '').split(/[/\\]/).at(-1) ?? ''

const holdsCredentials = (path: string) => {
  if (USER_SECRET_STORE.test(path)) return false
  const name = baseName(path)
  if (!name || GRADLE_PROPERTIES.test(name)) return false
  return (
    ENV_FILE.test(name) || SECRET_NAME.test(name) || KEYSTORE.test(name) || PROPERTIES.test(name)
  )
}

const listsKeyNames = (command: string) => {
  const [program, ...flags] = command.trim().split(/\s+/)
  if (program !== 'grep' && program !== 'rg') return false
  return flags.some((flag) => /^-[A-Za-z]*o[A-Za-z]*$/.test(flag) || flag === '--only-matching')
}

const refusal = (file: string) =>
  `guard: refusing to read ${file}, which holds credentials: whatever a tool returns stays in the transcript and in every backup of it. Read only its key names with \`grep -oE '^[A-Za-z_.]+=' ${file}\`; a value you need comes from the user.`

const namedCredential = (name: string, arguments_: { readonly [key: string]: unknown }) => {
  if (name === 'read') {
    const path = arguments_.path
    return typeof path === 'string' && holdsCredentials(path) ? path : undefined
  }
  if (name !== 'bash') return undefined
  const command = arguments_.command
  if (typeof command !== 'string' || listsKeyNames(command)) return undefined
  return [...command.matchAll(WORD)].map((match) => match[0]).find((word) => holdsCredentials(word))
}

const REDACTED = '[redacted]'
const CREDENTIAL_NAME =
  /password|passwd|passphrase|secret|token|api[-_]?key|credential|(?<![a-z])(?:pass|pwd)(?![a-z])/i
const QUOTED = /^"[^"\n]*"$|^'[^'\n]*'$/
const VALUE = /"[^"\n]*"|'[^'\n]*'|[^\s,;&"'`]+/
const ASSIGNMENT = new RegExp(
  `(?<![\\w.-])([A-Za-z_][\\w.-]*"?)([ \\t]*"?[ \\t]*[=:][ \\t]*)(${VALUE.source})`,
  'g',
)
const FLAG = new RegExp(
  `(--?(?:password|passwd|passphrase|token|secret|api[-_]?key)\\b(?:[ \\t]*=[ \\t]*|[ \\t]+))(${VALUE.source})`,
  'gi',
)

const redactedValue = (value: string) =>
  QUOTED.test(value) ? `${value[0]}${REDACTED}${value[0]}` : REDACTED

const redactText = (text: string) =>
  text
    .replace(ASSIGNMENT, (match, name: string, separator: string, value: string) =>
      value === REDACTED || !CREDENTIAL_NAME.test(name)
        ? match
        : `${name}${separator}${redactedValue(value)}`,
    )
    .replace(FLAG, (match, prefix: string, value: string) =>
      value === REDACTED ? match : `${prefix}${redactedValue(value)}`,
    )

function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value)
  if (Array.isArray(value)) return value.map(redactValue)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactValue(item)]))
  return value
}

const redactResult = (result: ToolExecutionResult): ToolExecutionResult => ({
  ...result,
  ...(result.output && {
    output: result.output.map((part) =>
      part.type === 'text' ? { ...part, text: redactText(part.text) } : part,
    ),
  }),
  ...(result.diagnostics && {
    diagnostics: result.diagnostics.map((diagnostic) => ({
      ...diagnostic,
      message: redactText(diagnostic.message),
    })),
  }),
  ...(result.details !== undefined && { details: redactValue(result.details) as JsonValue }),
  ...(result.structuredOutput !== undefined && {
    structuredOutput: redactValue(result.structuredOutput) as JsonValue,
  }),
})

export default defineExtension({
  name: 'guard',
  hooks: [
    hook(ToolTask, {
      beforeTool(call) {
        const named = namedCredential(call.name, call.arguments)
        return named === undefined ? undefined : { block: refusal(named) }
      },
      afterTool: (_call, result) => redactResult(result),
    }),
  ],
})
