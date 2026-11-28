type Heard = Readonly<Record<number, string>>

export type StreamState =
  | { phase: 'idle' }
  | { phase: 'recording'; take: string; cut: number; heard: Heard }
  | { phase: 'finalizing'; take: string; heard: Heard }
  | { phase: 'done'; take: string; text: string }
  | { phase: 'error'; take: string; message: string; heard: Heard }

export type StreamEvent =
  | { type: 'start'; take: string }
  | { type: 'cut'; take: string }
  | { type: 'heard'; take: string; index: number; text: string }
  | { type: 'stop'; take: string }
  | { type: 'final'; take: string; text: string }
  | { type: 'failed'; take: string; message: string }

const heardOf = (state: StreamState): Heard =>
  state.phase === 'recording' || state.phase === 'finalizing' || state.phase === 'error'
    ? state.heard
    : {}

export const streamed = (state: StreamState) =>
  state.phase === 'done'
    ? state.text
    : Object.entries(heardOf(state))
        .toSorted(([a], [b]) => Number(a) - Number(b))
        .map(([, text]) => text.trim())
        .filter(Boolean)
        .join(' ')

export function stream(state: StreamState, event: StreamEvent): StreamState {
  if (event.type === 'start') return { phase: 'recording', take: event.take, cut: 0, heard: {} }
  if (state.phase === 'idle' || state.phase === 'done' || state.take !== event.take) return state
  switch (event.type) {
    case 'cut':
      return state.phase === 'recording' ? { ...state, cut: state.cut + 1 } : state
    case 'heard':
      return state.phase === 'error'
        ? state
        : { ...state, heard: { ...state.heard, [event.index]: event.text } }
    case 'stop':
      return state.phase === 'recording'
        ? { phase: 'finalizing', take: state.take, heard: state.heard }
        : state
    case 'final':
      return { phase: 'done', take: state.take, text: event.text.trim() || streamed(state) }
    case 'failed':
      return { phase: 'error', take: state.take, message: event.message, heard: heardOf(state) }
    default:
      return state
  }
}
