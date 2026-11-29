import type { LanderOutcome } from './types.ts'

export const restartLine = (restartsItself: boolean | undefined) =>
  restartsItself ? 'Restarts the host on the landed core.' : 'Needs restart.'

export const restartBadge = (outcome: LanderOutcome) =>
  outcome.restartsItself ? 'restarts the host' : 'needs restart'
