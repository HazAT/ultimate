import { SquareArrowOutUpRight } from '@lucide/solid'
import { createSignal, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { ROOT, api, cn, errorMessage, keepLast, useAction, useStore } from '@/sdk/solid'
import { EditorUrlAction, SetEditorUrlAction } from './refs.ts'

export function editorHref(template: string, path: string, line = 1, column = 1) {
  return template
    .replaceAll('{path}', path.split('/').map(encodeURIComponent).join('/'))
    .replaceAll('{line}', String(line))
    .replaceAll('{column}', String(column))
}

function useEditorUrl() {
  return useAction(EditorUrlAction, null, {
    conversation: ROOT,
    onError: keepLast,
  })
}

export function useEditorHref(cwd: () => string | undefined) {
  const setting = useEditorUrl()
  const home = useStore((state) => state.system?.machine.home)
  return (path: string, line?: number) => {
    const template = setting.data()
    if (!template || !path) return undefined
    const absolute = path.startsWith('/')
      ? path
      : path.startsWith('~/')
        ? `${home()}${path.slice(1)}`
        : `${cwd()?.replace(/\/$/, '')}/${path}`
    return editorHref(template, absolute, line)
  }
}

export function EditorLink(props: { href?: string; path: string; class?: string }) {
  return (
    <Show when={props.href}>
      {(href) => (
        <a
          aria-label={`Open ${props.path} in the editor`}
          class={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring',
            props.class,
          )}
          href={href()}
          onClick={(event) => event.stopPropagation()}
          title="Open in the editor"
        >
          <SquareArrowOutUpRight class="size-3" />
        </a>
      )}
    </Show>
  )
}

export function EditorSummary() {
  const setting = useEditorUrl()
  return <>{setting.data() ? setting.data()!.split(':')[0] : 'off'}</>
}

export function EditorSection() {
  const setting = useEditorUrl()
  const [draft, setDraft] = createSignal<string>()
  const [error, setError] = createSignal<string>()
  const save = () =>
    api.action(SetEditorUrlAction, { url: draft() ?? '' }).then(
      () => {
        setError(undefined)
        setDraft(undefined)
        return setting.refetch()
      },
      (failure: unknown) => setError(errorMessage(failure)),
    )
  return (
    <Form class="flex max-w-xl flex-col gap-1.5 px-3">
      <div class="flex items-center gap-1.5">
        <Input
          aria-invalid={error() ? 'true' : 'false'}
          aria-label="Open in editor URL"
          onValueChange={setDraft}
          placeholder="zed://file{path}:{line}:{column}"
          value={draft() ?? setting.data() ?? ''}
        />
        <Button
          aria-label="Save the editor URL"
          class="h-7 px-2 font-mono text-[0.7188rem]"
          disabled={draft() === undefined}
          onClick={save}
          size="sm"
          type="submit"
        >
          Save
        </Button>
      </div>
      <Show when={error()}>
        <p class="font-mono text-[0.6875rem] leading-snug text-error">{error()}</p>
      </Show>
      <p class="text-[0.7188rem] leading-snug text-muted-foreground/80">
        Edited files and diffs link here. <span class="font-mono">{'{path}'}</span> is absolute,{' '}
        <span class="font-mono">{'{line}'}</span> and <span class="font-mono">{'{column}'}</span>{' '}
        start at 1. Zed: <span class="font-mono">{'zed://file{path}:{line}:{column}'}</span>, VS
        Code: <span class="font-mono">{'vscode://file{path}:{line}:{column}'}</span>. Empty turns
        links off. Saved in <span class="font-mono">~/.ultimate/settings.json</span>.
      </p>
    </Form>
  )
}
