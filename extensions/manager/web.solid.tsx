import { defineWebExtension } from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { ExtensionsPanel, ExtensionsSummary } from './panel.solid.tsx'

export default defineWebExtension({
  provides: [
    settingsSection({
      id: 'extensions',
      title: 'Extensions',
      order: 30,
      summary: ExtensionsSummary,
      body: ExtensionsPanel,
    }),
  ],
  commands: [
    {
      id: 'manager.open',
      title: 'Extensions…',
      opens: true,
      run: () => openSettings('extensions'),
    },
  ],
})
