import type { Review, ReviewComment } from './refs.ts'

export const limits = { comments: 50, text: 4000, quote: 2000 } as const

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export function checkReview(input: unknown): Review {
  if (!record(input)) throw new Error('Expected { comments, note? }')
  const { comments, note } = input
  if (!Array.isArray(comments) || comments.length === 0)
    throw new Error('comments must be a non-empty list')
  if (comments.length > limits.comments)
    throw new Error(`At most ${limits.comments} comments per review`)
  if (note !== undefined && (typeof note !== 'string' || note.length > limits.text))
    throw new Error(`note must be text of at most ${limits.text} characters`)
  const checked = comments.map((comment, index): ReviewComment => {
    const at = `comments[${index}]`
    if (!record(comment)) throw new Error(`${at} must be an object`)
    const { path, side, line, quote, text } = comment
    if (typeof path !== 'string' || !path) throw new Error(`${at}.path must be a path`)
    if (side !== 'old' && side !== 'new') throw new Error(`${at}.side must be old or new`)
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1)
      throw new Error(`${at}.line must be a line number`)
    if (typeof quote !== 'string' || quote.length > limits.quote)
      throw new Error(`${at}.quote must be text of at most ${limits.quote} characters`)
    if (typeof text !== 'string' || !text.trim()) throw new Error(`${at}.text must not be empty`)
    if (text.length > limits.text)
      throw new Error(`${at}.text is longer than ${limits.text} characters`)
    return { path, side, line, quote, text: text.trim() }
  })
  return {
    comments: checked,
    ...(typeof note === 'string' && note.trim() ? { note: note.trim() } : {}),
  }
}

const languages: Record<string, string> = {
  ts: 'ts',
  mts: 'ts',
  cts: 'ts',
  tsx: 'tsx',
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'jsx',
  json: 'json',
  md: 'md',
  css: 'css',
  html: 'html',
  py: 'python',
  rs: 'rust',
  go: 'go',
  sh: 'sh',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  sql: 'sql',
}

export function languageOf(path: string) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? (languages[name.slice(dot + 1).toLowerCase()] ?? '') : ''
}

export function code(value: string) {
  const escaped = value.replace(/\p{Cc}/gu, (char) => JSON.stringify(char).slice(1, -1))
  const ticks = '`'.repeat(
    Math.max(0, ...[...escaped.matchAll(/`+/g)].map((run) => run[0].length)) + 1,
  )
  const pad = escaped.startsWith('`') || escaped.endsWith('`') ? ' ' : ''
  return `${ticks}${pad}${escaped}${pad}${ticks}`
}

export const location = (comment: Pick<ReviewComment, 'path' | 'line'>) =>
  `${comment.path}:${comment.line}`

export const commentCount = (count: number) => `${count} comment${count === 1 ? '' : 's'}`

const fenceFor = (text: string) =>
  '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((run) => run[0].length + 1)))

export function reviewText({ comments, note }: Review) {
  const parts = [`Review of your diff (${commentCount(comments.length)})`]
  if (note) parts.push(note)
  for (const comment of comments) {
    const fence = fenceFor(comment.quote)
    parts.push(
      [
        `${code(location(comment))} (${comment.side === 'old' ? 'removed line' : 'new line'})`,
        `${fence}${languageOf(comment.path)}`,
        comment.quote,
        fence,
        comment.text,
      ].join('\n'),
    )
  }
  return parts.join('\n\n')
}
