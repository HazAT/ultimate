import { defineWebExtension } from '@/sdk/solid'
import { PhoneButton, Picker, pickerDialog } from './picker.solid.tsx'
import { OpeningBar, Rail } from './rail.solid.tsx'

export default defineWebExtension({
  slots: {
    'shell.rail': Rail,
    overlay: [OpeningBar, Picker],
    'titlebar.right': [{ component: PhoneButton, phone: true }],
  },
  commands: [
    {
      id: 'projects.go',
      title: 'Go to project…',
      run: (context) => context.open(pickerDialog),
    },
  ],
})
