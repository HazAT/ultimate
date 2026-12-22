import type { JSX } from '@solidjs/web'
import { Show } from 'solid-js'
import { ZoomImage } from '@/components/image-viewer.solid.tsx'
import { useAction } from '@/sdk/solid'
import type { ImageRenderer, LinkRenderer } from '@/sdk/solid'
import { localImagePath } from './project-image.shared.ts'
import { ProjectImageAction } from './refs.ts'

function Loaded(props: {
  path: string
  name: string
  label: string
  class?: string
  core: JSX.Element
}) {
  const image = useAction(ProjectImageAction, () => ({ path: props.path }))
  return (
    <Show when={image.data()} fallback={<Show when={!image.loading()}>{props.core}</Show>}>
      {(src) => (
        <ZoomImage class={props.class} image={{ src: src(), name: props.name }} label={props.label}>
          <img alt={props.name} src={src()} />
        </ZoomImage>
      )}
    </Show>
  )
}

export const ProjectImage: ImageRenderer = (props) => (
  <Show when={localImagePath(props.src)} fallback={props.core}>
    {(path) => (
      <Loaded
        core={props.core}
        label={`Zoom ${props.name} (${props.at})`}
        name={props.name}
        path={path()}
      />
    )}
  </Show>
)

export const ProjectImageLink: LinkRenderer = (props) => (
  <Show when={localImagePath(props.href)} fallback={props.core}>
    {(path) => (
      <Loaded
        class="image"
        core={props.core}
        label={`Zoom ${path()}`}
        name={path().split('/').at(-1)!}
        path={path()}
      />
    )}
  </Show>
)
