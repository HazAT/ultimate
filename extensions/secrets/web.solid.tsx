import { defineWebExtension } from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { Opener, Secrets, SecretsSummary } from './settings.solid.tsx'

export default defineWebExtension({
  slots: { overlay: [Opener] },
  provides: [
    settingsSection({
      id: 'secrets',
      title: 'Secrets',
      order: 40,
      summary: SecretsSummary,
      body: Secrets,
    }),
  ],
  commands: [
    { id: 'secrets.panel', title: 'Secrets…', opens: true, run: () => openSettings('secrets') },
  ],
})
