import { ChevronRight, Settings as SettingsIcon } from '@lucide/solid'
import { createEffect, createMemo, For, untrack } from 'solid-js'
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from '@/components/ui/accordion.solid.tsx'
import {
  Contribution,
  ErrorCard,
  Header,
  StatusLine,
  errorMessage,
  useAllProvidedEntries,
  useExternal,
  useUiState,
  writingAs,
} from '@/sdk/solid'
import { requested, SettingsSection } from './points.web.ts'

export const OPEN_KEY = 'ext.settings.open'

const fallback = (extension: string, error: unknown) => (
  <ErrorCard error={errorMessage(error)} extension={extension} />
)

export function Settings() {
  const provided = useAllProvidedEntries(SettingsSection, () => null)
  const sections = createMemo(() =>
    provided()
      .map(({ value, extension, version }) => ({ ...value, extension, version }))
      .toSorted((a, b) => a.order - b.order || a.title.localeCompare(b.title)),
  )
  const [open, setOpen] = useUiState<string[]>(OPEN_KEY, [])
  const request = useExternal(requested.get, requested.subscribe)
  const items = new Map<string, HTMLElement>()
  let scrollTo: string | undefined
  const reveal = (id: string) =>
    items.get(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  createEffect(
    () => ({
      wanted: request(),
      known: sections().some((item) => item.id === request()?.id),
      opened: open(),
    }),
    ({ wanted, known, opened }) => {
      if (!wanted?.id || !known) return
      const id = wanted.id
      requested.set(undefined)
      if (opened.includes(id)) reveal(id)
      else {
        scrollTo = id
        writingAs(wanted.source, () => setOpen([...opened, id]))
      }
    },
  )
  return (
    <>
      <Header>
        <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
          <SettingsIcon class="size-4 text-muted-foreground" /> Settings
        </span>
      </Header>
      <main class="min-h-0 flex-1 overflow-y-auto">
        <Accordion
          aria-label="Settings sections"
          bind={[open, setOpen]}
          class="mx-auto w-full max-w-3xl px-4 pt-6 pb-16 sm:px-8"
          multiple
        >
          <For each={sections()} keyed={(item) => item.id}>
            {(section) => {
              const id = untrack(() => section().id)
              return (
                <AccordionItem
                  class="scroll-mt-4 border-b border-border/60 first:border-t"
                  onOpenChangeComplete={(isOpen) => {
                    if (isOpen && scrollTo === id) {
                      scrollTo = undefined
                      reveal(id)
                    }
                  }}
                  ref={(element: HTMLElement) => void items.set(id, element)}
                  value={id}
                >
                  <AccordionHeader>
                    <AccordionTrigger class="group/section h-auto min-h-0 gap-3 rounded-none px-3 py-3.5 text-[0.8438rem] hover:bg-accent/30 focus-visible:bg-accent/40 focus-visible:ring-0">
                      <ChevronRight class="size-3.5 shrink-0 text-muted-foreground/60 transition-transform duration-200 group-data-open/section:rotate-90 group-hover/section:text-foreground" />
                      <span class="shrink-0 font-medium text-foreground">{section().title}</span>
                      <span class="ml-auto min-w-0 truncate text-right font-mono text-[0.7188rem] text-muted-foreground">
                        <Contribution
                          fallback={fallback}
                          item={{ ...section(), component: section().summary }}
                          props={{}}
                        />
                      </span>
                    </AccordionTrigger>
                  </AccordionHeader>
                  <AccordionPanel class="h-(--accordion-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
                    <div class="pb-5">
                      <Contribution
                        fallback={fallback}
                        item={{ ...section(), component: section().body }}
                        props={{}}
                      />
                    </div>
                  </AccordionPanel>
                </AccordionItem>
              )
            }}
          </For>
        </Accordion>
      </main>
      <StatusLine />
    </>
  )
}
