import { defineEntry } from '@earendil-works/pi-durable'

export const WatchFailedEntry = defineEntry<{ message: string }>('self.watch-failed')
