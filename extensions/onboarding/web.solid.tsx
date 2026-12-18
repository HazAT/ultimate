import { createMemo, createSignal } from 'solid-js'
import {
  api,
  defineWebExtension,
  FirstRunSetup,
  provide,
  ROOT,
  showSurface,
  switchConversation,
  useAction,
  useDialog,
  writerNow,
  writingAs,
} from '@/sdk/solid'
import { DEFAULT_FAMILY } from '../../lib/families.shared.ts'
import { runsOn, useFamilies } from '../models/ui.solid.tsx'
import { StandingAction } from '../subagents/refs.ts'
import { FirstRun } from './get-ready.solid.tsx'
import { StatusAction } from './refs.ts'

const firstRunDialog = 'onboarding.first-run'

function Onboarding() {
  const status = useAction(StatusAction, null, { conversation: ROOT })
  const [finished, setFinished] = createSignal(false)
  const [again, setAgain] = useDialog(firstRunDialog)
  const finish = async (skipped: boolean) => {
    const source = writerNow()
    const id = skipped ? undefined : await api.action(StandingAction, { name: 'ultimate' })
    writingAs(source, () => {
      if (id !== undefined) {
        switchConversation(id)
        showSurface('agent')
      }
      setFinished(true)
      setAgain(false)
    })
    await status.refetch()
  }
  return (
    <FirstRun
      open={again() || (!navigator.webdriver && status.data()?.firstRun === true && !finished())}
      onDone={finish}
    />
  )
}

function firstRunSetup() {
  const status = useAction(StatusAction, null, { conversation: ROOT })
  const families = useFamilies()
  const [, setOpen] = useDialog(firstRunDialog)
  const defaultSaved = () => {
    const family = families()?.families.find((item) => item.name === DEFAULT_FAMILY)
    return !!family && !!runsOn(family)
  }
  return createMemo(() => ({
    choosing: status.data()?.firstRun === true && !defaultSaved(),
    open: () => setOpen(true),
  }))
}

export default defineWebExtension({
  provides: [provide(FirstRunSetup, firstRunSetup)],
  slots: { overlay: [Onboarding] },
  commands: [
    {
      id: 'onboarding.first-run',
      title: 'Get ready…',
      opens: true,
      run: (context) => context.open(firstRunDialog),
    },
  ],
})
