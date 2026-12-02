import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it } from 'vitest'
import { ToolCallBlock } from '../../web/src/app/tool-call.solid.tsx'
import { renderSolid } from './solid-dom-setup.ts'

it('titles a tool without a renderer by its telling argument and lists its arguments', async () => {
  const container = renderSolid(() => (
    <ToolCallBlock
      call={{
        id: 'call-shell1',
        name: 'shell',
        args: { reason: 'Needs a password', command: 'sudo pacman -Syu', wait: true },
        status: 'done',
        output: '',
        images: [],
        diagnostics: [],
      }}
    />
  ))
  const trigger = container.querySelector('[data-slot="collapsible-trigger"]')
  expect(trigger?.textContent).toMatch(/^shell\s+sudo pacman -Syu/)
  trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  flush()
  await settle()
  const rows = [...container.querySelectorAll('dt')].map(
    (term) => `${term.textContent}=${term.nextElementSibling?.textContent}`,
  )
  expect(rows).toEqual(['reason=Needs a password', 'command=sudo pacman -Syu', 'wait=true'])
})
