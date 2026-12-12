import { Ellipsis, FolderPlus, GripVertical, Pin, PinOff, Plus } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  ROOT,
  api,
  cn,
  defineWebExtension,
  errorMessage,
  keepLast,
  prettyName,
  useAction,
  useDialog,
  usePageVisible,
  useViewport,
} from '@/sdk/solid'
import { WakeAction } from '../launcher/refs.ts'
import { onLoopback, openProject } from '../projects/ui.solid.tsx'
import { ProjectSwatch, RepoLabel } from '../sidebar/ui.solid.tsx'
import { ChangeAction, ListAction } from './refs.ts'
import { Editor } from './editor.solid.tsx'
import type { Edit } from './editor.solid.tsx'
import type { Mutation, Project } from './types.ts'

function Rail() {
  const viewport = useViewport()
  return (
    <Show when={viewport() !== 'phone'}>
      <Sidebar />
    </Show>
  )
}

function Sidebar() {
  const visible = usePageVisible()
  const list = useAction(ListAction, null, {
    conversation: ROOT,
    onError: keepLast,
    every: () => (visible() ? 4000 : undefined),
  })
  const layout = () => list.data()?.layout
  const projects = createMemo(() => new Map(list.data()?.projects.map((p) => [p.id, p])))
  const [hover, setHover] = createSignal(false)
  const [focus, setFocus] = createSignal(false)
  const [edit, setEdit] = createSignal<Edit>()
  const [error, setError] = createSignal<string>()
  const [pending, setPending] = createSignal(false)
  const [, launch] = useDialog('launcher.new')
  const pinned = () => layout()?.pinned
  const wide = () => pinned() || hover() || focus() || !!edit()
  const local = onLoopback(location)
  let dragged: string | undefined

  async function change(mutation: Mutation) {
    if (pending()) return
    setPending(true)
    setError()
    try {
      await api.action(ChangeAction, mutation, { conversationId: ROOT })
      await list.refetch()
      setEdit()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setPending(false)
    }
  }
  function drop(section: string, before?: string) {
    if (dragged && dragged !== before)
      void change({ type: 'move', project: dragged, section, before })
    dragged = undefined
  }
  async function wake(project: Project) {
    if (pending()) return
    setPending(true)
    setError()
    try {
      const result = await api.action(WakeAction, { root: project.id }, { conversationId: ROOT })
      openProject(result.url)
      location.assign(result.url)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setPending(false)
    }
  }
  function row(project: () => Project, section: () => string) {
    const name = () => prettyName(project().name)
    const appearance = () => layout()?.appearance[project().id]
    const href = () =>
      local
        ? project().url
        : project().tailnetPort
          ? `${location.protocol}//${location.hostname}:${project().tailnetPort}/`
          : undefined
    const label = () => (
      <span class="flex min-w-0 flex-1 flex-col text-left">
        <span class="truncate text-[0.8125rem] font-medium">{name()}</span>
        <Show
          when={project().repo}
          fallback={
            <span class="truncate text-xs text-muted-foreground">
              {project().url ? 'Running' : 'Stopped'}
            </span>
          }
        >
          {(repo) => <RepoLabel repo={repo()} class="truncate text-xs text-muted-foreground" />}
        </Show>
      </span>
    )
    const customize = () => {
      setError()
      setEdit({ project: project(), section: section() })
    }
    return (
      <div
        class={cn(
          'group relative mx-1.5 flex h-11 items-center gap-2 rounded-lg px-2 hover:bg-sidebar-accent',
          project().current && 'bg-sidebar-accent',
        )}
        onDragOver={(e) => {
          if (dragged) e.preventDefault()
        }}
        onDrop={(e) => {
          e.preventDefault()
          drop(section(), project().id)
        }}
      >
        <Button
          size="icon-xs"
          variant="ghost"
          title={name()}
          aria-label={'Customize ' + name()}
          onClick={customize}
        >
          <Show
            when={appearance()?.icon}
            fallback={
              <Show
                when={appearance()?.color}
                fallback={<ProjectSwatch folder={project().name} class="h-6 w-4 rounded-md" />}
              >
                {(color) => <span class="h-6 w-4 rounded-md" style={{ background: color() }} />}
              </Show>
            }
          >
            {(icon) => (
              <img src={icon()} alt="" class="size-6 shrink-0 rounded-md object-contain" />
            )}
          </Show>
        </Button>
        <Show when={wide()}>
          <Show
            when={!project().current && href()}
            fallback={
              <Show when={local && !project().url && !project().current} fallback={label()}>
                <Button
                  size={null}
                  variant={null}
                  class="min-w-0 flex-1"
                  disabled={pending()}
                  aria-label={'Start ' + name()}
                  onClick={() => void wake(project())}
                >
                  {label()}
                </Button>
              </Show>
            }
          >
            {(link) => (
              <a
                href={link()}
                title={project().id}
                class="min-w-0 flex-1 rounded outline-offset-2"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey) openProject(link())
                }}
              >
                {label()}
              </a>
            )}
          </Show>
          <Show when={project().questions || project().busy}>
            <span
              class={cn('text-xs', project().questions ? 'text-warning' : 'text-muted-foreground')}
            >
              {project().questions ? project().questions + '?' : project().busy + ' active'}
            </span>
          </Show>
          <span
            draggable="true"
            title="Drag to move"
            class="cursor-grab text-muted-foreground"
            onDragStart={(e) => {
              dragged = project().id
              e.dataTransfer?.setData('text/plain', name())
            }}
            onDragEnd={() => {
              dragged = undefined
            }}
          >
            <GripVertical class="size-4" />
          </span>
        </Show>
      </div>
    )
  }
  return (
    <div
      class={cn('relative shrink-0', pinned() ? 'w-68' : 'w-14')}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocusIn={() => setFocus(true)}
      onFocusOut={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false)
      }}
    >
      <nav
        aria-label="Project sidebar"
        class={cn(
          'absolute inset-y-0 left-0 z-40 flex flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground',
          wide() ? 'w-68 shadow-lg' : 'w-14',
        )}
      >
        <header class="flex h-10 shrink-0 items-center gap-1 border-b border-border/70 px-3">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={pinned() ? 'Unpin sidebar' : 'Pin sidebar'}
            onClick={() => void change({ type: 'pin', pinned: !pinned() })}
          >
            <Show when={pinned()} fallback={<Pin />}>
              <PinOff />
            </Show>
          </Button>
          <Show when={wide()}>
            <span class="flex-1 text-sm font-medium">Projects</span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Add section"
              title="Add section"
              onClick={() => {
                setError()
                setEdit({})
              }}
            >
              <FolderPlus />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="New project"
              title="New project"
              onClick={() => launch(true)}
            >
              <Plus />
            </Button>
          </Show>
        </header>
        <div class="min-h-0 flex-1 overflow-y-auto py-2">
          <For each={layout()?.sections ?? []} keyed={(s) => s.id}>
            {(section) => (
              <section>
                <div
                  class="mx-2 flex h-8 items-center justify-between gap-1 px-1 text-xs font-medium text-muted-foreground"
                  onDragOver={(e) => {
                    if (dragged) e.preventDefault()
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    drop(section().id)
                  }}
                >
                  <Show when={wide()} fallback={<span class="mx-auto w-4 border-t" />}>
                    <span class="truncate">{section().title || 'General'}</span>
                    <Show when={section().id !== 'default'}>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={'Edit ' + section().title}
                        onClick={() => {
                          setError()
                          setEdit({ section: section().id })
                        }}
                      >
                        <Ellipsis />
                      </Button>
                    </Show>
                  </Show>
                </div>
                <For each={section().projects} keyed={(id) => id}>
                  {(id) => (
                    <Show when={projects().get(id())}>{(p) => row(p, () => section().id)}</Show>
                  )}
                </For>
              </section>
            )}
          </For>
        </div>
        <Show when={!edit() && (error() || list.error())}>
          {(message) => (
            <p role="alert" class="p-2 text-xs break-words text-error">
              {errorMessage(message())}
            </p>
          )}
        </Show>
      </nav>
      <Show when={edit()}>
        {(value) => (
          <Editor
            edit={value()}
            layout={layout()!}
            pending={pending()}
            error={error()}
            save={change}
            close={() => {
              setEdit()
              setError()
            }}
          />
        )}
      </Show>
    </div>
  )
}
export default defineWebExtension({ slots: { 'shell.rail': Rail } })
