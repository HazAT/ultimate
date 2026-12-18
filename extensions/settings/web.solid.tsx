import { SettingsIcon } from '@lucide/solid'
import { defineWebExtension } from '@/sdk/solid'
import { openSettings, SURFACE } from './points.web.ts'
import { Settings } from './surface.solid.tsx'

export default defineWebExtension({
  surfaces: [
    {
      id: SURFACE,
      title: 'Settings',
      icon: SettingsIcon,
      description: 'Models, agents, extensions, secrets and automations',
      order: 90,
      component: Settings,
    },
  ],
  commands: [
    { id: 'settings.open', title: 'Open settings', opens: true, run: () => openSettings() },
  ],
})
