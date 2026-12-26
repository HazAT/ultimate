import type { JSX } from '@solidjs/web'

export function resolveChildren<State>(
  children: JSX.Element | ((state: State) => JSX.Element) | undefined,
  state: State,
): JSX.Element {
  return typeof children === 'function' && children.length > 0
    ? children(state)
    : (children as JSX.Element)
}
