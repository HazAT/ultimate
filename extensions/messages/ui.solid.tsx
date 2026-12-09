/**
 * Messages for other extensions' browser code: its document and sent event, what waits on the user's answer, the pieces
 * a message card is drawn from, and the points where an optional extension adds to a message (its answer card).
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
/**
 * The answer card with its own send (a pinned card), the point where an optional extension adds a control
 * beside its Dismiss, and the drafts it keeps by message in UI state.
 */
export { MessageQuestions } from './answer-card.solid.tsx'
export { answered, cardKey, cardOf, CARDS_KEY } from './card-state.web.ts'
export type { CardState } from './card-state.web.ts'
/** The sender and timestamp header used by message-shaped cards. */
export { BubbleHeader } from './bubble.solid.tsx'
export { MessageImages } from './message-images.solid.tsx'
export { CardActions, MessageExtras, WaitTimers } from './points.web.ts'
/**
 * The system prompt a branch's handoff card shows: `entry` is the branch's first `pi.system` entry, the full prompt of
 * its first request; the provider renders its sections, skills and tools.
 */
export { HandoffPrompt } from './points.web.ts'
/**
 * The card a thread's transcript starts with, the Handoff card's thread variant: `source` is the conversation it forked,
 * `summary` the paragraph on the source before the fork (a placeholder while it is missing), `handoff` the thread start
 * `handoffOf(entries, id, true)` read; its Source button calls `onOpenSource`.
 */
export { ThreadStartCard } from './handoff.solid.tsx'
/** A stored assistant response whose speaker is external to Ultimate. */
export { ExternalSpeaker } from './points.web.ts'
/** An answer heading's mark, title and role, as stored answers show them; for a live answer that has no entry yet. */
export { SpeakerBadge } from './speaker.solid.tsx'

/** The standing name of the conversation, if it has one. */
export { useStandingName } from './standing-name.solid.tsx'

/** `you`, the remote project's address, `@name` for a standing agent or lander, else a conversation reference. */
export { Address } from './address.solid.tsx'
