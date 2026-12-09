/** Onboarding in the browser: the Get ready dialog's state and its completion. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** What Get ready needs. */
export type OnboardingStatus = {
  /** True until the user finished or skipped Get ready, and never with `"onboarding": false` in `~/.ultimate/settings.json`. */
  firstRun: boolean
}

/** No arguments → whether Get ready still has to show. */
export const StatusAction = actionRef<null, OnboardingStatus>('onboarding', 'status')
/** No arguments → `{ firstRun: false }`: record that the user finished or skipped Get ready. */
export const FirstRunDoneAction = actionRef<null, { firstRun: boolean }>(
  'onboarding',
  'firstRunDone',
)
