/**
 * Messages for other extensions' browser code: its document and sent event, what waits on the user's answer, the pieces
 * a message card is drawn from, and the points where an optional extension adds to a message.
 */
export {
  conversationState,
  conversationWait,
  emptyMessages,
  isOpen,
  isOwed,
  openQuestion,
  stateTone,
  stateWord,
  waitLabel,
  waitingOnUser,
} from './data.web.ts'
export { MessagesDoc, MessageSent } from './refs.ts'
export { accentOf } from './accent.web.ts'
export type { ConversationState } from './data.web.ts'
export { useUnderway } from './started.solid.tsx'
/** The answer card of a message to the user; `keys` lets it take the page's keys. */
export { Answers, Body } from './card-parts.solid.tsx'
/** The answer card with its own send (a pinned card) and the drafts it keeps by message in UI state. */
export { MessageQuestions } from './answer-card.solid.tsx'
/**
 * Where a message shown outside its own log lives, provided around `Answers` or `MessageQuestions`: the card sends
 * its answer through `answer` and its Dismiss through `dismiss` instead of this page's own actions, keeps its draft
 * under `<key>/message:<id>` (which the page's draft sweep leaves alone) and drops it once either goes through, and
 * leaves out the additions that read this page's own data (`MessageExtras`). `readOnly` says why Send and Dismiss
 * are off ("career is offline since 10:32").
 */
export { MessageSource } from './answer-card.solid.tsx'
export { answered, cardKey, cardOf, CARDS_KEY } from './card-state.web.ts'
export type { CardState } from './card-state.web.ts'
/** The sender and timestamp header used by message-shaped cards. */
export { BubbleHeader } from './bubble.solid.tsx'
export { MessageImages } from './message-images.solid.tsx'
export { MessageExtras, WaitTimers } from './points.web.ts'
/**
 * The system prompt a branch's handoff card shows: `entry` is the branch's first `pi.system` entry, the full prompt of
 * its first request; the provider renders its sections, skills and tools.
 */
export { HandoffPrompt } from './points.web.ts'
/**
 * A thread's context strip, closed until pressed: `source` is the conversation it forked, `summary` the paragraph on the
 * source before the fork (a placeholder while it is missing), `handoff` the thread start `handoffOf(entries, id, true)`
 * read; open, it shows the summary, system prompt, project memory and context at start. Source calls `onOpenSource`.
 */
export { ThreadStartCard } from './handoff.solid.tsx'

/** The standing name of the conversation, if it has one. */
export { useStandingName } from './standing-name.solid.tsx'

/** `you`, the remote project's address, `@name` for a standing agent or lander, else a conversation reference. */
export { Address } from './address.solid.tsx'
