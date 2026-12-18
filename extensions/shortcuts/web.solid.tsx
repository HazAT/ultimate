import { defineWebExtension } from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { Applier, ShortcutsSection, ShortcutsSummary } from './section.solid.tsx'

export default defineWebExtension({
  slots: { overlay: [Applier] },
  provides: [
    settingsSection({
      id: 'shortcuts',
      title: 'Keyboard shortcuts',
      order: 80,
      summary: ShortcutsSummary,
      body: ShortcutsSection,
    }),
  ],
  commands: [
    {
      id: 'shortcuts.open',
      title: 'Keyboard shortcuts',
      opens: true,
      run: () => openSettings('shortcuts'),
    },
  ],
})
