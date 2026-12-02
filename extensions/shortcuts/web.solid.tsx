import { defineWebExtension, provide } from '@/sdk/solid'
import { SystemTab } from '../system/ui.solid.tsx'
import { Applier, ShortcutsTab } from './tab.solid.tsx'

const tab = { id: 'shortcuts', title: 'Shortcuts', component: ShortcutsTab }

export default defineWebExtension({
  slots: { overlay: [Applier] },
  provides: [provide(SystemTab, () => () => tab)],
})
