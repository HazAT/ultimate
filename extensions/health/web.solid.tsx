import { attention, defineWebExtension } from '@/sdk/solid'
import { Outage } from './outage.solid.tsx'

export default defineWebExtension({
  entries: {
    'health.outage': attention(Outage),
  },
})
