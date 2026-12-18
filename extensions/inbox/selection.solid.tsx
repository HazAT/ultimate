import { createEffect, createMemo, createSignal } from 'solid-js'
import type { Accessor } from 'solid-js'
import { useUiState, writingAs } from '@/sdk/solid'
import { deadline } from '../../lib/timers.shared.ts'
import { SELECTED, selectionAfterChange, selectionView } from './items.web.ts'
import type { Entry, Selection } from './items.web.ts'

export const LOAD_SETTLE_MS = 8_000

export function useSelection(
  entries: Accessor<readonly Entry[]>,
  loaded: Accessor<boolean> = () => true,
  options: { settleMs?: number } = {},
) {
  const settleMs = options.settleMs ?? LOAD_SETTLE_MS
  const [selected, setSelected] = useUiState<Selection>(SELECTED, null)
  const [timedOut, setTimedOut] = createSignal(false)
  createEffect(loaded, (isLoaded) => {
    if (isLoaded) {
      setTimedOut(false)
      return undefined
    }
    return deadline(settleMs, () => setTimedOut(true))
  })
  const settled = () => loaded() || timedOut()
  createEffect(
    () => selectionAfterChange(entries(), selected(), settled()),
    (next) => {
      if (next) writingAs('app', () => setSelected(next))
    },
  )
  const view = createMemo(() => selectionView(entries(), selected(), settled()))
  const item = createMemo(() => {
    const current = view()
    return current.kind === 'item' ? current.entry : undefined
  })
  return { view, item, settled, selected, setSelected }
}
