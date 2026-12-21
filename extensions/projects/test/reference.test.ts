import { expect, it } from 'vitest'
import { referenced, referenceHref } from '../links.web.ts'

const here = { project: 'my-app', machine: 'desk' }
const loopback = { hostname: '127.0.0.1', protocol: 'http:' }
const projects = [
  { name: 'my-app', url: 'http://127.0.0.1:4747', current: true },
  { name: 'soup', url: 'http://127.0.0.1:4748', current: false },
  { name: 'soup', url: 'https://studio.example.ts.net:4747', current: false, machine: 'studio' },
]

it('resolves a reference only to the project and machine it names', () => {
  const url = (project: string, machine?: string) =>
    referenced({ project, machine }, projects, here)?.url
  expect(url('soup')).toBe('http://127.0.0.1:4748')
  expect(url('soup', 'desk')).toBe('http://127.0.0.1:4748')
  expect(url('soup', 'studio')).toBe('https://studio.example.ts.net:4747')
  expect(url('soup', 'attic')).toBeUndefined()
  expect(url('garden')).toBeUndefined()
})

it('opens the quoted message in its own project', () => {
  const reference = { project: 'soup', conversation: 812, entry: 9031 }
  expect(referenceHref(reference, projects[2], loopback)).toBe(
    'https://studio.example.ts.net:4747/?conversation=812&entry=9031',
  )
  expect(referenceHref({ project: 'soup' }, projects[1], loopback)).toBe(
    'http://127.0.0.1:4748/?conversation=',
  )
})
