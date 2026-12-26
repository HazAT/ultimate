import { expect, it } from 'vitest'
import { quoteText, splitQuotes, takeQuotes, withQuotes } from '../../web/src/app/quotes.ts'
import {
  codeIn,
  parseProject,
  projectHref,
  projectText,
  splitMentions,
} from '../../web/src/components/ai/mentions.ts'

const source = { project: 'soup-kitchen', machine: 'studio', conversation: 812, entry: 9031 }
const body = 'First #1234\n\n> nested\n```\ncode\n```'
const quote = quoteText(source, 'agent', body)

it('takes pasted quotes out of the typed text and sends them back word for word', () => {
  const second = quoteText({ ...source, project: 'my app #2' }, 'user', 'z')
  const taken = takeQuotes(`before\n${quote}\n${second}\n\nafter`)
  expect(taken.text).toBe('before\n\nafter')
  expect(taken.quotes.map(({ source: from, by, body: said }) => [from, by, said])).toEqual([
    [source, 'agent', body],
    [{ ...source, project: 'my app #2' }, 'user', 'z'],
  ])
  expect(withQuotes('after', taken.quotes)).toBe(`${quote}\n\n${second}\n\nafter`)
  expect(withQuotes('/skill:review now', taken.quotes)).toMatch(/^\/skill:review now\n\n> Quoted/)
})

it('leaves ordinary blockquotes and quotes inside code as typed', () => {
  for (const text of ['> hello\n  there ', `\`\`\`\n${quoteText(source, 'user', 'x')}\n\`\`\``]) {
    expect(takeQuotes(text)).toEqual({ quotes: [], text })
    expect(splitQuotes(text)).toEqual([text])
  }
})

it('links a project reference but not one in code, nor a quote’s numbers to this project', () => {
  const links = (text: string) =>
    splitMentions(text).flatMap((part) => (typeof part === 'string' ? [] : [part]))
  expect(
    links('ask project:soup, `project:no` or\n```\nproject:no\n```').map((part) => part.text),
  ).toEqual(['project:soup'])
  const [link, ...more] = links(quote.split('\n')[0])
  expect(more).toEqual([])
  expect(parseProject(link.href)).toEqual(source)
})

it('reads a quote pasted with Windows line endings', () => {
  expect(takeQuotes(`${quote}\n\nafter`.replaceAll('\n', '\r\n'))).toEqual(
    takeQuotes(`${quote}\n\nafter`),
  )
})

it('ends a code sample only at a bare closing fence, and not at inline backticks', () => {
  const nested = `\`\`\`md\n\`\`\`js\n${quote}\nproject:no\n\`\`\``
  expect(takeQuotes(nested)).toEqual({ quotes: [], text: nested })
  expect(splitMentions('```md\n```js\nproject:no\n```')).toHaveLength(1)
  const after = takeQuotes(`\`\`\`foo\`\`\`\n${quote}\n\n${quote}`)
  expect([after.text, after.quotes.length]).toEqual(['```foo```', 2])
})

it('round-trips a machine or project name with spaces', () => {
  const links = (text: string) =>
    splitMentions(text).flatMap((part) => (typeof part === 'string' ? [] : [part]))
  const sources = [
    { project: 'my-app', machine: 'Studio Mac' },
    { project: 'my app', machine: 'Studio Mac', conversation: 7, entry: 9 },
    { project: 'my-app', machine: 'Studio Mac', conversation: 7, entry: 9 },
  ]
  for (const from of sources) {
    const [link, ...more] = links(`see ${projectText(from)}.`)
    expect(more).toEqual([])
    expect(link.text).toBe(projectText(from))
    expect(parseProject(link.href)).toEqual(from)
    expect(parseProject(projectHref(from))).toEqual(from)
  }
  for (const from of sources.slice(1)) {
    const { quotes } = takeQuotes(quoteText(from, 'agent', 'hi'))
    expect(quotes.map((one) => one.source)).toEqual([from])
  }
})

it('reads a hand-written project link only when it is one whole reference', () => {
  const hrefs = ['#project=%FF', '#project=100%', '#project=junk+project%3Asoup', '#project-%FF']
  expect(hrefs.map(parseProject)).toEqual([undefined, undefined, undefined, undefined])
})

it('tells inline and fenced code from prose after many earlier spans, in any lookup order', () => {
  const text = `${'`a` b\n'.repeat(50)}\`\`\`\n#1234\n\`\`\`\nafter \`c\``
  const inCode = codeIn(text)
  const at = (needle: string) => text.lastIndexOf(needle)
  expect([at('#1234'), at('`c`') + 1, at('after'), 1, 3, 0].map(inCode)).toEqual([
    true,
    true,
    false,
    true,
    false,
    true,
  ])
})
