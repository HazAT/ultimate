import { defineWebExtension, ErrorReport, provide } from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { SubagentCall } from './call.solid.tsx'
import { DefinitionDialog } from './definitions.solid.tsx'
import { errorReport } from './error-report.solid.tsx'
import { AgentInbox } from './inbox.solid.tsx'
import { LandOnUltimate } from './land-on-ultimate.solid.tsx'
import { AgentInput, AgentMessages } from './messages.solid.tsx'
import { Agents, AgentsSummary } from './overview.solid.tsx'
import { RunningSubagents } from './running.solid.tsx'
import { talkToUltimate } from './ui.solid.tsx'

export default defineWebExtension({
  tools: { subagent: SubagentCall },
  compact: {
    tools: [(call) => call.name === 'subagent' && (call.arguments?.action ?? 'start') === 'start'],
  },
  entries: {
    'subagents.instruction': AgentInput,
    'subagents.report': AgentInput,
    'subagents.note': () => null,
  },
  inbox: AgentInbox,
  provides: [
    provide(ErrorReport, () => () => errorReport),
    settingsSection({
      id: 'agents',
      title: 'Agents & model families',
      order: 20,
      summary: AgentsSummary,
      body: Agents,
    }),
  ],
  slots: {
    overlay: [DefinitionDialog, LandOnUltimate],
    'header.right': [AgentMessages],
    'transcript.end': [RunningSubagents],
  },
  commands: [
    {
      id: 'subagents.ultimate',
      title: 'Talk to @ultimate',
      keys: 'mod+0',
      run: (context) => talkToUltimate(context),
    },
    {
      id: 'subagents.open',
      title: 'Show agent definitions',
      run: () => openSettings('agents'),
    },
  ],
})
