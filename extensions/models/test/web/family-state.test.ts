import { expect, it } from 'vitest'
import { familiesCache, refreshFor } from '../../family-state.web.ts'
import type { FamiliesView } from '../../refs.ts'

const view = (name: string) => ({ families: [{ name }] }) as FamiliesView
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
