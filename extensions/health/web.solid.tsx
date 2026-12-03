import { attention, defineWebExtension } from '@/sdk/solid'
import { Outage, Recovered } from './outage.solid.tsx'

export default defineWebExtension({
  entries: {
    'health.outage': attention(Outage),
    'health.recovered': Recovered,
  },
})
