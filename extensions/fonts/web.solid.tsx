import { Check } from '@lucide/solid'
import { createEffect, createMemo, createRoot, createSignal, For, Show } from 'solid-js'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Kbd } from '@/components/ui/kbd.solid.tsx'
import { cn, defineWebExtension, useDialog } from '@/sdk/solid'

type Kind = 'sans' | 'mono'
type Font = { name: string; stack?: string }
type Fonts = Record<Kind, string | null>

export const fonts: Record<Kind, Font[]> = {
  sans: [
    { name: 'Inter (default)' },
    { name: 'System', stack: 'system-ui, -apple-system, sans-serif' },
    { name: 'Segoe UI', stack: "'Segoe UI', sans-serif" },
    { name: 'Helvetica Neue', stack: "'Helvetica Neue', sans-serif" },
    { name: 'Avenir Next', stack: "'Avenir Next', sans-serif" },
    { name: 'Roboto', stack: 'Roboto, sans-serif' },
    { name: 'Noto Sans', stack: "'Noto Sans', sans-serif" },
    { name: 'Ubuntu', stack: 'Ubuntu, sans-serif' },
  ],
  mono: [
    { name: 'Default' },
    { name: 'SF Mono', stack: "ui-monospace, 'SF Mono', monospace" },
    { name: 'Menlo', stack: 'Menlo, monospace' },
    { name: 'Cascadia Mono', stack: "'Cascadia Mono', monospace" },
    { name: 'Consolas', stack: 'Consolas, monospace' },
    { name: 'Fira Code', stack: "'Fira Code', monospace" },
    { name: 'Source Code Pro', stack: "'Source Code Pro', monospace" },
    { name: 'DejaVu Sans Mono', stack: "'DejaVu Sans Mono', monospace" },
    { name: 'Ubuntu Mono', stack: "'Ubuntu Mono', monospace" },
  ],
}
const groups: [Kind, string][] = [
  ['sans', 'Interface'],
  ['mono', 'Code'],
]
const storageKey = (kind: Kind) => `ultimate.font.${kind}`
export const fontsDialog = 'fonts.select'

function rendersDifferentFromGenerics(font: Font) {
  if (!font.stack || font.stack.startsWith('system-ui')) return true
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return true
  const families = font.stack.slice(0, font.stack.lastIndexOf(','))
  return ['monospace', 'sans-serif', 'serif'].some((generic) => {
    context.font = `40px ${generic}`
    const plain = context.measureText('mmmmllliiWW0O@').width
    context.font = `40px ${families}, ${generic}`
    return context.measureText('mmmmllliiWW0O@').width !== plain
  })
}

const stackOf = (kind: Kind, name: string | null) =>
  fonts[kind].find((font) => font.name === name)?.stack

function setRootFonts({ sans, mono }: Fonts) {
  const root = document.documentElement.style
  const set = (name: string, value: string | undefined) =>
    value ? root.setProperty(name, value) : root.removeProperty(name)
  const monoStack = stackOf('mono', mono)
  const pickedMonoWithoutLigatures = monoStack && "'liga' 0, 'calt' 0"
  set('--font-sans', stackOf('sans', sans))
  set('--font-mono', monoStack)
  set('--default-mono-font-feature-settings', pickedMonoWithoutLigatures)
  set('--diffs-font-features', pickedMonoWithoutLigatures)
}

const offered = (kind: Kind, name: string | null) => (stackOf(kind, name) ? name : null)
const stored: Fonts = {
  sans: offered('sans', localStorage.getItem(storageKey('sans'))),
  mono: offered('mono', localStorage.getItem(storageKey('mono'))),
}
setRootFonts(stored)
const [kept, setKept] = createRoot(() => createSignal<Fonts>(stored))

function keep(next: Fonts) {
  setKept(next)
  for (const kind of ['sans', 'mono'] as const) {
    const name = next[kind]
    if (name) localStorage.setItem(storageKey(kind), name)
    else localStorage.removeItem(storageKey(kind))
  }
  setRootFonts(next)
}

function parse(value: string) {
  return value.split(':') as [Kind, string]
}

export function FontPicker() {
  const [open, setOpen] = useDialog(fontsDialog)
  const installedEachOpening = createMemo(() =>
    open()
      ? {
          sans: fonts.sans.filter(rendersDifferentFromGenerics),
          mono: fonts.mono.filter(rendersDifferentFromGenerics),
        }
      : undefined,
  )
  const preview = (value: string | null) => {
    if (!value) return setRootFonts(kept())
    const [kind, name] = parse(value)
    setRootFonts({ ...kept(), [kind]: name })
  }
  const choose = (value: string) => {
    const [kind, name] = parse(value)
    keep({ ...kept(), [kind]: offered(kind, name) })
  }
  createEffect(open, (isOpen) => {
    if (!isOpen) setRootFonts(kept())
  })
  return (
    <Dialog onOpenChange={setOpen} open={open()}>
      <DialogContent
        class="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 font-mono sm:max-w-xl"
        showCloseButton={false}
      >
        <DialogTitle class="sr-only">Select font</DialogTitle>
        <DialogDescription class="sr-only">
          Move through the list to preview a font. Enter keeps it; Escape closes the picker and puts
          back a font you only previewed.
        </DialogDescription>
        <Show when={installedEachOpening()}>
          {(available) => (
            <Command
              defaultValue={`sans:${kept().sans ?? fonts.sans[0].name}`}
              onAction={choose}
              filter="contains"
              onValueChange={preview}
            >
              <CommandInput
                aria-label="Find a font"
                class="text-[13px]"
                placeholder="Select font…"
              />
              <CommandList class="max-h-[50vh]">
                <For each={groups}>
                  {([kind, heading]) => (
                    <CommandGroup heading={heading}>
                      <For each={available()[kind]}>
                        {(font) => (
                          <FontRow
                            font={font}
                            heading={heading}
                            kind={kind}
                            marked={(kept()[kind] ?? fonts[kind][0].name) === font.name}
                          />
                        )}
                      </For>
                    </CommandGroup>
                  )}
                </For>
              </CommandList>
              <div class="flex items-center gap-3 border-t border-border/70 px-3 py-1.5 text-[11px] text-muted-foreground pointer-coarse:hidden">
                <span class="whitespace-nowrap">
                  <Kbd>↵</Kbd> keep
                </span>
                <span class="whitespace-nowrap">
                  <Kbd>esc</Kbd> close
                </span>
                <span class="ml-auto truncate max-sm:hidden">kept in this browser</span>
              </div>
            </Command>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function FontRow(props: { font: Font; heading: string; kind: Kind; marked: boolean }) {
  const style = () => ({
    'font-family': props.font.stack ?? `var(--font-${props.kind})`,
    ...(props.kind === 'mono' && props.font.stack ? { 'font-variant-ligatures': 'none' } : {}),
  })
  return (
    <CommandItem
      class="gap-2 py-1.5"
      keywords={[props.heading]}
      label={`${props.heading}: ${props.font.name}`}
      value={`${props.kind}:${props.font.name}`}
    >
      <Check class={cn('size-3.5 shrink-0', props.marked ? 'text-brand' : 'opacity-0')} />
      <span class="shrink-0 text-[13px] whitespace-nowrap" style={style()}>
        {props.font.name}
      </span>
      <span class="ml-auto truncate text-[12px] text-muted-foreground/70" style={style()}>
        {props.kind === 'mono' ? 'const x = a != b' : 'The quick brown fox'}
      </span>
    </CommandItem>
  )
}

export default defineWebExtension({
  slots: { overlay: [FontPicker] },
  commands: [
    {
      id: 'fonts.select',
      title: 'Select font…',
      group: 'Ultimate',
      run: (context) => context.open(fontsDialog),
    },
  ],
})
