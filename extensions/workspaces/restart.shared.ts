import type { LanderOutcome } from './types.ts'

export function restartLine(restartsItself: boolean | undefined) {
  if (restartsItself) return 'Restarts the host on the landed core.'
  if (restartsItself === false)
    return 'Needs restart: nothing restarts this host by itself, so call the restart tool.'
  return 'Needs restart.'
}

export const restartBadge = (outcome: LanderOutcome) =>
  outcome.restartsItself ? 'restarts the host' : 'needs restart'
