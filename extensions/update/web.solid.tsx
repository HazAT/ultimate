import { defineWebExtension } from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { Chip, UpdateSection, UpdateSummary } from './chip.solid.tsx'

export default defineWebExtension({
  slots: { 'statusline.right': [{ component: Chip, order: -2 }] },
  provides: [
    settingsSection({
      id: 'update',
      title: 'Update',
      order: 60,
      summary: UpdateSummary,
      body: UpdateSection,
    }),
  ],
  commands: [
    { id: 'update.settings', title: 'Update…', opens: true, run: () => openSettings('update') },
  ],
})
