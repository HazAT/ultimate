import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import type { SystemInfo } from '../../../../shared/protocol.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { api } from '../../../../web/src/sdk/client.ts'
import { ProjectSetup } from '../../panel.solid.tsx'
import { DecideAction } from '../../refs.ts'

it('keeps the project setup active until switching to global is confirmed', () => {
  const system = {
    project: { decision: true, config: true, name: 'example', settings: {} },
  } as SystemInfo
  const decide = vi.spyOn(api, 'action').mockResolvedValue(undefined)
  try {
    const page = renderSolid(() => <ProjectSetup system={system} />)
    const button = (text: string) =>
      Array.from(page.querySelectorAll('button')).find((candidate) =>
        candidate.textContent.includes(text),
      )
    button('Global setup')!.click()
    flush()
    button('Keep project setup')!.click()
    flush()
    expect(button('Keep project setup')).toBeUndefined()
    expect(decide).not.toHaveBeenCalled()
    button('Global setup')!.click()
    flush()
    button('Use global setup')!.click()
    expect(decide).toHaveBeenCalledExactlyOnceWith(DecideAction, { local: false })
  } finally {
    decide.mockRestore()
  }
})
