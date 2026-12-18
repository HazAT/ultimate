import { beforeEach, expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { OpenLink } from '../../link.solid.tsx'
import { places } from '../../places.web.ts'

const sdk = vi.hoisted(() => ({
  runCommand: vi.fn<(id: string) => void>(),
  available: new Set(['shortcuts.open', 'pause.pause']),
  commands: [
    { id: 'shortcuts.open', title: 'Keyboard shortcuts', opens: true, extension: 'shortcuts' },
    { id: 'diff.open', title: "Show the branch's diff", opens: true, extension: 'diff' },
    { id: 'pause.pause', title: 'Pause: stop starting new work', extension: 'pause' },
    { id: 'secrets.panel', title: 'Secrets…', opens: true, extension: 'secrets' },
  ],
}))
vi.mock('@/sdk/solid', () => ({
  runCommand: sdk.runCommand,
  useCommands: () => () => sdk.commands,
  commandApplies: (command: { id: string }) => sdk.available.has(command.id),
}))

const render = (href: string, text: string) =>
  renderSolid(() => (
    <OpenLink core={<a href={href}>{text}</a>} href={href}>
      {text}
    </OpenLink>
  ))

beforeEach(() => vi.clearAllMocks())

it('names the place by its command title and opens it on click', () => {
  const link = render('#open-shortcuts.open', 'change your keys').querySelector('button')!
  expect(link.textContent).toBe('Keyboard shortcuts')
  link.click()
  expect(sdk.runCommand).toHaveBeenCalledExactlyOnceWith('shortcuts.open')
})

it('leaves a place unavailable here, an action command or an unknown id as inert text', () => {
  for (const [href, text] of [
    ['#open-diff.open', 'the diff'],
    ['#open-pause.pause', 'Pause everything'],
    ['#open-nope', 'nowhere'],
  ]) {
    const view = render(href, text)
    expect(view.querySelector('button')).toBeNull()
    expect(view.querySelector('[data-unavailable]')!.textContent).toBe(text)
    view.querySelector<HTMLElement>('[data-unavailable]')!.click()
  }
  expect(sdk.runCommand).not.toHaveBeenCalled()
})

it('rechecks at click time and does nothing once the place is gone', () => {
  const link = render('#open-shortcuts.open', 'shortcuts').querySelector('button')!
  sdk.available.delete('shortcuts.open')
  link.click()
  expect(sdk.runCommand).not.toHaveBeenCalled()
  sdk.available.add('shortcuts.open')
})

it('leaves other links to the core renderer', () => {
  expect(render('https://example.com', 'site').querySelector('a')!.href).toBe(
    'https://example.com/',
  )
})

it('publishes only places, with their titles', () => {
  expect(places(sdk.commands as never)).toEqual([
    { id: 'shortcuts.open', title: 'Keyboard shortcuts' },
    { id: 'diff.open', title: "Show the branch's diff" },
    { id: 'secrets.panel', title: 'Secrets' },
  ])
})
