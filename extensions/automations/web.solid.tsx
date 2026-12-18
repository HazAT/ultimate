import { TimerIcon } from '@lucide/solid'
import { createMemo } from 'solid-js'
import { defineWebExtension, provide, ROOT, useConversationId, useDocOf } from '@/sdk/solid'
import { WaitTimers } from '../messages/ui.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import { AutomationCall } from './call.solid.tsx'
import { Fired } from './entry.solid.tsx'
import { AutomationsPanel } from './panel.solid.tsx'
import { PromptBars } from './prompt-bar.solid.tsx'
import { timerWaits } from './armed.web.ts'
import { ArmedGlyph, AutomationDialog, useAutomations } from './ui.solid.tsx'

function waitTimers() {
  const list = useAutomations()
  const standing = useDocOf(() => ROOT, StandingDoc)
  return createMemo(() => timerWaits(list.data(), standing()))
}

function HeaderGlyph() {
  const id = useConversationId()
  return <ArmedGlyph conversation={id()} />
}

export default defineWebExtension({
  provides: [provide(WaitTimers, waitTimers)],
  composer: PromptBars,
  slots: { 'header.right': [{ component: HeaderGlyph, order: -2 }], overlay: [AutomationDialog] },
  panels: [
    {
      id: 'automations',
      title: 'Automations',
      icon: TimerIcon,
      component: AutomationsPanel,
      order: 3,
    },
  ],
  tools: { automation: AutomationCall },
  entries: { 'automations.fired': Fired },
  commands: [
    {
      id: 'automations.open',
      title: 'Show automations',
      opens: true,
      run: (context) => context.openPanel('automations'),
    },
  ],
})
