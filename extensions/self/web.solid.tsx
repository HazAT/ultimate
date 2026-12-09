import { attention, defineWebExtension } from '@/sdk/solid'
import { RestartCall } from './restart.solid.tsx'
import { Build, CoreStale, Rebuild } from './status.solid.tsx'
import { Updated } from './updated.solid.tsx'
import { WatchFailed } from './watch-failed.solid.tsx'

export default defineWebExtension({
  tools: { restart: RestartCall },
  entries: { 'self.watch-failed': attention(WatchFailed) },
  slots: {
    'statusline.right': [
      { component: CoreStale, phone: true },
      { component: Rebuild, order: 1, phone: true },
      { component: Build, order: 1 },
    ],
    overlay: Updated,
  },
})
