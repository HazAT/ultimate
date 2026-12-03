import { createEffect, untrack } from 'solid-js'
import { parseConversationId } from '../../lib/ids.shared.ts'
import { useDocOf, useExternal, useStore } from '@/sdk/solid'
import { onPreviewsChange, previews } from '../instance/ui.solid.tsx'
import {
  currentReplay,
  primeReplay,
  stopReplay,
  startReplay,
  takeLaunch,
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
  const { verify } = page
  if (verify) {
    let started = false
    createEffect(
      () => (known() && surface() ? scripts()?.[page.message] : undefined),
      (script) => {
        if (!script || started || script.verify !== verify) return
        started = true
        untrack(() => void startReplay(conversation, page.message, script, verify))
      },
    )
    return null
  }
  let launch = takeLaunch()
  createEffect(
    () => {
      const script = known() && surface() ? scripts()?.[page.message] : undefined
      return script && { script, status: script.status }
    },
    (seen) => {
      if (!seen) return
      untrack(() => {
        const now = currentReplay()
        const playing =
          now?.conversation === conversation &&
          now.message === page.message &&
          now.phase !== 'waiting' &&
          now.phase !== 'failed' &&
          now.phase !== 'broken' &&
          now.phase !== 'ready'
        if (playing && seen.status === 'ready') return
        if (playing) stopReplay()
        if (!primeReplay(conversation, page.message, seen.script)) return
        if (launch) void startReplay(conversation, page.message, seen.script)
        launch = false
      })
    },
  )
  return null
}
