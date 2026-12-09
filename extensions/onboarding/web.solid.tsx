import { createSignal } from 'solid-js'
import {
  api,
  defineWebExtension,
  ROOT,
  showSurface,
  switchConversation,
  useAction,
  useDialog,
  writerNow,
  writingAs,
} from '@/sdk/solid'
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
  }
  return (
    <FirstRun
      open={again() || (!navigator.webdriver && status.data()?.firstRun === true && !finished())}
      onDone={finish}
    />
  )
}

export default defineWebExtension({
  slots: { overlay: [Onboarding] },
  commands: [
    {
      id: 'onboarding.first-run',
      title: 'Get ready…',
      run: (context) => context.open(firstRunDialog),
    },
  ],
})
