import { createEffect, untrack } from 'solid-js'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { useDocOf, useExternal, useStore } from '@/sdk/solid'
import { onPreviewsChange, previews } from '../instance/ui.solid.tsx'
import { canSpeak, primeReplay, startReplay, walkthroughOfPage } from './player.solid.tsx'
import { ScriptsDoc } from './refs.ts'

export function Walkthrough() {
  const page = walkthroughOfPage()
  if (!page) return null
  const conversation = parseConversationId(page.conversation)
  const scripts = useDocOf(() => conversation, ScriptsDoc)
  const known = useExternal(previews, onPreviewsChange)
  const surface = useStore((state) => state.ui.surface?.id)
  let primed = false
  createEffect(
    () => (known() && surface() ? scripts()?.[page.message] : undefined),
    (script) => {
      if (!script || primed) return
      primed = true
      untrack(() => {
        if (primeReplay(conversation, page.message, script) && canSpeak())
          void startReplay(conversation, page.message, script)
      })
    },
  )
  return null
}
