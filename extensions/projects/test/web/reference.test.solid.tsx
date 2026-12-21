import { beforeEach, expect, it, vi } from 'vitest'
import { projectHref } from '../../../../web/src/components/ai/mentions.ts'
import type { ProjectReference } from '../../../../web/src/components/ai/mentions.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { ProjectLink } from '../../reference.solid.tsx'

const sdk = vi.hoisted(() => ({
  emit: vi.fn<(event: string, data: unknown) => void>(),
  switchConversation: vi.fn<(id: number) => void>(),
}))
vi.mock('@/sdk/solid', async (original) => ({
  ...(await original<typeof import('@/sdk/solid')>()),
  events: { emit: sdk.emit },
  showSurface: () => {},
  switchConversation: sdk.switchConversation,
  useAction: (ref: { name: string }) => ({
    error: () => undefined,
    data: () =>
      ref.name === 'here'
        ? { project: 'my-app', machine: 'desk' }
        : [
            { name: 'my-app', url: 'http://127.0.0.1:4747', current: true },
            { name: 'soup', url: 'http://127.0.0.1:4748', current: false },
            {
              name: 'garden',
              url: 'https://x.test',
              current: false,
              machine: 'hut',
              offline: true,
            },
          ],
  }),
}))

const message = { conversation: 812, entry: 9031 }
const render = (reference: ProjectReference) =>
  renderSolid(() => (
    <ProjectLink core="core" href={projectHref(reference)}>
      text
    </ProjectLink>
  ))

beforeEach(() => vi.clearAllMocks())

it('links a running project and names its machine only when it is another one', () => {
  const page = render({ project: 'soup', machine: 'desk' })
  expect(page.querySelector('a')!.getAttribute('href')).toBe('http://127.0.0.1:4748/?conversation=')
  expect(page.textContent).toBe('soup')
})

it('gives no link, but the reason, for a project it cannot reach', () => {
  for (const [reference, text] of [
    [{ project: 'my-app', machine: 'attic', ...message }, 'my-app@attic#812/9031· not found'],
    [{ project: 'garden', machine: 'hut' }, 'garden@hut· offline'],
    [{ project: 'pantry' }, 'pantry· not running'],
  ] as const) {
    const page = render(reference)
    expect(page.querySelector('a')).toBeNull()
    expect(page.textContent).toBe(text)
  }
})

it('opens a message of this project in place, and leaves a modified click to the browser', () => {
  const link = render({ project: 'my-app', machine: 'desk', ...message }).querySelector('a')!
  const click = (init: MouseEventInit = {}) => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init })
    link.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(click({ ctrlKey: true })).toBe(false)
  expect(sdk.switchConversation).not.toHaveBeenCalled()
  expect(click()).toBe(true)
  expect(sdk.emit).toHaveBeenCalledExactlyOnceWith('messages:open', message)
  expect(sdk.switchConversation).toHaveBeenCalledExactlyOnceWith(812)
})
