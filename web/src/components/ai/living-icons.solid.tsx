import type { JSX } from '@solidjs/web'

function Svg(props: { children: JSX.Element; class?: string }) {
  return (
    <svg
      aria-hidden="true"
      class={props.class}
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width="2"
      viewBox="0 0 24 24"
    >
      {props.children}
    </svg>
  )
}

function Flask(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2" />
      <path d="M8.5 2h7" />
      <circle class="living-bubble" cx="10.5" cy="18" fill="currentColor" r="1.1" stroke="none" />
      <circle
        class="living-bubble living-late"
        cx="13.5"
        cy="18.5"
        fill="currentColor"
        r="0.9"
        stroke="none"
      />
    </Svg>
  )
}

function Terminal(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <rect height="18" rx="2" width="18" x="3" y="3" />
      <path d="m7 11 2-2-2-2" />
      <path class="living-cursor" d="M11 13h4" />
    </Svg>
  )
}

function Search(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <g class="living-scan">
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.34-4.34" />
      </g>
    </Svg>
  )
}

function Globe(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20" />
      <path class="living-spin" d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
    </Svg>
  )
}

function Window(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <rect height="16" rx="2" width="20" x="2" y="4" />
      <path d="M2 8h20" />
      <path class="living-load" d="M6 13h12" />
    </Svg>
  )
}

function Braces(props: { class?: string }) {
  return (
    <Svg class={props.class}>
      <path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1" />
      <path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" />
      <circle class="living-dot" cx="9" cy="12" fill="currentColor" r="0.8" stroke="none" />
      <circle
        class="living-dot living-late"
        cx="12"
        cy="12"
        fill="currentColor"
        r="0.8"
        stroke="none"
      />
      <circle
        class="living-dot living-later"
        cx="15"
        cy="12"
        fill="currentColor"
        r="0.8"
        stroke="none"
      />
    </Svg>
  )
}

export const livingIcons: Record<string, (props: { class?: string }) => JSX.Element> = {
  test: Flask,
  bash: Terminal,
  $: Terminal,
  '&': Terminal,
  web_search: Search,
  search: Search,
  web_fetch: Globe,
  fetch: Globe,
  browser: Window,
  screenshot: Window,
  codemode: Braces,
}
