import { Switch } from '@/components/ui/switch.solid.tsx'
import {
  CompactEnabled,
  defineWebExtension,
  getUiState,
  provide,
  setUiState,
  useExtensionUiState,
} from '@/sdk/solid'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'

const enabledState = () => useExtensionUiState('enabled', true)
const enabledKey = 'ext.compact-transcript.enabled'

function Summary() {
  const [enabled] = enabledState()
  return <>{enabled() ? 'On' : 'Off'}</>
}

function Settings() {
  const enabled = enabledState()
  return (
    <div class="flex items-center justify-between gap-4">
      <div>
        <p class="text-sm font-medium">Compact transcript</p>
        <p class="text-xs text-muted-foreground">Fold work in every conversation.</p>
      </div>
      <Switch aria-label="Compact transcript" bind={enabled} />
    </div>
  )
}

export default defineWebExtension({
  compact: {
    when: () => true,
    tools: [
      'ask',
      'message',
      'branch',
      'workspace',
      'restart',
      'shell',
      (call) =>
        call.name === 'goal' && (call.arguments as { action?: unknown })?.action === 'propose',
    ],
  },
  provides: [
    provide(CompactEnabled, () => enabledState()[0]),
    settingsSection({
      id: 'compact-transcript',
      title: 'Compact transcript',
      order: 55,
      summary: Summary,
      body: Settings,
    }),
  ],
  commands: [
    {
      id: 'compact-transcript.toggle',
      title: 'Toggle compact transcript',
      group: 'Ultimate',
      run: () => setUiState(enabledKey, !(getUiState(enabledKey) ?? true)),
    },
    {
      id: 'compact-transcript.settings',
      title: 'Compact transcript settings…',
      run: () => openSettings('compact-transcript'),
    },
  ],
})
