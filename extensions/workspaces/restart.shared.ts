import type { LanderOutcome } from './types.ts'

export const restartLine = (restartsItself: boolean | undefined) =>
  restartsItself
    ? 'Restarts the host on the landed core.'
    : 'Needs restart: the update extension is off, so call the restart tool.'

export const restartBadge = (outcome: LanderOutcome) =>
  outcome.restartsItself ? 'restarts the host' : 'needs restart'
