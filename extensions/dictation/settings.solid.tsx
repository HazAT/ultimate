import { Settings2 } from '@lucide/solid'
import { createSignal } from 'solid-js'
import { Button, buttonVariants } from '@/components/ui/button.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { chordOf, cn, formatKeys, sameKeys, useCommands } from '@/sdk/solid'
import { Switch } from '@/components/ui/switch.solid.tsx'
import {
  setShortcut,
  setSoundCues,
  setStreaming,
  setTalkMode,
  shortcut,
  soundCues,
  streamingOn,
  talkMode,
} from './routing.solid.tsx'

export function DictationSettings(props: { name: string }) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Dictation settings for ${props.name}`}
        class={cn(
          buttonVariants({ size: null, variant: 'ghost' }),
          'size-6 rounded-md text-muted-foreground data-open:bg-accent pointer-coarse:size-9',
        )}
        onPointerDown={(event) => event.preventDefault()}
        title="Dictation settings"
      >
        <Settings2 class="size-3.5" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={`Dictation settings options for ${props.name}`}
        class="w-64 p-0 font-mono text-[0.7188rem]"
        initialFocus="none"
        side="top"
      >
        <DictationOptions name={props.name} />
      </PopoverContent>
    </Popover>
  )
}

export function DictationOptions(props: { name: string }) {
  return (
    <>
      <div class="px-3 pt-2.5 pb-1 section-label">Dictation</div>
      <div class="flex flex-col gap-2.5 px-3 pt-1 pb-2.5 text-muted-foreground">
        <div class="flex items-center justify-between gap-3">
          Talk
          <SegmentedControl
            aria-label={`Talk mode for ${props.name}`}
            bind={[talkMode, setTalkMode]}
          >
            <SegmentedControlItem value="hold">Hold</SegmentedControlItem>
            <SegmentedControlItem value="tap">Tap</SegmentedControlItem>
          </SegmentedControl>
        </div>
        <div class="flex items-center justify-between gap-3">
          Talk shortcut
          <ShortcutRecorder name={props.name} />
        </div>
        <div class="flex items-center justify-between gap-3">
          Sound cues
          <Switch
            aria-label={`Dictation sound cues for ${props.name}`}
            bind={[soundCues, setSoundCues]}
          />
        </div>
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between gap-3">
            Stream words
            <Switch
              aria-label={`Stream dictation words for ${props.name}`}
              bind={[streamingOn, setStreaming]}
            />
          </div>
          <p class="text-[0.6563rem] leading-snug text-muted-foreground/70">
            Transcribes at each short pause and shows the words as you talk.
          </p>
        </div>
        <p class="text-[0.6563rem] leading-snug text-muted-foreground/70">
          Use a local transcriber: ask @ultimate to set it up.
        </p>
      </div>
    </>
  )
}

function ShortcutRecorder(props: { name: string }) {
  const commands = useCommands()
  const [listening, setListening] = createSignal(false)
  const [taken, setTaken] = createSignal<string>()
  const stop = () => {
    setListening(false)
    setTaken(undefined)
  }
  const record = (event: KeyboardEvent) => {
    event.preventDefault()
    if (event.key === 'Escape') return stop()
    const chord = chordOf(event)
    const hasKey = !['mod', 'ctrl', 'alt', 'shift'].includes(chord.split('+').at(-1)!)
    const hasModifier = chord.includes('+')
    if (!hasKey || !hasModifier) return undefined
    const command = commands().find(({ keys }) => keys && sameKeys(keys, chord))
    if (command) return setTaken(`${formatKeys(chord).join('+')} is ${command.title}`)
    setShortcut(chord)
    return stop()
  }
  return (
    <Button
      aria-label={`Talk shortcut for ${props.name}`}
      class={cn(
        'flex h-6 items-center gap-1 rounded-md border border-border/70 px-1.5 font-mono text-[0.6875rem] font-normal text-foreground/85 hover:bg-accent',
        listening() && 'border-brand/60 text-brand',
      )}
      onBlur={stop}
      onClick={(event) => {
        event.currentTarget.focus()
        setListening(true)
      }}
      onKeyDown={(event: KeyboardEvent) => listening() && record(event)}
      size={null}
      title="Click, then press a key with a modifier (Ctrl, Alt, Shift); Esc cancels"
      variant={null}
    >
      {listening() ? (taken() ?? 'press keys…') : formatKeys(shortcut()).join('+')}
    </Button>
  )
}
