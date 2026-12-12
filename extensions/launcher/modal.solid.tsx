import { ChevronRight, LoaderCircle } from '@lucide/solid'
import type { JSX } from '@solidjs/web'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Checkbox } from '@/components/ui/checkbox.solid.tsx'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input, Textarea } from '@/components/ui/input.solid.tsx'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control.solid.tsx'
import { ROOT, api, errorMessage, keepLast, prettyName, useAction, useDialog } from '@/sdk/solid'
import { onLoopback, openProject } from '../projects/ui.solid.tsx'
import { ConfigAction, StartAction } from './refs.ts'
import type { LaunchedInstance, StartArgs, StartMode } from './refs.ts'

export const launchDialog = 'launcher.new'

type Page = { hostname: string; protocol: string }

export function launchedHref(result: LaunchedInstance, page: Page) {
  if (result.machine) return result.url.startsWith('https:') ? `${result.url}/` : undefined
  if (onLoopback(page)) return `${result.url}/`
  return result.tailnetPort
    ? `${page.protocol}//${page.hostname}:${result.tailnetPort}/`
    : undefined
}

export const unreachable = (result: LaunchedInstance) =>
  `${prettyName(result.name)} is running at ${result.url}, which this page can’t reach: publish it on the tailnet or open it on ${result.machine ?? 'that machine'}.`

export function goTo(result: LaunchedInstance, href: string) {
  openProject(result.url)
  location.assign(href)
}

const short = (path: string) => path.replace(/^\/(?:home|Users)\/[^/]+/, '~')
const repoName = (url: string) =>
  url
    .trim()
    .replace(/\/+$/, '')
    .split(/[/:]/)
    .at(-1)
    ?.replace(/\.git$/, '') ?? ''
const modes: { value: StartMode; label: string; more: string }[] = [
  { value: 'existing', label: 'Existing', more: 'folder' },
  { value: 'new', label: 'New', more: 'folder' },
  { value: 'clone', label: 'Clone', more: 'repo' },
]
const fieldLabel = 'font-mono text-[0.6875rem] text-muted-foreground'

export function LaunchDialog() {
  const [open, setOpen] = useDialog(launchDialog)
  return (
    <Dialog onOpenChange={setOpen} open={open()}>
      <DialogContent
        class="top-[12%] max-h-[calc(100dvh-2rem)] translate-y-0 grid-cols-[minmax(0,1fr)] gap-0 overflow-y-auto p-0 sm:max-w-[28rem]"
        data-launcher-dialog
        showCloseButton={false}
      >
        <Show when={open()}>
          <Launch close={() => setOpen(false)} />
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function Launch(props: { close: () => void }) {
  const config = useAction(ConfigAction, null, { conversation: ROOT, onError: keepLast })
  const [mode, setMode] = createSignal<StartMode>('existing')
  const [path, setPath] = createSignal('')
  const [name, setName] = createSignal('')
  const [url, setUrl] = createSignal('')
  const [prompt, setPrompt] = createSignal('')
  const [machine, setMachine] = createSignal<string>()
  const [trustChoice, setTrustChoice] = createSignal<boolean>()
  const [starting, setStarting] = createSignal(false)
  const [failure, setFailure] = createSignal<string>()
  const [started, setStarted] = createSignal<LaunchedInstance>()

  const dir = () => short(config.data()?.projectsDir ?? '~/Projects')
  const machines = () => config.data()?.machines ?? []
  const here = () => machines().find((item) => item.current)?.name
  const target = () => machine() ?? here()
  const trust = () => trustChoice() ?? mode() !== 'clone'
  const folder = () => (mode() === 'clone' ? name().trim() || repoName(url()) : name().trim())
  const ready = () =>
    mode() === 'existing' ? !!path().trim() : mode() === 'new' ? !!name().trim() : !!url().trim()
  const args = createMemo((): StartArgs => {
    const chosen = machine()
    return {
      mode: mode(),
      ...(mode() === 'existing' && { path: path().trim() }),
      ...(mode() === 'new' && { name: name().trim() }),
      ...(mode() === 'clone' && {
        url: url().trim(),
        ...(name().trim() && { name: name().trim() }),
      }),
      preTrust: trust(),
      ...(prompt().trim() && { prompt: prompt().trim() }),
      ...(chosen && chosen !== here() && { machine: chosen }),
    }
  })

  async function start() {
    if (!ready() || starting()) return
    setStarting(true)
    setFailure(undefined)
    try {
      const result = await api.action(StartAction, args(), { conversationId: ROOT })
      const href = launchedHref(result, location)
      if (href && result.promptSent !== false) {
        goTo(result, href)
        props.close()
        return
      }
      setStarted(result)
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setStarting(false)
    }
  }

  return (
    <Show when={started()} fallback={form()}>
      {(result) => <Started close={props.close} result={result()} />}
    </Show>
  )

  function form() {
    return (
      <Form>
        <fieldset class="contents" disabled={starting()}>
          <div class="space-y-4 px-5 pt-5 pb-4">
            <div class="space-y-1">
              <DialogTitle class="text-[0.9375rem]">New project</DialogTitle>
              <DialogDescription class="text-[0.7813rem] leading-relaxed">
                Start an Ultimate for a folder, open it in this tab.
              </DialogDescription>
            </div>
            <SegmentedControl<StartMode>
              aria-label="What to start"
              bind={[mode, setMode]}
              class="w-full"
              disabled={starting()}
            >
              <For each={modes}>
                {(item) => (
                  <SegmentedControlItem class="h-6 flex-1 justify-center px-1" value={item.value}>
                    {item.label}
                    <span class="max-sm:hidden">{` ${item.more}`}</span>
                  </SegmentedControlItem>
                )}
              </For>
            </SegmentedControl>
            <div class="space-y-3">
              <Show when={mode() === 'existing'}>
                <Field hint="A folder inside your home directory." label="Folder">
                  <Input
                    aria-label="Folder"
                    autofocus
                    class="h-8"
                    disabled={starting()}
                    onValueChange={setPath}
                    placeholder={`${dir()}/my-app`}
                    value={path()}
                  />
                </Field>
              </Show>
              <Show when={mode() === 'new'}>
                <Field
                  hint={`Creates ${dir()}/${name().trim() || '<name>'} and runs git init.`}
                  label="Folder name"
                >
                  <Input
                    aria-label="Folder name"
                    autofocus
                    class="h-8"
                    disabled={starting()}
                    onValueChange={setName}
                    placeholder="my-app"
                    value={name()}
                  />
                </Field>
              </Show>
              <Show when={mode() === 'clone'}>
                <Field label="Repository">
                  <Input
                    aria-label="Repository URL"
                    autofocus
                    class="h-8"
                    disabled={starting()}
                    onValueChange={setUrl}
                    placeholder="https://github.com/owner/repo.git"
                    value={url()}
                  />
                </Field>
                <Field
                  hint={`Clones into ${dir()}/${folder() || '<repo>'}.`}
                  label="Folder name (optional)"
                >
                  <Input
                    aria-label="Folder name (optional)"
                    class="h-8"
                    disabled={starting()}
                    onValueChange={setName}
                    placeholder={repoName(url()) || 'repo'}
                    value={name()}
                  />
                </Field>
              </Show>
              <Show when={machines().length > 1}>
                <Field label="Machine">
                  <SegmentedControl<string>
                    aria-label="Machine"
                    bind={[() => target() ?? '', setMachine]}
                    class="flex-wrap self-start"
                    disabled={starting()}
                  >
                    <For each={machines()}>
                      {(item) => (
                        <SegmentedControlItem class="px-2" value={item.name}>
                          {item.name}
                          <Show when={item.current}>
                            <span class="text-muted-foreground/60">· here</span>
                          </Show>
                        </SegmentedControlItem>
                      )}
                    </For>
                  </SegmentedControl>
                </Field>
              </Show>
              <label class="flex cursor-pointer items-start gap-2.5 pt-0.5">
                <Checkbox
                  aria-label="Trust .ultimate/ in this folder"
                  bind={[trust, setTrustChoice]}
                  class="mt-0.5"
                  disabled={starting()}
                />
                <span class="space-y-0.5">
                  <span class="block text-[0.7813rem]">
                    Trust <span class="font-mono text-[0.7188rem]">.ultimate/</span> in this folder
                  </span>
                  <span class="block text-[0.7188rem] leading-snug text-muted-foreground">
                    {mode() === 'clone'
                      ? 'Off for clones: their extensions run code you haven’t read.'
                      : 'Loads its extensions and settings without asking.'}
                  </span>
                </span>
              </label>
              <Collapsible>
                <CollapsibleTrigger class="group/prompt flex items-center gap-1 rounded-sm text-[0.75rem] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  <ChevronRight class="size-3 transition-transform group-data-open/prompt:rotate-90" />
                  Initial prompt for @ultimate
                  <span class="text-muted-foreground/60">(optional)</span>
                </CollapsibleTrigger>
                <CollapsibleContent class="pt-2">
                  <Textarea
                    aria-label="Initial prompt for @ultimate"
                    autoResize
                    class="max-h-40 min-h-16 text-[0.7813rem]"
                    disabled={starting()}
                    onValueChange={setPrompt}
                    placeholder="Read the README and set up the dev server."
                    submitShortcut="mod+enter"
                    value={prompt()}
                  />
                </CollapsibleContent>
              </Collapsible>
            </div>
          </div>
          <footer class="space-y-2.5 border-t border-border/60 bg-muted/30 px-5 py-3">
            <Show when={failure()}>
              {(message) => (
                <p class="text-[0.75rem] break-words whitespace-pre-line text-error" role="alert">
                  {message()}
                </p>
              )}
            </Show>
            <div class="flex items-center justify-end gap-2">
              <Button onClick={() => props.close()} size="sm" type="button" variant="ghost">
                Cancel
              </Button>
              <Button
                data-agent-confirm="Starts a new Ultimate instance, creating or cloning its folder."
                data-launcher-start
                disabled={!ready() || starting()}
                onClick={start}
                size="sm"
                type="submit"
              >
                <Show when={starting()}>
                  <LoaderCircle aria-hidden="true" class="size-3.5 motion-safe:animate-spin" />
                </Show>
                {starting()
                  ? mode() === 'clone'
                    ? 'Cloning & starting…'
                    : 'Starting…'
                  : mode() === 'clone'
                    ? 'Clone & start'
                    : 'Start'}
              </Button>
            </div>
          </footer>
        </fieldset>
      </Form>
    )
  }
}

function Field(props: { label: string; hint?: string; children: JSX.Element }) {
  return (
    <div class="flex flex-col gap-1">
      <span class={fieldLabel}>{props.label}</span>
      {props.children}
      <Show when={props.hint}>
        <span class="font-mono text-[0.6563rem] text-muted-foreground/70">{props.hint}</span>
      </Show>
    </div>
  )
}

function Started(props: { result: LaunchedInstance; close: () => void }) {
  const href = () => launchedHref(props.result, location)
  const title = () => prettyName(props.result.name)
  return (
    <div data-launcher-started>
      <div class="space-y-3 px-5 pt-5 pb-4">
        <DialogTitle class="text-[0.9375rem]">{title()} is running</DialogTitle>
        <DialogDescription class="font-mono text-[0.6875rem] break-all">
          {props.result.url}
        </DialogDescription>
        <Show when={props.result.promptSent === false}>
          <p class="text-[0.7813rem] leading-relaxed break-words text-error" role="alert">
            The initial prompt didn’t reach @ultimate
            {props.result.promptError ? `: ${props.result.promptError}` : '.'} Send it again there.
          </p>
        </Show>
        <Show when={!href()}>
          <p class="text-[0.7813rem] leading-relaxed text-warning">{unreachable(props.result)}</p>
        </Show>
      </div>
      <footer class="flex items-center justify-end gap-2 border-t border-border/60 bg-muted/30 px-5 py-3">
        <Button onClick={() => props.close()} size="sm" variant="ghost">
          Close
        </Button>
        <Show when={href()}>
          {(link) => (
            <Button
              onClick={() => {
                goTo(props.result, link())
                props.close()
              }}
              size="sm"
            >
              Open {title()} →
            </Button>
          )}
        </Show>
      </footer>
    </div>
  )
}
