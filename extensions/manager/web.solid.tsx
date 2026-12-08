import { BlocksIcon } from '@lucide/solid'
import { api, defineWebExtension } from '@/sdk/solid'
import { ExtensionsPanel } from './panel.solid.tsx'
import { ReloadAction } from './refs.ts'

export default defineWebExtension({
  panels: [
    {
      id: 'extensions',
      title: 'Extensions',
      icon: BlocksIcon,
      component: ExtensionsPanel,
      order: 8,
    },
  ],
  commands: [
    {
      id: 'manager.open',
      title: 'Extensions…',
      run: (context) => context.openPanel('extensions'),
    },
    {
      id: 'manager.reload',
      title: 'Reload extensions',
      run: () => api.action(ReloadAction, null),
    },
  ],
})
