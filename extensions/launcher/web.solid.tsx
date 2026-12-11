import { defineWebExtension, provide } from '@/sdk/solid'
import { PickerItems, RailEnd, RailKeepOpen, RowActions } from '../projects/ui.solid.tsx'
import { LaunchDialog, launchDialog } from './modal.solid.tsx'
import { pickerItems, RailEnd as LauncherRailEnd, RowMenu } from './rail.solid.tsx'

export default defineWebExtension({
  slots: { overlay: [LaunchDialog] },
  commands: [
    {
      id: 'launcher.new',
      title: 'New project…',
      run: (context) => context.open(launchDialog),
    },
  ],
  provides: [
    provide(RailKeepOpen, () => () => true),
    provide(RailEnd, LauncherRailEnd),
    provide(RowActions, RowMenu),
    provide(PickerItems, pickerItems),
  ],
})
