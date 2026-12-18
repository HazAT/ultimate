import { createEffect, createMemo } from 'solid-js'
import { defineWebExtension, setUiState, useCommands, writingAs } from '@/sdk/solid'
import { OpenLink } from './link.solid.tsx'
import { places, PLACES_KEY } from './places.web.ts'

function PublishPlaces() {
  const commands = useCommands()
  const list = createMemo(() => places(commands()), {
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  })
  createEffect(list, (next) => {
    writingAs('app', () => setUiState(PLACES_KEY, next))
  })
  return null
}

export default defineWebExtension({
  link: OpenLink,
  slots: { overlay: [PublishPlaces] },
})
