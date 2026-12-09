import { createEffect, onSettled } from 'solid-js'
import { showSurface, useEvent, useExtensionUiState, useStore, writingAs } from '@/sdk/solid'

const fromAddress = () => new URL(location.href).searchParams.get('review') || undefined

export const useSpec = () => useExtensionUiState('spec', 'uncommitted')

export function ReviewLink() {
  const [selectedSpec, setSpec] = useSpec()
  const shownSurface = useStore((state) => state.ui.surface?.id)
  const open = (spec: string) => {
    setSpec(spec)
    showSurface('review')
  }
  useEvent('review:open', (request) => open((request as { spec: string }).spec))

  const initial = fromAddress()
  let openingFromAddress = initial !== undefined
  onSettled(() => {
    if (initial) writingAs('app', () => open(initial))
  })
  createEffect(
    () => ({ surface: shownSurface(), spec: selectedSpec() }),
    ({ surface, spec }) => {
      if (!surface || (openingFromAddress && surface !== 'review')) return
      openingFromAddress = false
      const url = new URL(location.href)
      const shown = surface === 'review' ? spec : null
      if (url.searchParams.get('review') === shown) return
      if (shown === null) url.searchParams.delete('review')
      else url.searchParams.set('review', shown)
      history.replaceState(history.state, '', url)
    },
  )
  return null
}
