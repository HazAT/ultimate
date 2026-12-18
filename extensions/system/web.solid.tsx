import type { TaskId } from '@earendil-works/pi-durable'
import { GanttChartIcon } from '@lucide/solid'
import type { Accessor } from 'solid-js'
import { createMemo } from 'solid-js'
import { defineWebExtension, provide, ROOT, RunStart, useAction } from '@/sdk/solid'
import { NavigationReporter } from './navigation.solid.tsx'
import { System } from './surface.solid.tsx'
import { StartedAction } from './refs.ts'

function runStart(task: Accessor<TaskId | undefined>) {
  const read = createMemo(() => {
    const id = task()
    if (id === undefined) return () => undefined
    const { data } = useAction(StartedAction, { id }, { conversation: ROOT })
    return data
  })
  return () => read()()
}

export default defineWebExtension({
  surfaces: [
    {
      id: 'system',
      title: 'System',
      icon: GanttChartIcon,
      description: 'What every agent is doing, and everything recorded, live',
      order: 50,
      component: System,
    },
  ],
  commands: [
    {
      id: 'system.open',
      title: 'Open System',
      opens: true,
      run: (context) => context.showSurface('system'),
    },
  ],
  provides: [provide(RunStart, runStart)],
  slots: { overlay: [NavigationReporter] },
})
