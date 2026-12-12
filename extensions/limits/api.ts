/** Limits: read the last saved subscription usage without requesting another reading. */
import { defineApi } from '../../shared/extension-api.ts'
import type { Reading } from './refs.ts'

export type LimitsService = {
  /** Latest saved reading for this provider, if any. Its timestamp is that of the last good reading. */
  reading(provider: string): Promise<Reading | undefined>
}

/** Subscription usage. `want` it so the consumer can work without limits. */
export const LimitsApi = defineApi<LimitsService>()('limits')
