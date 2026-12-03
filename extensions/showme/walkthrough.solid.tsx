import { createEffect, untrack } from 'solid-js'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { useDocOf, useExternal, useStore } from '@/sdk/solid'
import { onPreviewsChange, previews } from '../instance/ui.solid.tsx'
import {
  currentReplay,
  openedByCard,
  primeReplay,
  startReplay,
  walkthroughOfPage,
} from './player.solid.tsx'
import { ScriptsDoc } from './refs.ts'

export function Walkthrough() {
  const page = walkthroughOfPage()
  if (!page) return null
  const conversation = parseConversationId(page.conversation)
  const scripts = useDocOf(() => conversation, ScriptsDoc)
  const known = useExternal(previews, onPreviewsChange)
  const surface = useStore((state) => state.ui.surface?.id)
  const autostart = openedByCard()
  let started = false
  createEffect(
    () => (known() && surface() ? scripts()?.[page.message] : undefined),
    (script) => {
      if (!script || started) return
      untrack(() => {
        const now = currentReplay()
        if (now && now.phase !== 'waiting' && now.phase !== 'failed') return
        if (!primeReplay(conversation, page.message, script)) return
        started = true
        if (autostart) void startReplay(conversation, page.message, script)
      })
    },
  )
  return null
}
