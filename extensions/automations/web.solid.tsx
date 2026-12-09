import { createMemo } from 'solid-js'
import { defineWebExtension, keepLast, provide, ROOT, useAction, useDocOf } from '@/sdk/solid'
import { WaitTimers } from '../messages/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { AutomationCall } from './call.solid.tsx'
import { Fired } from './entry.solid.tsx'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { AutomationsList, AutomationsSummary, Compaction, NudgeSummary } from './settings.solid.tsx'
import { ListAction } from './refs.ts'
import { timerWaits } from './waits.web.ts'

function waitTimers() {
  const list = useAction(ListAction, null, { conversation: ROOT, onError: keepLast, every: 5000 })
  const standing = useDocOf(() => ROOT, StandingDoc)
  return createMemo(() => timerWaits(list.data(), standing()))
}

export default defineWebExtension({
  provides: [
    provide(WaitTimers, waitTimers),
    settingsSection({
      id: 'automations',
      title: 'Automations',
      order: 60,
      summary: AutomationsSummary,
      body: AutomationsList,
    }),
    settingsSection({
      id: 'compaction',
      title: 'Compaction',
      order: 70,
      summary: NudgeSummary,
      body: Compaction,
    }),
  ],
  tools: { automation: AutomationCall },
  entries: { 'automations.fired': Fired },
  commands: [
    { id: 'automations.open', title: 'Automations…', run: () => openSettings('automations') },
    { id: 'automations.nudge', title: 'Compaction nudge…', run: () => openSettings('compaction') },
  ],
})
