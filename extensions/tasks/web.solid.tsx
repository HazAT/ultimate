import { ListTreeIcon } from '@lucide/solid'
import { defineWebExtension } from '@/sdk/solid'
import { TasksPanel } from './panel.solid.tsx'

export default defineWebExtension({
  panels: [{ id: 'tasks', title: 'Tasks', icon: ListTreeIcon, component: TasksPanel, order: 1 }],
  commands: [
    {
      id: 'tasks.open',
      title: 'Show the task graph',
      opens: true,
      run: (context) => context.openPanel('tasks'),
    },
  ],
})
