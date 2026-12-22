import { defineWebExtension } from '@/sdk/solid'
import { BackgroundEnded } from './background.solid.tsx'
import { Bash, BashLine } from './bash.solid.tsx'
import { openSettings, settingsSection } from '../settings/ui.solid.tsx'
import { EditorSection, EditorSummary } from './editor.solid.tsx'
import { Edit, EditLine, Read, ReadLine, Write, WriteLine } from './files.solid.tsx'
import { ProjectImage, ProjectImageLink } from './image.solid.tsx'

export default defineWebExtension({
  provides: [
    settingsSection({
      id: 'editor',
      title: 'Open in editor',
      order: 70,
      summary: EditorSummary,
      body: EditorSection,
    }),
  ],
  commands: [
    {
      id: 'editor.settings',
      title: 'Open in editor…',
      opens: true,
      run: () => openSettings('editor'),
    },
  ],
  entries: { 'coding-tools.background-ended': BackgroundEnded },
  image: ProjectImage,
  link: ProjectImageLink,
  tools: { read: Read, write: Write, edit: Edit, bash: Bash },
  toolLines: {
    read: ReadLine,
    write: WriteLine,
    edit: EditLine,
    bash: BashLine,
  },
})
