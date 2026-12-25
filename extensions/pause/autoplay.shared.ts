import type { PauseDocState } from './refs.ts'

export const defaultAutoPlayMinutes = 30

export const autoPlayMinutes = (doc: Pick<PauseDocState, 'autoPlay'>) =>
  doc.autoPlay === false ? undefined : (doc.autoPlay ?? defaultAutoPlayMinutes)

export function autoPlayAt(doc: PauseDocState) {
  const minutes = autoPlayMinutes(doc)
  if (!doc.paused || !doc.limit || doc.manual || minutes === undefined || doc.since === undefined)
    return undefined
  return doc.nextPlay?.at ?? doc.since + minutes * 60_000
}
