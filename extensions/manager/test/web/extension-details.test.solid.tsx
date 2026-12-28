import { flush, Show } from 'solid-js'
import { expect, it, vi } from 'vitest'

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  return {
    store: createStore(),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {},
    reportWhen: () => {},
  }
})

import { registry } from '../../../../web/src/sdk/client.ts'
import { ExtensionDetails as SdkExtensionDetails, Provided, provide } from '@/sdk/solid'
import { ExtensionDetails as ManagerExtensionDetails } from '../../ui.solid.tsx'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

it('exports ExtensionDetails from @/sdk/solid matching manager and renders providers', async () => {
  expect(SdkExtensionDetails).toBe(ManagerExtensionDetails)
  expect(SdkExtensionDetails.point).toBe('manager.extension-details')

  const Details = (props: { name: string }) => (
    <Show when={props.name === 'demo'}>
      <span>demo details</span>
    </Show>
  )
  await registry.setLoaders({
    'extensions/demo/web.solid.tsx': async () => ({
      default: { provides: [provide(SdkExtensionDetails, Details)] },
    }),
  })
  const container = renderSolid(() => (
    <Provided point={ManagerExtensionDetails} input={{ name: 'demo' }} />
  ))
  flush()
  expect(container.textContent).toBe('demo details')
})
