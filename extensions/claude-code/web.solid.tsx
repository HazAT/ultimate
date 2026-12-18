import { defineWebExtension } from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { ClaudeCode, ClaudeCodeSummary } from './settings.solid.tsx'

export default defineWebExtension({
  provides: [
    settingsSection({
      id: 'claude-code',
      title: 'Claude Code',
      order: 15,
      summary: ClaudeCodeSummary,
      body: ClaudeCode,
    }),
  ],
  commands: [
    {
      id: 'claude-code.panel',
      title: 'Claude Code setup…',
      opens: true,
      run: () => openSettings('claude-code'),
    },
  ],
})
