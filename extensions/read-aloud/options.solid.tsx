import { For, Show } from 'solid-js'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { Slider } from '@/components/ui/slider.solid.tsx'
import { speech } from './voice.solid.tsx'
import { GEMINI_VOICES, VOICES } from './voices.shared.ts'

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
  const keyed = () => speech.keyed() === true
  const geminiKeyed = () => speech.geminiKeyed() === true
  const voiceNote = () => {
    const missing = [
      speech.keyed() === false && 'OPENAI_API_KEY',
      speech.geminiKeyed() === false && 'GEMINI_API_KEY',
    ].filter(Boolean)
    const needsKey =
      missing.length > 0 && `Server voices need ${missing.join(' or ')} in ⌘K → Secrets`
    const using = speech.provider()
    if (speech.voiced()) return using ? undefined : needsKey
    if (!using) return `No system voices in this browser. ${needsKey || ''}`.trim()
    return `No system voices in this browser · speaking with ${using === 'openai' ? 'OpenAI' : 'Gemini'}`
  }
  return (
    <>
      <div class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-3">
          Voice
          <SegmentedControl
            aria-label={named('Speech voice')}
            bind={[() => speech.provider() ?? 'system', speech.setVoice]}
          >
            <SegmentedControlItem disabled={!speech.voiced()} value="system">
              System
            </SegmentedControlItem>
            <SegmentedControlItem disabled={!keyed()} value="openai">
              OpenAI
            </SegmentedControlItem>
            <SegmentedControlItem disabled={!geminiKeyed()} value="gemini">
              Gemini
            </SegmentedControlItem>
          </SegmentedControl>
        </div>
        <Show when={voiceNote()}>
          {(note) => (
            <span class="text-[0.6563rem] leading-snug text-muted-foreground/70">{note()}</span>
          )}
        </Show>
        <Show when={speech.provider() === 'openai'}>
          <SegmentedControl
            aria-label={named('OpenAI voice')}
            bind={[speech.openaiVoice, speech.setOpenaiVoice]}
            class="grid grid-cols-5"
          >
            <For each={VOICES}>
              {(name) => (
                <SegmentedControlItem class="justify-center" value={name}>
                  {name}
                </SegmentedControlItem>
              )}
            </For>
          </SegmentedControl>
        </Show>
        <Show when={speech.provider() === 'gemini'}>
          <SegmentedControl
            aria-label={named('Gemini voice')}
            bind={[speech.geminiVoice, speech.setGeminiVoice]}
            class="grid grid-cols-4"
          >
            <For each={GEMINI_VOICES}>
              {(name) => (
                <SegmentedControlItem class="justify-center" value={name}>
                  {name}
                </SegmentedControlItem>
              )}
            </For>
          </SegmentedControl>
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
