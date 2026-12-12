import type { ToolCall } from '@earendil-works/pi-ai'
import { defineWebExtension } from '@/sdk/solid'
import { GoalCall } from './call.solid.tsx'
import { ModelOnlyNote, ReportCard, StartedCard } from './cards.solid.tsx'
import { GoalPill } from './chip.solid.tsx'
import { GoalDialog, goalDialog } from './dialog.solid.tsx'

const proposes = (call: ToolCall) => call.name === 'goal' && call.arguments?.action === 'propose'

export default defineWebExtension({
  tools: { goal: GoalCall },
  entries: {
    'goal.started': StartedCard,
    'goal.report': ReportCard,
    'goal.note': ModelOnlyNote,
  },
  slots: { 'composer.top': { component: GoalPill, order: -1 }, overlay: [GoalDialog] },
  commands: [
    { id: 'goal.start', title: 'Go hands-off…', run: (context) => context.open(goalDialog) },
  ],
  compact: { tools: [proposes] },
})
