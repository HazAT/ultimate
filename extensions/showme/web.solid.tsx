import { defineWebExtension, provide } from '@/sdk/solid'
import { MessageExtras } from '../messages/ui.solid.tsx'
import { ShowMeExtras } from './card.solid.tsx'
import { ReplayStrip } from './player.solid.tsx'
import { ShowMeRunner } from './runner.solid.tsx'

export default defineWebExtension({
  provides: [provide(MessageExtras, ShowMeExtras)],
  slots: { overlay: [ShowMeRunner, ReplayStrip] },
})
