import { defineWebExtension } from '@/sdk/solid'
import { ReferencePicker } from './reference-picker.solid.tsx'
import { Conversations, Seen } from './sidebar.solid.tsx'
import { UltimateButton, UltimateWordmark } from './ultimate.solid.tsx'

export default defineWebExtension({
  composer: ReferencePicker,
  slots: {
    sidebar: Conversations,
    'titlebar.brand': [UltimateWordmark],
    'titlebar.left': [{ component: UltimateButton, order: 100, phone: true }],
    overlay: [Seen],
  },
})
