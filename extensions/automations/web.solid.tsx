import { TimerIcon } from '@lucide/solid'
import { createMemo } from 'solid-js'
import { defineWebExtension, keepLast, provide, ROOT, useAction, useDocOf } from '@/sdk/solid'
import { WaitTimers } from '../messages/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { AutomationCall } from './call.solid.tsx'
import { Fired } from './entry.solid.tsx'
import { AutomationsPanel } from './panel.solid.tsx'
import { ListAction } from './refs.ts'
import { timerWaits } from './waits.web.ts'

function waitTimers() {
  const list = useAction(ListAction, null, { conversation: ROOT, onError: keepLast, every: 5000 })
  const standing = useDocOf(() => ROOT, StandingDoc)
  return createMemo(() => timerWaits(list.data(), standing()))
}

export default defineWebExtension({
  provides: [provide(WaitTimers, waitTimers)],
  tools: { automation: AutomationCall },
  entries: { 'automations.fired': Fired },
  panels: [
    {
      id: 'automations',
      title: 'Automations',
      icon: TimerIcon,
      component: AutomationsPanel,
      order: 2.5,
    },
  ],
  commands: [
    {
      id: 'automations.open',
      title: 'Automations…',
      run: (shell) => {
        shell.showSurface('agent')
        shell.openPanel('automations')
      },
    },
  ],
})
