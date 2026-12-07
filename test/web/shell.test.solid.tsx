import { createAgent } from '@ui-sdk/solid/agent'
import { settle } from '@ui-sdk/core/testing'
import type { JSX } from '@solidjs/web'
import { createEffect, createSignal, flush } from 'solid-js'
import { expect, it, vi } from 'vitest'

vi.mock('../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../web/src/sdk/ui-state.ts')
  return {
    store: createStore(),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {},
    reportCompact: () => {},
  }
})
vi.mock('../../web/src/sdk/resume.ts', () => ({ covered: () => false, rendered: () => {} }))
vi.stubGlobal('matchMedia', () => ({
  matches: true,
  addEventListener() {},
  removeEventListener() {},
}))

import { App } from '../../web/src/app/App.solid.tsx'
import { ExtensionErrors, ReportedErrorCard } from '../../web/src/app/error-stack.solid.tsx'
import { Header, useHeaderShown } from '../../web/src/app/header.solid.tsx'
import { PageBoundary } from '../../web/src/app/page-failure.solid.tsx'
import { CommandPalette } from '../../web/src/app/palette.solid.tsx'
import { Panels, Sidebar } from '../../web/src/app/shell.solid.tsx'
import { Button } from '../../web/src/components/ui/button.solid.tsx'
import { layout } from '../../web/src/sdk/actions.ts'
import { registry, store, uiState } from '../../web/src/sdk/client.ts'
import { RenderedPoint } from '../../web/src/sdk/contribution.solid.tsx'
import { useShortcut } from '../../web/src/sdk/shortcuts.ts'
import { useSurfaceActive } from '../../web/src/sdk/surface-active.ts'
import { definePoint, ErrorReport, provide } from '../../web/src/sdk/types.ts'
import { writerNow } from '../../web/src/sdk/writer.ts'
import { allowAgentNameCollisions, renderSolid } from './solid-dom-setup.ts'

const agent = createAgent()

it('keeps keyboard focus on the same compact tab as it becomes selected', async ({
  onTestFinished,
}) => {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(80)
  const measure = vi
    .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.dataset.measure?.startsWith('label:') ? 40 : 15
    })
  onTestFinished(() => {
    width.mockRestore()
    measure.mockRestore()
  })
  const panels = ['Inspect', 'Activity', 'Tasks']
  await registry.setLoaders({
    'extensions/example/web.solid.tsx': async () => ({
      default: {
        panels: panels.map((title) => ({
          id: title.toLowerCase(),
          title,
          icon: () => <svg aria-hidden="true" />,
          component: () => <p>{title} panel content</p>,
        })),
      },
    }),
  })
  registry.receiveSystem()
  uiState.set('shell.panel', 'inspect')
  uiState.set('shell.panelOpen', true)
  const page = renderSolid(() => <Panels />)
  await settle()
  const lookup = (name: string) =>
    page.querySelector<HTMLButtonElement>(`[role="tab"][aria-label="${name}"]`)!
  const first = lookup('Inspect')
  const second = lookup('Activity')
  expect(second.querySelector('.sr-only')?.textContent).toBe('Activity')
  first.focus()
  first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  flush()
  expect(document.activeElement).toBe(second)
  expect(second.getAttribute('aria-selected')).toBe('true')
  expect(second.querySelector('.sr-only')).toBeNull()
  expect(page.querySelector('[role="tabpanel"][data-selected]')?.textContent).toBe(
    'Activity panel content',
  )
  expect(page.textContent).not.toContain('Inspect panel content')
  const tabs = agent
    .snapshot()
    .find((entry) => !entry.offPage && entry.label === 'Conversation panels')
  expect(tabs?.items?.map((item) => item.label)).toEqual(panels)
  for (const text of panels) expect(await agent.query({ text, kind: 'tooltip' })).toEqual([])
  uiState.set('shell.panelOpen', false)
})

it('runs the command an agent picks in the palette, attributed to the agent', async () => {
  const ran = vi.fn<(writer: string) => void>()
  await registry.setLoaders({
    'extensions/deploy/web.solid.tsx': async () => ({
      default: {
        commands: [
          { id: 'deploy.ship', title: 'Ship the release', run: () => ran(writerNow()) },
          { id: 'deploy.check', title: 'Check the release', run: () => {} },
        ],
      },
    }),
  })
  const container = renderSolid(() => <CommandPalette />)
  store.setUi({ paletteOpen: true })
  flush()
  await settle()
  expect(document.querySelector('[data-ui="palette"]')?.textContent).toContain('Ship the release')
  const search = agent.snapshot().find((entry) => entry.label === 'Search commands')!
  const result = await agent.act({
    steps: [{ ref: search.ref, action: 'run', args: ['deploy.ship'] }],
  })
  expect(result.ok).toBe(true)
  await vi.waitFor(() => expect(ran).toHaveBeenCalledExactlyOnceWith('agent'))
  expect(store.getState().ui.paletteOpen).toBe(false)
  container.remove()
})

it('shows Agent with a warning when a surface throws', async () => {
  allowAgentNameCollisions(
    'ui-sdk registers each surface TooltipTrigger and its Button',
    'Agent',
    'Broken',
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const Broken = () => {
    throw new Error('surface broke')
  }
  const Agent = () => <p data-agent-surface>agent surface</p>
  const icon = () => null
  await registry.setLoaders({
    'extensions/agent/web.solid.tsx': async () => ({
      default: { surfaces: [{ id: 'agent', title: 'Agent', icon, component: Agent }] },
    }),
    'extensions/broken/web.solid.tsx': async () => ({
      default: { surfaces: [{ id: 'broken', title: 'Broken', icon, component: Broken }] },
    }),
  })
  registry.receiveSystem()
  uiState.set('shell.surface', 'broken')
  const container = renderSolid(() => <App />)
  flush()
  await vi.waitFor(() =>
    expect(container.querySelector('[data-agent-surface]')?.textContent).toBe('agent surface'),
  )
  expect(store.getState().notices.map((notice) => notice.message)).toContain(
    'The Broken surface (broken) failed, so Agent shows: surface broke',
  )
  expect(store.getState().ui.surface).toEqual({ id: 'agent', title: 'Agent' })
})

it('nests rendered point providers around the core in discovery order', async () => {
  type FrameProps = { id: number; core: JSX.Element }
  const Wrapped = definePoint<{ id: number; core: unknown }, unknown>('test.wrapped')
  const Frame = (props: FrameProps) => <section data-frame={props.id}>{props.core}</section>
  const Outer = (props: FrameProps) => <aside data-outer={props.id}>{props.core}</aside>
  await registry.setLoaders({
    'extensions/frame/web.solid.tsx': async () => ({
      default: { provides: [{ point: Wrapped.point, use: Frame }] },
    }),
    'extensions/hook/web.solid.tsx': async () => ({
      default: { provides: [{ point: Wrapped.point, use: Outer }] },
    }),
  })
  const container = renderSolid(() => (
    <RenderedPoint
      core={() => <i>core</i>}
      fallback={(_, __, inner) => inner()}
      input={{ id: 7 }}
      point={Wrapped}
    />
  ))
  flush()
  expect(
    container.querySelector('aside[data-outer="7"] > section[data-frame="7"] > i')?.textContent,
  ).toBe('core')
})

it('renders one inline card for an error-report provider that throws, without recursing', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await registry.setLoaders({
    'extensions/reporter/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(ErrorReport, () => () => {
            throw new Error('reporter broke')
          }),
        ],
      },
    }),
  })
  const container = renderSolid(() => <ReportedErrorCard error="shown broke" extension="shown" />)
  flush()
  expect(container.querySelectorAll('[data-extension-error="reporter"]')).toHaveLength(1)
  expect(container.querySelector('[data-extension-error="shown"]')?.textContent).toContain(
    'shown broke',
  )
  await registry.setLoaders({})
})

it('hides a dismissed load error until its error changes', async () => {
  const load = (error: string) =>
    registry.setLoaders({
      'extensions/flaky/web.solid.tsx': async () => {
        throw new Error(error)
      },
    })
  await load('first failure')
  const container = renderSolid(() => <ExtensionErrors stack={document.createElement('div')} />)
  const card = () => container.querySelector('[data-extension-error="flaky"]')?.textContent
  flush()
  await settle()
  expect(card()).toContain('first failure')
  const dismissed = await agent.act({
    steps: [{ ref: 'Dismiss: flaky failed', action: 'press' }],
  })
  expect(dismissed.ok).toBe(true)
  flush()
  expect(card()).toBeUndefined()
  await load('second failure')
  flush()
  expect(card()).toContain('second failure')
  container.remove()
  await registry.setLoaders({})
})

it('keeps a dismissed component error hidden while it rethrows the same message', async () => {
  allowAgentNameCollisions('ui-sdk registers each surface TooltipTrigger and its Button', 'Agent')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const [failure, setFailure] = createSignal({ text: 'overlay broke' })
  function BrokenOverlay() {
    createEffect(
      () => failure(),
      ({ text }) => {
        throw new Error(text)
      },
    )
    return null
  }
  await registry.setLoaders({
    'extensions/agent/web.solid.tsx': async () => ({
      default: {
        surfaces: [{ id: 'agent', title: 'Agent', icon: () => null, component: () => null }],
      },
    }),
    'extensions/rethrowing/web.solid.tsx': async () => ({
      default: { slots: { overlay: [BrokenOverlay] } },
    }),
  })
  registry.receiveSystem()
  const container = renderSolid(() => <App />)
  const card = () => container.querySelector('[data-extension-error="rethrowing"]')?.textContent
  flush()
  await settle()
  await vi.waitFor(() => expect(card()).toContain('overlay broke'))
  await agent.act({ steps: [{ ref: 'Dismiss: rethrowing failed', action: 'press' }] })
  flush()
  expect(card()).toBeUndefined()
  setFailure({ text: 'overlay broke' })
  flush()
  await settle()
  expect(card()).toBeUndefined()
  setFailure({ text: 'overlay broke again' })
  flush()
  await settle()
  expect(card()).toContain('overlay broke again')
  await agent.act({ steps: [{ ref: 'Dismiss: rethrowing failed', action: 'press' }] })
  flush()
  setFailure({ text: 'overlay broke' })
  flush()
  await settle()
  expect(card()).toContain('overlay broke')
  container.remove()
  await registry.setLoaders({})
})

it('reports a throwing overlay with its JavaScript frames', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const sent = vi.fn<(report: string) => void>()
  function BrokenOverlay() {
    throw new Error('overlay broke')
  }
  await registry.setLoaders({
    'extensions/agent/web.solid.tsx': async () => ({
      default: {
        surfaces: [{ id: 'agent', title: 'Agent', icon: () => null, component: () => null }],
      },
    }),
    'extensions/broken/web.solid.tsx': async () => ({
      default: { slots: { overlay: [BrokenOverlay] } },
    }),
    'extensions/reporter/web.solid.tsx': async () => ({
      default: {
        provides: [provide(ErrorReport, () => () => ({ title: 'Report it', send: sent }))],
      },
    }),
  })
  registry.receiveSystem()
  renderSolid(() => <App />)
  flush()
  await settle()
  const report = await vi.waitFor(() => {
    const button = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Report it: broken failed"]',
    )
    expect(button).not.toBeNull()
    return button!
  })
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }))
  report.click()
  await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce())
  fetch.mockRestore()
  expect(sent.mock.calls[0][0]).toMatch(/at BrokenOverlay \(.*shell\.test\.solid\.tsx/)
  expect(sent.mock.calls[0][0]).toContain('overlay broke')
  await registry.setLoaders({})
})

it('shows a reload card instead of halting when core page code throws', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const reported = vi.fn<(error: unknown) => void>()
  vi.stubGlobal('reportError', reported)
  const [broken, setBroken] = createSignal(false)
  const [count, setCount] = createSignal(0)
  function Core() {
    createEffect(broken, (now) => {
      if (now) throw new Error('core broke')
    })
    return <p>core running</p>
  }
  const container = renderSolid(() => (
    <>
      <PageBoundary>
        <Core />
      </PageBoundary>
      <output>{count()}</output>
    </>
  ))
  flush()
  setBroken(true)
  flush()
  await settle()
  expect(container.textContent).toContain('The page stopped updating')
  expect(container.textContent).toContain('core broke')
  expect(reported).toHaveBeenCalledWith(expect.objectContaining({ message: 'core broke' }))
  setCount(1)
  flush()
  expect(container.querySelector('output')?.textContent).toBe('1')
  expect(agent.snapshot().some((entry) => entry.label === 'Reload page')).toBe(true)
})

it('keeps visited surfaces mounted, hides inactive ones from focus, shortcuts, layout and the agent bridge, and restores scroll', async () => {
  allowAgentNameCollisions(
    'ui-sdk registers each surface TooltipTrigger and its Button',
    'Agent',
    'Work',
    'Unvisited',
  )
  const mounts = { agent: 0, work: 0, unvisited: 0 }
  const shortcutHits: string[] = []
  const icon = () => null
  function AgentSurface() {
    mounts.agent++
    const active = useSurfaceActive()
    const [count, setCount] = createSignal(0)
    useShortcut('j', () => shortcutHits.push('agent'), { description: 'Agent shortcut' })
    return (
      <>
        <Sidebar />
        <Header>
          <span>Agent header</span>
        </Header>
        <div data-agent-body="" data-active={String(active())}>
          <div data-agent-scroll="" />
          <Button onClick={() => setCount((n) => n + 1)}>Shared action</Button>
          <output data-agent-count="">{count()}</output>
        </div>
      </>
    )
  }
  function WorkSurface() {
    mounts.work++
    const active = useSurfaceActive()
    useShortcut('j', () => shortcutHits.push('work'), { description: 'Work shortcut' })
    return (
      <div data-work-body="" data-active={String(active())}>
        <Button onClick={() => {}}>Shared action</Button>
      </div>
    )
  }
  function UnvisitedSurface() {
    mounts.unvisited++
    return <p>never shown</p>
  }
  await registry.setLoaders({
    'extensions/agent/web.solid.tsx': async () => ({
      default: { surfaces: [{ id: 'agent', title: 'Agent', icon, component: AgentSurface }] },
    }),
    'extensions/work/web.solid.tsx': async () => ({
      default: { surfaces: [{ id: 'work', title: 'Work', icon, component: WorkSurface }] },
    }),
    'extensions/unvisited/web.solid.tsx': async () => ({
      default: {
        surfaces: [{ id: 'unvisited', title: 'Unvisited', icon, component: UnvisitedSurface }],
      },
    }),
  })
  registry.receiveSystem()
  uiState.set('shell.surface', 'agent')
  function HeaderProbe() {
    const shown = useHeaderShown()
    return <output data-header-shown="">{String(shown())}</output>
  }
  const container = renderSolid(() => (
    <>
      <App />
      <HeaderProbe />
    </>
  ))
  const headerShown = () => container.querySelector('[data-header-shown]')?.textContent === 'true'
  flush()
  await settle()

  expect(mounts).toEqual({ agent: 1, work: 0, unvisited: 0 })
  expect(layout.has('sidebar')).toBe(true)
  expect(headerShown()).toBe(true)

  const agentNode = container.querySelector('[data-agent-body]')!
  const scroller = container.querySelector<HTMLDivElement>('[data-agent-scroll]')!
  scroller.scrollTop = 240
  scroller.dispatchEvent(new Event('scroll'))

  const pressed = await agent.act({ steps: [{ ref: 'Shared action', action: 'press' }] })
  expect(pressed.ok).toBe(true)
  flush()
  expect(container.querySelector('[data-agent-count]')?.textContent).toBe('1')

  const agentButton = agentNode.querySelector<HTMLButtonElement>('button')!
  agentButton.focus()
  expect(document.activeElement).toBe(agentButton)

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
  expect(shortcutHits).toEqual(['agent'])

  uiState.set('shell.surface', 'work')
  flush()
  await settle()

  expect(mounts).toEqual({ agent: 1, work: 1, unvisited: 0 })
  const agentPane = container.querySelector<HTMLDivElement>('[data-surface-pane="agent"]')!
  const workPane = container.querySelector<HTMLDivElement>('[data-surface-pane="work"]')!
  expect(agentPane.hidden).toBe(true)
  expect(agentPane.inert).toBe(true)
  expect(workPane.hidden).toBe(false)
  expect(workPane.inert).toBe(false)
  expect(agentNode.getAttribute('data-active')).toBe('false')
  expect(container.querySelector('[data-work-body]')?.getAttribute('data-active')).toBe('true')
  expect(document.activeElement).not.toBe(agentButton)
  expect(layout.has('sidebar')).toBe(false)
  expect(headerShown()).toBe(false)
  expect(store.getState().ui.surface).toEqual({ id: 'work', title: 'Work' })

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
  expect(shortcutHits).toEqual(['agent', 'work'])

  const workAction = await agent.query({ text: 'Shared action' })
  expect(
    Array.isArray(workAction) ? workAction.filter((entry) => !entry.offPage) : [],
  ).toHaveLength(1)

  scroller.scrollTop = 0
  uiState.set('shell.surface', 'agent')
  flush()
  await settle()

  expect(mounts).toEqual({ agent: 1, work: 1, unvisited: 0 })
  expect(container.querySelector('[data-agent-body]')).toBe(agentNode)
  expect(container.querySelector('[data-agent-count]')?.textContent).toBe('1')
  expect(agentPane.hidden).toBe(false)
  expect(agentPane.inert).toBe(false)
  expect(workPane.hidden).toBe(true)
  expect(workPane.inert).toBe(true)
  expect(scroller.scrollTop).toBe(240)
  expect(layout.has('sidebar')).toBe(true)
  expect(headerShown()).toBe(true)
  expect(store.getState().ui.surface).toEqual({ id: 'agent', title: 'Agent' })

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }))
  expect(shortcutHits).toEqual(['agent', 'work', 'agent'])

  await registry.setLoaders({
    'extensions/agent/web.solid.tsx': async () => ({
      default: { surfaces: [{ id: 'agent', title: 'Agent', icon, component: AgentSurface }] },
    }),
  })
  flush()
  await settle()
  expect(container.querySelector('[data-surface-pane="work"]')).toBeNull()
  container.remove()
  await registry.setLoaders({})
})
