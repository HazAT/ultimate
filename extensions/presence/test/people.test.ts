import { expect, it } from 'vitest'
import { othersOf } from '../people.web.ts'

it('shows everyone but this view, where each is, and idle only when all their tabs are hidden', () => {
  const pages = [
    { viewer: 'me@example.com', login: 'me@example.com', device: 'desktop chrome', visible: true },
    { viewer: 'pat@example.com', login: 'pat@example.com', device: 'phone chrome', visible: false },
    {
      viewer: 'pat@example.com',
      login: 'pat@example.com',
      device: 'desktop chrome',
      visible: true,
    },
    { device: 'desktop chrome', visible: false },
  ]
  const shared = {
    'viewer:pat@example.com:shell.conversation': 12,
    'viewer:pat@example.com:shell.shownSurface': { id: 'inbox', title: 'Inbox' },
    'viewer:me@example.com:shell.conversation': 7,
    'shell.conversation': 3,
  }
  expect(othersOf(pages, shared, 'me@example.com', 'alex', 1)).toEqual([
    {
      key: '',
      name: 'alex',
      initials: 'AL',
      hue: expect.any(Number),
      visible: false,
      conversation: 3,
    },
    {
      key: 'pat@example.com',
      name: 'pat@example.com',
      login: 'pat@example.com',
      initials: 'PA',
      hue: expect.any(Number),
      visible: true,
      surface: { id: 'inbox', title: 'Inbox' },
      conversation: 12,
    },
  ])
  expect(othersOf(pages, shared, undefined, 'alex', 1).map((person) => person.key)).toEqual([
    'me@example.com',
    'pat@example.com',
  ])
})
