import { createEffect, createMemo } from 'solid-js'
import { defineWebExtension, useTranscript } from '@/sdk/solid'
import type { SolidComposerProps } from '@/sdk/solid'
import { PromptHistory } from './dialog.solid.tsx'
import { promptsIn, sameHistory } from './history.web.ts'
import { captureOrigin, DIALOG, remember } from './store.web.ts'

function Recorder(props: SolidComposerProps) {
  const entries = useTranscript()
  const sent = createMemo(() => promptsIn(entries()), { equals: sameHistory })
  createEffect(sent, (prompts) => {
    remember(prompts)
  })
  return <>{props.core}</>
}

export default defineWebExtension({
  composer: Recorder,
  slots: { overlay: [PromptHistory] },
  commands: [
    {
      id: 'prompt-history.open',
      title: 'Search past prompts',
      keys: 'ctrl+r',
      run: (context) => {
        captureOrigin()
        context.open(DIALOG)
      },
    },
  ],
})
