import { createSignal, For, Show, untrack } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { Form } from '@/components/ui/form.solid.tsx'
import { Input } from '@/components/ui/input.solid.tsx'
import { prettyName } from '@/sdk/solid'
import type { Layout, Mutation, Project } from './types.ts'

export type Edit = { section?: string; project?: Project }
export function Editor(props: {
  edit: Edit
  layout: Layout
  pending: boolean
  error?: string
  save: (mutation: Mutation) => Promise<void>
  close: () => void
}) {
  const project = untrack(() => props.edit.project)
  const section = () => props.layout.sections.find((s) => s.id === props.edit.section)
  const [title, setTitle] = createSignal(section()?.title ?? '')
  const appearance = untrack(() => project && props.layout.appearance[project.id])
  const [color, setColor] = createSignal(appearance?.color)
  const [icon, setIcon] = createSignal(appearance?.icon)
  const [error, setError] = createSignal<string>()
  const [reading, setReading] = createSignal(false)
  function upload(file?: File) {
    if (!file) return
    setError()
    if (file.size > 65536 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Choose a PNG, JPEG or WebP up to 64 KiB.')
      return
    }
    const reader = new FileReader()
    setReading(true)
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') setIcon(reader.result)
    })
    reader.addEventListener('error', () => setError('Could not read this file.'))
    reader.addEventListener('loadend', () => setReading(false))
    reader.readAsDataURL(file)
  }
  function save() {
    if (project)
      return props.save({ type: 'appearance', project: project.id, icon: icon(), color: color() })
    if (props.edit.section)
      return props.save({ type: 'section-rename', id: props.edit.section, title: title() })
    return props.save({ type: 'section-add', title: title() })
  }
  const siblings = () => section()?.projects ?? []
  const index = () => siblings().indexOf(project?.id ?? '')
  function move(id: string, before?: string) {
    if (project) void props.save({ type: 'move', project: project.id, section: id, before })
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.close()
      }}
    >
      <DialogContent class="sm:max-w-sm">
        <DialogTitle>
          {project ? prettyName(project.name) : props.edit.section ? 'Edit section' : 'Add section'}
        </DialogTitle>
        <DialogDescription class="break-words">
          {project?.id ??
            (props.edit.section
              ? 'Removing this section moves its projects to General.'
              : 'Group projects across local instances.')}
        </DialogDescription>
        <Form>
          <fieldset class="space-y-4" disabled={props.pending || reading()}>
            <Show
              when={project}
              fallback={
                <Input
                  autofocus
                  aria-label="Section name"
                  placeholder="Section name"
                  value={title()}
                  onValueChange={setTitle}
                />
              }
            >
              <div class="flex items-center gap-3 text-sm">
                <label class="flex items-center gap-2">
                  Color
                  <input
                    aria-label="Project color"
                    type="color"
                    class="size-7"
                    value={color() ?? '#9779bd'}
                    onInput={(e) => {
                      setColor(e.currentTarget.value)
                      setIcon()
                    }}
                  />
                </label>
                <Show when={icon()}>
                  {(src) => (
                    <img class="size-7 rounded object-contain" alt="Project icon" src={src()} />
                  )}
                </Show>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setIcon()
                    setColor()
                    setError()
                  }}
                >
                  Reset appearance
                </Button>
              </div>
              <label class="block text-xs text-muted-foreground">
                Icon · PNG, JPEG or WebP up to 64 KiB
                <input
                  aria-label="Upload icon"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  class="mt-2 block w-full file:mr-2 file:rounded-md file:bg-muted file:px-2 file:py-1 file:text-foreground"
                  onChange={(e) => upload(e.currentTarget.files?.[0])}
                />
              </label>
              <div class="flex flex-wrap gap-2 border-t pt-3">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={index() <= 0}
                  onClick={() => move(props.edit.section!, siblings()[index() - 1])}
                >
                  Move up
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={index() < 0 || index() >= siblings().length - 1}
                  onClick={() => move(props.edit.section!, siblings()[index() + 2])}
                >
                  Move down
                </Button>
                <For each={props.layout.sections} keyed={(s) => s.id}>
                  {(s) => (
                    <Show when={s().id !== props.edit.section}>
                      <Button variant="outline" size="xs" onClick={() => move(s().id)}>
                        Move to {s().title || 'General'}
                      </Button>
                    </Show>
                  )}
                </For>
              </div>
            </Show>
            <Show when={error() || props.error}>
              {(message) => (
                <p role="alert" class="text-sm text-error">
                  {message()}
                </p>
              )}
            </Show>
            <div class="flex justify-end gap-2">
              <Show when={!project && props.edit.section}>
                <Button
                  class="mr-auto text-error"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void props.save({ type: 'section-remove', id: props.edit.section! })
                  }
                >
                  Remove section
                </Button>
              </Show>
              <Button variant="ghost" size="sm" onClick={props.close}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={!!error() || (!project && !title().trim())}
                onClick={() => void save()}
              >
                Save
              </Button>
            </div>
          </fieldset>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
