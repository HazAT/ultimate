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
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  try {
    const page = renderSolid(() => <ProjectSetup system={system} />)
    const global = Array.from(page.querySelectorAll('button')).find((button) =>
      button.textContent.includes('Global setup'),
    )!
    global.click()
    expect(decide).not.toHaveBeenCalled()
    global.click()
    expect(decide).toHaveBeenCalledExactlyOnceWith(DecideAction, { local: false })
  } finally {
    confirm.mockRestore()
    decide.mockRestore()
  }
})
