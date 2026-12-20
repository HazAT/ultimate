import { For, Show } from 'solid-js'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Slider } from '@/components/ui/slider.solid.tsx'
import { speech } from './voice.solid.tsx'
import { SYSTEM, voices } from '../speech/ui.solid.tsx'

const speed = () => `${Number(speech.rate().toFixed(2))}×`

export function SpeechSettings(props: { name: string }) {
  const named = (label: string) => `${label} in ${props.name}`
  return (
    <Popover>
      <PopoverTrigger
        aria-label={named('Speech settings')}
        class="shrink-0 rounded px-1 font-mono text-[0.6875rem] text-muted-foreground tabular-nums transition-colors hover:text-foreground data-open:text-foreground"
        title="Voice and speed"
      >
        {speed()}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={named('Speech settings options')}
        class="w-64 p-0 font-mono text-[0.7188rem]"
        initialFocus="none"
        side="top"
      >
        <div class="px-3 pt-2.5 pb-1 section-label">Speech</div>
        <div class="flex flex-col gap-2.5 px-3 pt-1 pb-2.5 text-muted-foreground">
          <SpeechOptions name={props.name} />
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function SpeechOptions(props: { name: string }) {
  const named = (label: string) => `${label} in ${props.name}`
  const using = () => speech.serverVoice()?.provider ?? SYSTEM
  const provider = () => voices.providers().find((each) => each.id === using())
  const pickProvider = (id: string) => {
    if (id === SYSTEM) return voices.choose({ provider: SYSTEM, id: 'default' })
    const picked = voices.providers().find((each) => each.id === id)
    if (picked) voices.choose({ provider: id, id: picked.voices[0].id })
  }
  const voiceNote = () => {
    const chosen = voices.chosen()
    const missing = voices.providers().find((each) => each.id === chosen?.provider && !each.ready)
    if (missing) return `${missing.label} ${missing.why ?? 'is not ready'}`
    if (chosen && chosen.provider !== SYSTEM && !provider() && voices.known())
      return `${chosen.provider} is off or not installed`
    if (!speech.voiced() && using() === SYSTEM) return 'No system voices in this browser'
    return undefined
  }
  return (
    <>
      <div class="flex flex-col gap-2">
        Voice
        <SegmentedControl
          aria-label={named('Speech voice')}
          bind={[using, pickProvider]}
          class="flex-wrap"
        >
          <SegmentedControlItem disabled={!speech.voiced()} value={SYSTEM}>
            System
          </SegmentedControlItem>
          <For each={voices.providers()}>
            {(each) => (
              <SegmentedControlItem disabled={!each.ready} value={each.id}>
                {each.label}
              </SegmentedControlItem>
            )}
          </For>
        </SegmentedControl>
        <Show when={voiceNote()}>
          {(note) => (
            <span class="text-[0.6563rem] leading-snug text-muted-foreground/70">{note()}</span>
          )}
        </Show>
        <Show when={provider()}>
          {(shown) => (
            <SegmentedControl
              aria-label={named(`${shown().label} voice`)}
              bind={[
                () => speech.serverVoice()?.id ?? '',
                (id: string) => voices.choose({ provider: shown().id, id }),
              ]}
              class={shown().voices.length > 4 ? 'grid grid-cols-4' : 'flex'}
            >
              <For each={shown().voices}>
                {(voice) => (
                  <SegmentedControlItem class="justify-center" value={voice.id}>
                    {voice.label}
                  </SegmentedControlItem>
                )}
              </For>
            </SegmentedControl>
          )}
        </Show>
      </div>
      <label class="flex items-center justify-between gap-3">
        Speed
        <span class="flex items-center gap-2">
          <Slider
            aria-label={named('Speech speed')}
            bind={[speech.rate, speech.setRate]}
            class="w-24"
            max={2}
            min={0.8}
            step={0.05}
          />
          <span class="w-9 text-right text-foreground/85 tabular-nums">{speed()}</span>
        </span>
      </label>
    </>
  )
}
