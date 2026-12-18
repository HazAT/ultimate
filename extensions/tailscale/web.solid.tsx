import { defineWebExtension } from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { Chip, Tailnet, TailnetSummary } from './chip.solid.tsx'

export default defineWebExtension({
  slots: { 'statusline.right': [{ component: Chip, order: -0.5 }] },
  provides: [
    settingsSection({
      id: 'tailscale',
      title: 'Tailscale',
      order: 50,
      summary: TailnetSummary,
      body: Tailnet,
    }),
  ],
  commands: [
    {
      id: 'tailscale.panel',
      title: 'Tailscale…',
      opens: true,
      run: () => openSettings('tailscale'),
    },
  ],
})
