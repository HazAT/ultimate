import { expect, it } from 'vitest'
import { quoteText, splitQuotes, takeQuotes, withQuotes } from '../../web/src/app/quotes.ts'
import { parseProject, splitMentions } from '../../web/src/components/ai/mentions.ts'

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
