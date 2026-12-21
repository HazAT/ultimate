import { cn } from 'cn'
import { Show } from 'solid-js'

const initials = (name: string) =>
  name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('')

function Avatar(props: { name: string; src?: string; class?: string }) {
  return (
    <span
      class={cn(
        'inline-grid size-4 shrink-0 place-items-center overflow-hidden rounded-full bg-brand/20 text-[0.5rem] font-semibold text-brand',
        props.class,
      )}
      data-avatar={props.name}
      title={props.name}
    >
      <Show when={props.src} fallback={initials(props.name)}>
        {(src) => <img alt="" class="size-full object-cover" src={src()} />}
      </Show>
    </span>
  )
}

export { Avatar }
