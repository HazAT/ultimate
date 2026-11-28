type Heard = Readonly<Record<number, string>>

export type StreamState =
  | { phase: 'idle' }
  | { phase: 'recording'; take: string; cut: number; heard: Heard }
  | { phase: 'finalizing'; take: string; heard: Heard }
  | { phase: 'done'; take: string; text: string }

export type StreamEvent =
  | { type: 'start'; take: string }
  | { type: 'cut'; take: string }
  | { type: 'heard'; take: string; index: number; text: string }
  | { type: 'stop'; take: string }
  | { type: 'final'; take: string; text: string }

export const streamed = (state: StreamState) =>
  state.phase === 'done'
    ? state.text
    : state.phase === 'idle'
      ? ''
      : Object.entries(state.heard)
          .toSorted(([a], [b]) => Number(a) - Number(b))
          .map(([, text]) => text.trim())
          .filter(Boolean)
          .join(' ')

export const transcribing = (state: StreamState) =>
  state.phase === 'finalizing' ||
  (state.phase === 'recording' && Object.keys(state.heard).length < state.cut)

export function stream(state: StreamState, event: StreamEvent): StreamState {
  if (event.type === 'start') return { phase: 'recording', take: event.take, cut: 0, heard: {} }
  if (state.phase === 'idle' || state.phase === 'done' || state.take !== event.take) return state
  switch (event.type) {
    case 'cut':
      return state.phase === 'recording' ? { ...state, cut: state.cut + 1 } : state
    case 'heard':
      return { ...state, heard: { ...state.heard, [event.index]: event.text } }
    case 'stop':
      return { phase: 'finalizing', take: state.take, heard: state.heard }
    case 'final':
      return { phase: 'done', take: state.take, text: event.text.trim() || streamed(state) }
    default:
      return state
  }
}
