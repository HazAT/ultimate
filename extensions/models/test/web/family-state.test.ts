import { expect, it } from 'vitest'
import { familiesCache, loadStep, refreshFor } from '../../family-state.web.ts'
import type { FamiliesLoad, LoadEvent } from '../../family-state.web.ts'
import type { FamiliesView } from '../../refs.ts'

const view = (name: string) => ({ families: [{ name }] }) as FamiliesView
const earlier = () => Promise.resolve(view('earlier'))
const later = () => Promise.resolve(view('later'))

it.each<[FamiliesLoad, LoadEvent, FamiliesLoad, (() => Promise<FamiliesView>) | undefined]>([
  [{ state: 'idle' }, { type: 'refresh', fetch: later }, { state: 'loading' }, later],
  [
    { state: 'loading' },
    { type: 'refresh', fetch: later },
    { state: 'stale', fetch: later },
    undefined,
  ],
  [
    { state: 'stale', fetch: earlier },
    { type: 'refresh', fetch: later },
    { state: 'stale', fetch: later },
    undefined,
  ],
  [{ state: 'loading' }, { type: 'loaded' }, { state: 'idle' }, undefined],
  [{ state: 'stale', fetch: later }, { type: 'loaded' }, { state: 'loading' }, later],
])('%j on %j goes to %j', (load, event, next, starts) => {
  expect(loadStep(load, event)).toEqual(starts ? [next, starts] : [next])
})

it('fetches again when a newer revision arrives while an older fetch is in flight', async () => {
  const older = Promise.withResolvers<FamiliesView>()
  const newer = Promise.withResolvers<FamiliesView>()
  const fetches: string[] = []
  const first = refreshFor('older', () => (fetches.push('older'), older.promise))
  const second = refreshFor('newer', () => (fetches.push('newer'), newer.promise))
  older.resolve(view('older'))
  newer.resolve(view('newer'))
  await Promise.all([first, second])
  expect(fetches).toEqual(['older', 'newer'])
  expect(familiesCache.get()).toEqual(view('newer'))
})
