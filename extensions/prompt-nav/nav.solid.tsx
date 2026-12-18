import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { ArrowDown, ArrowUp } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command.solid.tsx'
import { Kbd, KbdGroup } from '@/components/ui/kbd.solid.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.solid.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.solid.tsx'
import {
  cn,
  events,
  formatAgo,
  formatKeys,
  useCommands,
  useConversationId,
  useDialog,
  useEvent,
  useNow,
  useTranscript,
  useTranscriptElements,
} from '@/sdk/solid'
import { deadline } from '@ultimate/lib/timers.shared.ts'
import type { Cancel } from '@ultimate/lib/timers.shared.ts'
import {
  activePromptIndex,
  extractHumanPrompts,
  filterPrompts,
  outlineDialogId,
  stepIndex,
} from './prompts.web.ts'
import type { HumanPrompt, IndexedPrompt, PromptPosition } from './prompts.web.ts'

export const PREV_COMMAND = 'prompt-nav.previous'
export const NEXT_COMMAND = 'prompt-nav.next'
export const OUTLINE_COMMAND = 'prompt-nav.outline'
export const STEP_EVENT = 'prompt-nav:step'

const PILL_HEIGHT_PX = 28
const BOTTOM_OFFSET_PX = 12
const GUTTER_MIN_SPACE_PX = 148
const JUMP_TOP_MARGIN_PX = 16
const JUMP_LOCK_MS = 650
const AT_BOTTOM_THRESHOLD_PX = 8
const PULSE_DURATION_MS = 950

const mountedPromptCounts = new Map<ConversationId, number>()

export const hasMountedPrompts = (conversationId: ConversationId | undefined) =>
  conversationId !== undefined && (mountedPromptCounts.get(conversationId) ?? 0) >= 2

const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

function pulseTarget(row: Element): HTMLElement | undefined {
  const candidate =
    row.querySelector('[data-from="user"] .rounded-lg') ??
    row.querySelector('.rounded-lg') ??
    row.querySelector('[data-compact-answer-ref]') ??
    row
  return candidate instanceof HTMLElement ? candidate : undefined
}

let activePulse: Animation | undefined

function pulseRow(row: Element) {
  activePulse?.cancel()
  activePulse = undefined
  if (prefersReducedMotion()) return
  const target = pulseTarget(row)
  if (!target || typeof target.animate !== 'function') return
  const animation = target.animate(
    [
      { boxShadow: '0 0 0 0px color-mix(in oklch, var(--brand) 0%, transparent)' },
      { boxShadow: '0 0 0 2px color-mix(in oklch, var(--brand) 55%, transparent)', offset: 0.16 },
      { boxShadow: '0 0 0 2px color-mix(in oklch, var(--brand) 38%, transparent)', offset: 0.55 },
      { boxShadow: '0 0 0 0px color-mix(in oklch, var(--brand) 0%, transparent)' },
    ],
    { duration: PULSE_DURATION_MS, easing: 'ease-out' },
  )
  activePulse = animation
  animation.finished.then(
    () => {
      if (activePulse === animation) activePulse = undefined
    },
    () => {
      if (activePulse === animation) activePulse = undefined
    },
  )
}

function Keys(props: { keys?: string }) {
  return (
    <Show when={props.keys}>
      {(keys) => (
        <KbdGroup class="ml-1.5">
          <For each={formatKeys(keys())}>
            {(part) => <Kbd class="h-4 min-w-4 text-[0.625rem]">{part}</Kbd>}
          </For>
        </KbdGroup>
      )}
    </Show>
  )
}

export function PromptNav() {
  const id = useConversationId()
  const entries = useTranscript()
  const prompts = createMemo(() => extractHumanPrompts(entries(), id()))

  createEffect(
    () => ({ id: id(), count: prompts().length }),
    ({ id: conversation, count }) => {
      if (conversation === undefined) return undefined
      mountedPromptCounts.set(conversation, count)
      return () => {
        mountedPromptCounts.delete(conversation)
      }
    },
  )

  return (
    <Show when={prompts().length >= 2 ? id() : undefined} keyed>
      {(conversation) => {
        const [open, setOpen] = useDialog(outlineDialogId(conversation))
        onCleanup(() => setOpen(false))
        return (
          <PromptNavBar
            conversation={conversation}
            onOpenChange={setOpen}
            open={open()}
            prompts={prompts()}
          />
        )
      }}
    </Show>
  )
}

function PromptNavBar(props: {
  conversation: ConversationId
  prompts: readonly HumanPrompt[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { scroll, content } = useTranscriptElements()
  const commands = useCommands()
  let strip!: HTMLDivElement

  const [currentIndex, setCurrentIndex] = createSignal<number>()
  const [layout, setLayout] = createSignal<{ height: number; inGutter: boolean }>()
  const [stickyTop, setStickyTop] = createSignal(0)

  let jumpLock: { entryId: EntryId; release: Cancel } | undefined
  let resync: (() => void) | undefined
  const clearJumpLock = () => {
    jumpLock?.release()
    jumpLock = undefined
  }
  onCleanup(() => {
    clearJumpLock()
  })

  const commandKeys = (id: string) => commands().find((item) => item.id === id)?.keys
  const prevKeys = createMemo(() => commandKeys(PREV_COMMAND))
  const nextKeys = createMemo(() => commandKeys(NEXT_COMMAND))

  const clampedIndex = createMemo(() => {
    const raw = currentIndex() ?? props.prompts.length - 1
    return Math.max(0, Math.min(props.prompts.length - 1, raw))
  })

  const indexed = createMemo<IndexedPrompt[]>(() =>
    props.prompts.map((prompt, index) => ({ ...prompt, index })),
  )

  const measureActive = (root: HTMLElement, list: HTMLElement, prompts: readonly HumanPrompt[]) => {
    if (prompts.length === 0) return
    if (jumpLock) {
      const lockedIndex = prompts.findIndex((item) => item.entryId === jumpLock!.entryId)
      if (lockedIndex >= 0) setCurrentIndex(lockedIndex)
      return
    }
    const rootRect = root.getBoundingClientRect()
    const positions: PromptPosition[] = []
    const matchedIndices: number[] = []
    for (let i = 0; i < prompts.length; i++) {
      const row = list.querySelector(`[data-entry-id="${prompts[i].entryId}"]`)
      if (!row) continue
      const rect = row.getBoundingClientRect()
      positions.push({ top: rect.top - rootRect.top, bottom: rect.bottom - rootRect.top })
      matchedIndices.push(i)
    }
    if (positions.length === 0) return
    const distanceToBottom = root.scrollHeight - root.scrollTop - root.clientHeight
    const active = activePromptIndex(positions, {
      height: root.clientHeight,
      scrollTop: root.scrollTop,
      atBottom: distanceToBottom <= AT_BOTTOM_THRESHOLD_PX,
    })
    if (active >= 0) setCurrentIndex(matchedIndices[active])
  }

  createEffect(
    () => ({ root: scroll(), list: content(), prompts: props.prompts }),
    ({ root, list, prompts }) => {
      if (!root || !list) {
        resync = undefined
        return undefined
      }
      const sync = () => {
        setStickyTop(Math.max(0, strip.offsetTop - root.scrollTop))
        measureActive(root, list, prompts)
      }
      resync = sync
      const onScroll = () => sync()
      const onScrollEnd = () => {
        if (!jumpLock) return
        clearJumpLock()
        sync()
      }
      const onUserScroll = (event: Event) => {
        if (!event.isTrusted || !jumpLock) return
        clearJumpLock()
      }
      root.addEventListener('scroll', onScroll, { passive: true })
      root.addEventListener('scrollend', onScrollEnd, { passive: true })
      for (const type of ['wheel', 'touchstart', 'pointerdown'] as const)
        root.addEventListener(type, onUserScroll, { passive: true })
      const mutations = new MutationObserver(sync)
      mutations.observe(list, { childList: true, subtree: true })
      const resize = new ResizeObserver(sync)
      resize.observe(list)
      sync()
      return () => {
        if (resync === sync) resync = undefined
        root.removeEventListener('scroll', onScroll)
        root.removeEventListener('scrollend', onScrollEnd)
        for (const type of ['wheel', 'touchstart', 'pointerdown'] as const)
          root.removeEventListener(type, onUserScroll)
        mutations.disconnect()
        resize.disconnect()
      }
    },
  )

  createEffect(scroll, (root) => {
    if (!root) return undefined
    const measure = () => {
      const rootRect = root.getBoundingClientRect()
      const stripRect = strip.getBoundingClientRect()
      const rightSpace = rootRect.left + root.clientWidth - stripRect.right
      setLayout({
        height: root.clientHeight,
        inGutter: rightSpace >= GUTTER_MIN_SPACE_PX,
      })
      setStickyTop(Math.max(0, strip.offsetTop - root.scrollTop))
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(root)
    let pinned = strip.parentElement
    while (pinned && getComputedStyle(pinned).display === 'contents') pinned = pinned.parentElement
    if (pinned) resize.observe(pinned)
    return () => resize.disconnect()
  })

  const jumpTo = (index: number) => {
    const prompts = props.prompts
    if (prompts.length === 0) return
    const targetIndex = Math.max(0, Math.min(prompts.length - 1, index))
    const target = prompts[targetIndex]
    const root = scroll()
    const list = content()
    const row = list?.querySelector(`[data-entry-id="${target.entryId}"]`)
    if (!root || !row) {
      setCurrentIndex(targetIndex)
      clearJumpLock()
      events.emit('ultimate:reveal-entry', {
        conversationId: props.conversation,
        entryId: target.entryId,
      })
      return
    }
    const rootRect = root.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    const targetTop = Math.max(0, root.scrollTop + rowRect.top - rootRect.top - JUMP_TOP_MARGIN_PX)
    if (targetTop < root.scrollTop && typeof WheelEvent === 'function')
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }))
    setCurrentIndex(targetIndex)
    clearJumpLock()
    jumpLock = {
      entryId: target.entryId,
      release: deadline(JUMP_LOCK_MS, () => {
        jumpLock = undefined
        resync?.()
      }),
    }
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'instant' : 'smooth'
    if (typeof root.scrollTo === 'function') root.scrollTo({ top: targetTop, behavior })
    else root.scrollTop = targetTop
    pulseRow(row)
  }

  const step = (delta: -1 | 1) => {
    const next = stepIndex(clampedIndex(), props.prompts.length, delta)
    if (next >= 0) jumpTo(next)
  }

  useEvent(STEP_EVENT, (value) => {
    const payload = value as { conversationId?: ConversationId; direction?: -1 | 1 } | undefined
    if (
      payload?.conversationId === props.conversation &&
      (payload.direction === -1 || payload.direction === 1)
    )
      step(payload.direction)
  })

  const atFirst = () => clampedIndex() <= 0
  const atLast = () => clampedIndex() >= props.prompts.length - 1
  const pillTop = () => {
    const frame = layout()
    if (!frame) return 0
    return Math.max(8, frame.height - stickyTop() - PILL_HEIGHT_PX - BOTTOM_OFFSET_PX)
  }

  return (
    <div class="relative h-0" data-ui="prompt-nav" ref={strip}>
      <Show when={layout()}>
        {(frame) => (
          <nav
            aria-label="Human prompt navigation"
            class={cn(
              'pointer-events-auto absolute inline-flex h-7 items-center rounded-full border border-border/70 bg-popover/95 shadow-sm backdrop-blur-sm',
              frame().inGutter ? 'left-full ml-3' : 'right-0',
            )}
            style={{ top: `${pillTop()}px` }}
          >
            <Tooltip delay={450}>
              <TooltipTrigger
                aria-disabled={atFirst() ? 'true' : undefined}
                aria-label="Previous human prompt"
                onClick={() => {
                  if (!atFirst()) step(-1)
                }}
                render={(trigger) => (
                  <Button
                    {...trigger}
                    class="flex h-full w-7 items-center justify-center rounded-l-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-35 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground"
                    size={null}
                    variant={null}
                  >
                    <ArrowUp aria-hidden="true" class="size-3.5" />
                  </Button>
                )}
              />
              <TooltipContent class="flex items-center" data-agent-hidden side="top">
                Previous prompt
                <Keys keys={prevKeys()} />
              </TooltipContent>
            </Tooltip>

            <Popover onOpenChange={props.onOpenChange} open={props.open}>
              <PopoverTrigger
                aria-label={`Prompt outline (${clampedIndex() + 1} of ${props.prompts.length})`}
                class="flex h-full items-center gap-1 border-x border-border/60 px-2.5 font-mono text-[0.6875rem] font-normal tabular-nums text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-open:bg-accent data-open:text-foreground"
                title="Open prompt outline"
              >
                <span class="text-foreground">{clampedIndex() + 1}</span>
                <span class="text-muted-foreground/55">/</span>
                <span>{props.prompts.length}</span>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                aria-label="Prompt outline"
                class="w-96 max-w-[calc(100vw-1.5rem)] overflow-hidden p-0 shadow-lg"
                side="top"
                sideOffset={8}
              >
                <Show when={props.open}>
                  <PromptOutline
                    currentIndex={clampedIndex()}
                    nextKeys={nextKeys()}
                    onSelect={(index) => {
                      props.onOpenChange(false)
                      jumpTo(index)
                    }}
                    prevKeys={prevKeys()}
                    prompts={indexed()}
                  />
                </Show>
              </PopoverContent>
            </Popover>

            <Tooltip delay={450}>
              <TooltipTrigger
                aria-disabled={atLast() ? 'true' : undefined}
                aria-label="Next human prompt"
                onClick={() => {
                  if (!atLast()) step(1)
                }}
                render={(trigger) => (
                  <Button
                    {...trigger}
                    class="flex h-full w-7 items-center justify-center rounded-r-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-35 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground"
                    size={null}
                    variant={null}
                  >
                    <ArrowDown aria-hidden="true" class="size-3.5" />
                  </Button>
                )}
              />
              <TooltipContent class="flex items-center" data-agent-hidden side="top">
                Next prompt
                <Keys keys={nextKeys()} />
              </TooltipContent>
            </Tooltip>
          </nav>
        )}
      </Show>
    </div>
  )
}

function PromptOutline(props: {
  prompts: readonly IndexedPrompt[]
  currentIndex: number
  prevKeys?: string
  nextKeys?: string
  onSelect: (index: number) => void
}) {
  const [query, setQuery] = createSignal('')
  const [highlight, setHighlight] = createSignal<string | null>()
  const now = useNow(30_000)
  let listEl: HTMLDivElement | undefined

  const filtered = createMemo(() => filterPrompts(props.prompts, query()))
  const currentId = () => {
    const item = props.prompts[props.currentIndex]
    return item ? String(item.entryId) : undefined
  }
  const startAt = () => {
    const rows = filtered()
    if (rows.length === 0) return null
    if (!query().trim()) {
      const current = currentId()
      if (current && rows.some((row) => String(row.entryId) === current)) return current
    }
    return String(rows[0].entryId)
  }

  let revealedInitial = false
  createEffect(
    () => currentId(),
    (current) => {
      if (revealedInitial || !current || !listEl) return
      revealedInitial = true
      const item = listEl.querySelector(`[data-prompt-entry="${current}"]`)
      if (item && typeof item.scrollIntoView === 'function')
        item.scrollIntoView({ block: 'nearest' })
    },
  )

  const activate = (value: string) => {
    const found = props.prompts.find((item) => String(item.entryId) === value)
    if (found) props.onSelect(found.index)
  }

  return (
    <Command
      autoHighlight={false}
      class="bg-popover"
      filter={false}
      onAction={(value) => activate(value)}
      onQueryChange={(next) => {
        setQuery(next)
        setHighlight(undefined)
      }}
      onValueChange={setHighlight}
      query={query()}
      value={highlight() ?? startAt()}
    >
      <CommandInput
        aria-label="Filter human prompts"
        class="h-8 text-[0.8125rem]"
        placeholder="Jump to prompt…"
      />
      <div
        ref={(element) => {
          listEl = element
        }}
      >
        <CommandList class="max-h-72 overflow-y-auto p-1">
          <CommandEmpty class="py-5 text-center font-mono text-[0.7188rem] text-muted-foreground">
            No matching prompts
          </CommandEmpty>
          <For each={filtered()} keyed={(item) => item.entryId}>
            {(item) => {
              const isCurrent = () => item().index === props.currentIndex
              return (
                <CommandItem
                  aria-current={isCurrent() ? 'location' : undefined}
                  class={cn(
                    'flex items-center gap-2 rounded-sm px-2 py-1.5',
                    isCurrent() && 'bg-brand/8',
                  )}
                  data-prompt-entry={item().entryId}
                  label={`${item().index + 1}. ${item().preview}`}
                  value={String(item().entryId)}
                >
                  <span
                    class={cn(
                      'w-5 shrink-0 text-right font-mono text-[0.6875rem] tabular-nums',
                      isCurrent() ? 'font-medium text-brand' : 'text-muted-foreground/60',
                    )}
                  >
                    {item().index + 1}
                  </span>{' '}
                  <span
                    aria-hidden="true"
                    class={cn(
                      'size-1.5 shrink-0 rounded-full',
                      isCurrent() ? 'bg-brand' : 'bg-transparent',
                    )}
                  />
                  <span
                    class={cn(
                      'min-w-0 flex-1 truncate font-sans text-[0.8125rem]',
                      isCurrent() ? 'font-medium text-foreground' : 'text-foreground/90',
                    )}
                  >
                    {item().preview}
                  </span>{' '}
                  <Show when={item().timestamp}>
                    {(timestamp) => (
                      <span class="shrink-0 font-mono text-[0.6875rem] tabular-nums text-muted-foreground/65">
                        {formatAgo(timestamp(), now())}
                      </span>
                    )}
                  </Show>
                </CommandItem>
              )
            }}
          </For>
        </CommandList>
      </div>
      <div class="flex items-center justify-between border-t border-border/60 px-2.5 py-1.5 font-mono text-[0.6875rem] text-muted-foreground/75">
        <span>{props.prompts.length} prompts</span>
        <Show when={props.prevKeys || props.nextKeys}>
          <span class="hidden items-center gap-2 sm:inline-flex">
            <Show when={props.prevKeys}>
              <span class="inline-flex items-center">
                prev
                <Keys keys={props.prevKeys} />
              </span>
            </Show>
            <Show when={props.nextKeys}>
              <span class="inline-flex items-center">
                next
                <Keys keys={props.nextKeys} />
              </span>
            </Show>
          </span>
        </Show>
      </div>
    </Command>
  )
}
