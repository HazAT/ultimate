import { defineWebExtension } from '@/sdk/solid'
import { WorkspaceCall } from './call.solid.tsx'
import { LanderComposer } from './lander-composer.solid.tsx'
import { LanderLogEntry, LanderReport } from './log.solid.tsx'
import { StillOpen } from './still-open.solid.tsx'

export default defineWebExtension({
  composer: LanderComposer,
  tools: { workspace: WorkspaceCall },
  entries: {
    'ultimate.lander': LanderLogEntry,
    'workspaces.lander-report': LanderReport,
    'workspaces.still-open': StillOpen,
  },
})
