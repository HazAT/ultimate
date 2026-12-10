import type {
  ConversationId,
  EntryId,
  EntryRecord,
  InboxItem,
  JsonObject,
  ToolDiagnostic,
  TaskId,
} from '@earendil-works/pi-durable'
import type { Accessor, Component } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { ImageContent, ToolCall, ToolResultMessage } from '@earendil-works/pi-ai'
import type { ConversationSummary } from '../../../shared/protocol.ts'

/** Named places in the shell that extensions fill with components. */
export type SlotName =
  | 'sidebar'
  | 'sidebar.top'
  | 'titlebar.brand'
  | 'titlebar.left'
  | 'titlebar.right'
  | 'header.right'
  | 'statusline.left'
  | 'statusline.right'
  | 'composer.top'
  | 'composer.toolbar'
  | 'composer.status'
  | 'conversation.overlay'
  | 'transcript.top'
  | 'transcript.start'
  | 'transcript.end'
  | 'overlay'
  | 'shell.rail'

/**
 * A slot component, optionally with an `order` (default 0; ties keep folder-name order). In the status line, `phone`
 * keeps the item on the line on a phone; the others move behind its ⋯ popover there.
 */
export type Contribution = Component | { component: Component; order?: number; phone?: boolean }

/** A tab in the right panel. */
export interface PanelContribution {
  id: string
  title: string
  icon?: Component<{ class?: string }>
  component: Component
  order?: number
  /** `false` keeps the panel out of the tab row until it is opened (`openPanel`, a command); default `true`. */
  tab?: boolean
}

/**
 * A full-screen composition the user switches to: the built-in Agent surface (`extensions/agent`) or an app. Build it
 * from the primitives in `@/sdk/solid` (`Header`, `Conversation`, `Dock`, `StatusLine`, …) and your own
 * components.
 */
export interface SurfaceContribution {
  /** Global id, stored in `shell.surface`; prefix it with the extension name when it is generic. `agent` is the home. */
  id: string
  title: string
  icon: Component<{ class?: string }>
  /** One line for the switcher. */
  description?: string
  /** Position after Agent in the switcher, ⌘K, and `mod+1…9`; lower first (default 0), then by title. */
  order?: number
  component: Component
  /** A small component after the title in the title bar's tab, such as a count of what waits there; render nothing to show none. */
  badge?: Component
}

/** One tool call as the transcript sees it: the model's call, live progress, and the result. */
export interface ToolCallView {
  /** Tool call id, shared by the call and its result. */
  id: string
  name: string
  /** Arguments; partial while the model is still streaming them. */
  args: ToolCall['arguments']
  /**
   * `streaming`: the model is still writing the call. `pending`: queued. `running`: executing.
   * `done`/`error`: finished. `interrupted`: the run ended without a result.
   */
  status: 'streaming' | 'pending' | 'running' | 'done' | 'error' | 'interrupted'
  /** Streamed output while running; the result's text once finished. */
  output: string
  /** Images of the result, such as screenshots; `ToolImages` from `@/components/ai/tool.solid.tsx` renders them. */
  images: readonly ImageContent[]
  /** Last `details()` while running, the result's details once finished; each tool defines its shape. */
  details?: unknown
  diagnostics: readonly ToolDiagnostic[]
  /** What the output bounds dropped while running. */
  dropped?: { bytes: number; lines: number }
  /** Epoch ms when the call started (its answer ended) and when its result was written; absent when interrupted. */
  startedAt?: number
  endedAt?: number
  result?: ToolResultMessage
}

/** `core` is the rendering so far, starting with the generic tool card. */
export type SolidToolProps = { call: ToolCallView; core: JSX.Element }
export type ToolRenderer = Component<SolidToolProps>
/**
 * `core` is the core's rendering of the entry: return it for entries you leave alone, or wrap it. `blocks` are the
 * content blocks of an assistant message a compact row shows, when it shows only some.
 */
export type SolidEntryProps = {
  entry: EntryRecord
  core: JSX.Element
  blocks?: readonly number[]
}
export type EntryRenderer = Component<SolidEntryProps>
/** A tool call as one short line of plain text, for a folded run's step list. */
export type ToolLineRenderer = Component<{ call: ToolCallView }>

/**
 * A link in Markdown (messages, reports): `href` and the link's `children`, and
 * `core`, the rendering so far, starting with the default link that opens in a new tab. Return `core` for links you
 * leave alone.
 */
export type LinkRenderer = Component<{
  href: string
  children: JSX.Element
  core: JSX.Element
}>

/**
 * An inline code span in Markdown (messages, reports): its text as `code`, `inLink` when it sits inside a link (which
 * is already a control: add no button there), and `core`, the rendering so far, starting with the default `<code>`.
 * Return `core` for spans you leave alone.
 */
export type InlineCodeRenderer = Component<{
  code: string
  inLink: boolean
  core: JSX.Element
}>

/** A piece of text, as it stays or as a link to `href`. */
export type TextPart = string | { text: string; href: string }

/**
 * Splits plain text (outside code and links, in Markdown and `MentionText`) into its parts, some of them links that
 * link renderers then render; the parts' text joins back into `text`. Return `[text]` for text you leave alone.
 */
export type TextLinks = (text: string) => readonly TextPart[]

/**
 * A fenced code block in Markdown by its language: `code`, `language`, `incomplete` while the
 * fence still streams, and `core`, the rendering so far, starting with the highlighted block with its copy button.
 */
export type CodeBlockRenderer = Component<{
  code: string
  language: string
  incomplete: boolean
  core: JSX.Element
}>

/**
 * A queued input above the composer: `item`, `core`, the core's row, and `cancel`, its cancel button. Return `core` for
 * items you leave alone.
 */
export type SolidInboxProps = {
  item: InboxItem
  core: JSX.Element
  cancel: JSX.Element
}
export type InboxRenderer = Component<SolidInboxProps>

/** Wraps the shown conversation's composer (`core`); `dock` when it sits in a narrow side region. */
export type SolidComposerProps = { core: JSX.Element; dock?: boolean }
export type ComposerRenderer = Component<SolidComposerProps>

/** Where a `ComposerRedirect` sends what the composer inside it submits, and what its empty composer says. */
export interface ComposerTarget {
  placeholder: string
  /** Names the redirected prompt box in its controls' labels. */
  name?: string
  /** `images` are the pasted ones, given only to a target with `images: true`; any other refuses them. */
  send: (text: string, images: readonly { data: string; mimeType: string }[]) => Promise<unknown>
  images?: true
  /** True while the target holds something of its own to send, so Enter sends even with an empty composer. */
  ready?: () => boolean
  /**
   * Keeps the draft under this key instead of the scoped conversation's, for a conversation that does not exist yet (a
   * cold voice session): the composer then shows none of the scoped conversation's run, queue, toolbar or status.
   */
  draft?: string
  /** With `draft`, the controls at the start of its prompt box's row, in place of the conversation's toolbar. */
  toolbar?: JSX.Element
  /** `false` hides dictation; a sink replaces the box's default transcription and insertion. */
  dictation?: false | DictationSink
}

/** What a document renderer receives: the shown conversation's document of its kind, live. */
export interface DocumentProps {
  value: Readonly<JsonObject>
  conversationId: ConversationId
}
/**
 * How the Documents tab shows one kind of extension document, a server facet's `docs` export (`ultimate.plan`).
 * Kinds without one show as a JSON tree.
 */
export interface DocumentContribution {
  kind: string
  title: string
  icon?: Component<{ class?: string }>
  component: Component<DocumentProps>
}

/** Navigation and shell actions, passed to commands and returned by `useUltimate()`. */
export interface UltimateActions {
  /** `replace` takes the current browser history entry instead of adding one, as a redirect does. */
  switchConversation: (id: ConversationId, options?: { replace?: boolean }) => void
  /** Show surface `id` (`agent` is the home); the conversation keeps running. */
  showSurface: (id: string) => void
  /** Open the right panel, on tab `id` when given. */
  openPanel: (id?: string) => void
  closePanel: () => void
  togglePanel: () => void
  toggleSidebar: () => void
  runCommand: (id: string) => void
  /** Open or close a dialog by id; an overlay reads it with `useDialog(id)`. */
  open: (dialog: string) => void
  close: (dialog: string) => void
  openPalette: () => void
  focusComposer: () => void
  /** Switch this browser to the light or dark theme; `getState().ui.theme` is the current one. */
  setTheme: (theme: 'dark' | 'light') => void
}
export interface UltimateContext extends UltimateActions {
  /** The shown conversation, once known. */
  conversationId?: ConversationId
  /** A stored message targeted by a contextual command. */
  entryId?: EntryId
  /** The id of the surface on screen: Agent while a chosen surface that failed falls back. */
  surface: string
}

export interface CommandContribution {
  id: string
  title: string
  /** Shortcut: `mod+shift+m` (`mod` is ⌘ on macOS, Ctrl elsewhere). */
  keys?: string
  /** Palette group; defaults to the extension name. */
  group?: string
  /**
   * Fire a plain-key shortcut (`escape`, `shift+tab`) even while the user types in the composer (not in other inputs),
   * though not while a dialog is open.
   */
  whileTyping?: boolean
  /** Hide the command when this returns false. */
  when?(context: UltimateContext): boolean
  /** Return a promise to have its failure reported. */
  run(context: UltimateContext): void | Promise<unknown>
}

/** The user's own shortcuts by command id: the keys that replace a command's `keys`, or `null` to turn them off. */
export type ShortcutMap = Readonly<Record<string, string | null>>

/**
 * A conversation that uses compact mode: each run of tool calls and thinking between its inputs, messages and answers folds
 * into one "worked · N steps" row that expands to the usual rendering.
 */
export interface CompactContribution {
  /** Whether a conversation uses compact mode, from its summary and the root documents of `docs`. */
  when: (conversation: ConversationSummary, docs: CompactDocs) => boolean
  /**
   * Calls that stay visible between folded runs, such as the messages it sends: a tool name, or a test of a call, such
   * as a script whose nested calls sent a message.
   */
  tools?: readonly (string | CompactCallTest)[]
  /** Kinds of the root conversation's documents `when` and the tests read; the transcript follows them and passes them in. */
  docs?: readonly string[]
  /**
   * Rows that are the conversation the reader follows, such as @ultimate's messages to the user: everything between two of
   * them recedes into one faded stretch. A row is a stored entry with the visible calls it shows; `hidden` marks one that
   * renders nothing, so a stretch of only those shows no line.
   */
  thread?: (row: CompactRow, docs: CompactDocs) => boolean | 'hidden'
  /** The line a receded stretch shows; the first matching facet's wins, an update count otherwise. */
  summary?: Component<CompactSummaryProps>
}
/** A compact transcript row: an entry, and the visible tool calls it shows when it shows only some of its blocks. */
export interface CompactRow {
  entry: EntryRecord
  calls: readonly ToolCall[]
}
export interface CompactSummaryProps {
  /** The stretch's rows that are no runs of work. */
  rows: readonly CompactRow[]
  /** Steps in its runs of work. */
  steps: number
  /** Every entry in it, those in its runs of work included. */
  entries: readonly EntryRecord[]
  /** Whether the agent still works in it. */
  working: boolean
}
/** The root conversation's documents of the contributions' `docs` kinds, by kind, as `useDocOf(1, kind)` reads them. */
export type CompactDocs = Readonly<Record<string, Readonly<JsonObject> | null | undefined>>
export type CompactCallTest = (call: ToolCall, docs: CompactDocs) => boolean

/**
 * A value one extension's browser code asks for and another provides: the web's extension point. The asking extension
 * declares it in a `.ts` file its `ui.solid.tsx` re-exports, as `definePoint<Input, Value>('<owner>.<point>')`, and
 * reads it with `useProvided` or renders it with `<Provided point input>` from `@/sdk/solid`; a higher
 * extension imports it and lists `provide(Point, …)` under `provides`. Dependencies keep pointing at the owner, as with
 * a server extension point.
 */
export interface Point<Input, Value> {
  readonly point: string
  /** Phantom: carries the input type; never set at runtime. */
  readonly input?: Input
  /** Phantom: carries the value type; never set at runtime. */
  readonly value?: Value
}
export const definePoint = <Input, Value>(point: string): Point<Input, Value> => ({ point })
/**
 * The conversations whose run a pause of the host parked (the optional `pause` extension provides it): their work is
 * held, none of it executes, so the transcript and every list of conversations show them paused, not working.
 * Undefined, as none, while nothing provides it.
 */
export const ParkedRuns = definePoint<null, ReadonlySet<ConversationId>>('ultimate.parked')
/**
 * When a run's task first ran, in epoch ms, by its task ID (the `tasks` extension provides it), for the working
 * indicator's clock. Undefined while unknown or while nothing provides it.
 */
export const RunStart = definePoint<TaskId | undefined, number | undefined>('ultimate.runStart')
/**
 * What the title bar names a conversation's kind before its title (`messages` provides it: `branch · coordinator` for
 * the branches it starts); undefined shows the conversation's label as it is.
 */
export const ConversationKind = definePoint<ConversationSummary | undefined, string | undefined>(
  'ultimate.conversationKind',
)
/**
 * Who speaks a stored final answer, shown above it in place of the core's "Final answer" heading (`messages` provides
 * it: a standing agent's mark and title, otherwise the conversation's model family). Each provider gets the rendering
 * so far as `core` and returns it, wraps it or replaces it.
 */
export const AnswerSpeaker = definePoint<{ entry: EntryRecord; core: JSX.Element }, JSX.Element>(
  'ultimate.answerSpeaker',
)
/**
 * How a stored final answer's text shows, its thinking and speaker kept above it (`messages` provides it: a branch's
 * report to its starter as a message card). Each provider gets the rendering so far as `core` and returns it, wraps it
 * or replaces it.
 */
export const AnswerText = definePoint<{ entry: EntryRecord; core: JSX.Element }, JSX.Element>(
  'ultimate.answerText',
)
/**
 * What conversation `conversation`'s composer says while it is empty (`conversations` provides it: "Message Coach…" for
 * a standing agent with `title: Coach`). Every provider is asked and the last that answers wins, so one naming its own
 * conversations leaves another's. Undefined leaves the earlier providers' answer, the core's text while none answers;
 * a `ComposerRedirect`'s placeholder comes first.
 */
export const ComposerPlaceholder = definePoint<
  { conversation: ConversationId; busy: boolean },
  string | undefined
>('ultimate.composerPlaceholder')
/**
 * What conversation `conversation`'s transcript shows before its first message, in place of the core's card of repo,
 * model, extensions and host (`conversations` provides it: a standing agent's mark and title). Each provider gets the
 * rendering so far as `core` and returns it, wraps it or replaces it.
 */
export const EmptyTranscript = definePoint<
  { conversation: ConversationId; core: JSX.Element },
  JSX.Element
>('ultimate.emptyTranscript')
/**
 * The entries of conversation `conversation` that carry a mark in its transcript (`lineage` provides the entries its
 * forks were made at). The transcript places each mark after the row holding the newest shown entry up to it.
 */
export const TranscriptMarks = definePoint<ConversationId | undefined, readonly EntryId[]>(
  'ultimate.transcriptMarks',
)
/**
 * What a transcript shows at a mark of `TranscriptMarks`, as a component taking `{conversation, entry}`; each provider
 * renders nothing for entries it did not mark.
 */
export const TranscriptMark = definePoint<
  { conversation: ConversationId; entry: EntryId },
  JSX.Element
>('ultimate.transcriptMark')
/**
 * The text another conversation can follow to read message `id` of `conversation` (`codemode` provides it); a stored
 * message offers to copy it. No copy action while nothing provides it.
 */
export const MessageReference = definePoint<
  { conversation: ConversationId; id: EntryId },
  string | undefined
>('ultimate.messageReference')

/**
 * Where an error card can hand its report for debugging (`subagents` provides it: into @ultimate's composer, unsent):
 * `title` labels the card's button. No button while nothing provides it.
 */
export const ErrorReport = definePoint<
  null,
  { title: string; send: (report: string) => void } | undefined
>('ultimate.errorReport')

/** How a file reached a prompt box. */
export type UploadSource = 'paste' | 'drop' | 'file' | 'recording'

/**
 * Where the composer puts a file that is not an inline image. A provider with `accepts` (a MIME prefix such as
 * `video/`) takes the files it names (`video` provides one); the last provider without it takes the rest
 * (`attachments`). `upload` stores the file, may report a short `status` and a `progress` from 0 to 1 while it
 * works, stops when `signal` aborts (the chip was removed), and resolves with what the prompt references: `path`, the
 * prompt `line` when the provider writes its own (otherwise the standard attached-file line), the chip's `note`, and
 * an `image` URL the chip shows instead of its file icon (a video's first frame). `preview`, called while a sent
 * message's chip renders, reads the image for a `line` the provider wrote, so sent chips show it too.
 * Files up to `maxBytes` attach, and the host keeps them `keptMs`. Without a provider only images attach.
 */
export const FileUpload = definePoint<
  null,
  | {
      accepts?: string
      upload: (
        file: File,
        options: {
          source: UploadSource
          conversation: ConversationId | undefined
          status: (note: string, progress?: number) => void
          signal: AbortSignal
        },
      ) => Promise<{ path: string; line?: string; note?: string; image?: string }>
      preview?: (line: string) => Accessor<string | undefined>
      maxBytes: number
      keptMs: number
    }
  | undefined
>('ultimate.fileUpload')

/** One microphone take: audio, duration, whether it contained speech, and its sampled levels. */
export type DictationTake = { blob: Blob; seconds: number; spoke: boolean; envelope: number[] }

/** Receives microphone takes instead of transcribing and inserting them into a prompt box. */
export type DictationSink = {
  /** The lifetime of a take, read when the take claims the microphone. */
  readonly signal?: AbortSignal
  /** The take has claimed the microphone and is preparing to record. */
  start?(): void
  /** The microphone is recording. */
  recording?(): void
  /** The take was discarded or could not start. */
  cancel?(): void
  /** Reports why the microphone could not start. */
  error?(message: string): void
  /** Receives a completed take; `retaking` means this sink already owns another take. */
  finish(recorded: DictationTake, retaking: boolean): Promise<void>
}

/**
 * What a prompt box's dictation control gets (`dictation` provides it, a mic button): `name` names the box for the control's
 * agent label, `conversation` is the box's conversation or undefined for a draft-only box, `insert` puts words into that
 * same box at its cursor, and `level` drives the box's hairline with the live voice level, 0 to 1, until `undefined`
 * ends dictation. `preview` shows words that are still being heard in the box, outside its draft, with `pending` while
 * more are on their way, until `undefined` clears them. `sink` replaces transcription and insertion when supplied. No
 * control while nothing provides it.
 */
export const Dictation = definePoint<
  {
    name: string
    conversation: ConversationId | undefined
    insert: (text: string) => void
    preview: (words: { text: string; pending: boolean } | undefined) => void
    level: (value: number | undefined) => void
    sink?: DictationSink
  },
  JSX.Element
>('ultimate.dictation')
/**
 * How the talk shortcut is pressed, gesture and keys (`dictation` provides it: `{ gesture: 'tap', keys:
 * 'Ctrl+Shift+Space' }`), for the main composer's placeholder; a phone names only the gesture. While nothing provides
 * it, the placeholder leaves it out.
 */
export const DictationShortcut = definePoint<
  null,
  { gesture: 'hold' | 'tap'; keys: string } | undefined
>('ultimate.dictationShortcut')
/**
 * What a prompt box's record control gets, beside its attach button: `draft` is the box's draft key (boxes showing one
 * conversation share it; a box without one is keyed by its `name`, so give such boxes distinct names), `attach` adds recorded files to that box like a drop (as `source`, `recording` by default; a
 * recording waits for a send in flight, then attaches even to a busy box) and resolves once their uploads settle, false
 * when the box refused them or moved to another draft meanwhile, and
 * `recording` turns the box's hairline red while true. Nothing shows while nothing provides it.
 */
export const PromptRecorder = definePoint<
  {
    name: string
    draft: number | string | undefined
    attach: (files: readonly File[], source?: UploadSource) => Promise<boolean>
    recording: (on: boolean) => void
  },
  JSX.Element
>('ultimate.promptRecorder')

export type PromptInput = {
  text: string
  images: { data: string; mimeType: string }[]
}

/** A `PromptBox`'s inputs; its draft survives reloads under `draft`. */
export interface PromptBoxProps {
  /** Where the draft is kept: a conversation id, or a key of its own; undefined keeps it only in memory. */
  draft: number | string | undefined
  /** Names the box in its controls' labels: `Prompt for <name>`, `Send prompt to <name>`. */
  name: string
  placeholder: string
  /** Sends the trimmed text with attachment lines and the pasted images; a rejection keeps the draft and shows it. */
  onSubmit: (input: PromptInput, how: 'followUp' | undefined) => Promise<unknown>
  /** What attaches: `images` inline (pasted, dropped), `files` through the upload target (images too when `images` is off). */
  accepts?: { images?: boolean; files?: boolean }
  /** The conversation the box writes for; dictation transcribes for it. */
  conversation?: ConversationId
  /** The textarea's element id. */
  id?: string
  /** Sweeps the hairline: the receiver is working. */
  running?: boolean
  /** Locks the box while the receiver loads. */
  loading?: boolean
  /** Why sending is not possible now; shown in the box and disables send. */
  blocked?: string
  /** True while the receiver holds something of its own to send, so Enter sends an empty box. */
  ready?: () => boolean
  /** Before the box's own keys; true when it handled the key. */
  onKeyDown?: (event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) => boolean
  /** The send button's label; default `Send prompt to <name>`. */
  sendLabel?: string
  /** The send button's tooltip; default `Send (Enter)`. */
  sendTitle?: string
  /** Offers a follow-up beside the send: a long press or right-click on send opens Steer now and Queue as follow-up. */
  followUp?: boolean
  /** Controls at the start of the box's row (model, thinking). */
  toolbar?: JSX.Element
  /** Quiet text before the row's buttons while there is no error. */
  hint?: JSX.Element
  /** Buttons before send (stop). */
  actions?: JSX.Element
  /** Attaches files dropped anywhere on the page, not only on the box. */
  pageDrop?: boolean
  /** Focuses the box when it mounts, except behind a touch keyboard. */
  autofocus?: boolean
  /** `false` hides dictation; a sink replaces the box's default transcription and insertion. */
  dictation?: false | DictationSink
  /**
   * A light box in one line, text · attach · mic · send, inside its owner's own form, with the error under it.
   */
  minimal?: boolean
  /**
   * The text the owner keeps, attachment lines included, instead of a `draft`: the box shows it, splits the
   * attachment lines off as chips and calls `onValue` with the next text; `false` refuses that change. The owner
   * clears it after a send.
   */
  value?: string
  onValue?: (value: string) => boolean | void
  /** The textarea's label; default `Prompt for <name>`. */
  label?: string
  /** Greys the box out: no typing, attaching, dictating or sending. */
  disabled?: boolean
  /** `false` leaves sending to the owner's own button; Enter still calls `onSubmit`. */
  sendButton?: false
  /** The textarea element, for the owner to focus it. */
  ref?: (element: HTMLTextAreaElement) => void
  /**
   * With `value`/`onValue`: whether a file is still uploading, for an owner whose own button sends; hold the send until
   * it is false. A box that unmounts while uploading reports false.
   */
  onUploading?: (busy: boolean) => void
}

/** What a facet provides for a point. */
export interface Provision {
  point: string
  use: unknown
}
/**
 * A facet's value for `point`. A point whose value is UI takes a component, rendered with the input as its props; any
 * other takes a function from the input accessor to the value's accessor, run once under each reader:
 * `provide(PreviewUp, (id) => createMemo(() => running().has(id())))`.
 */
export function provide<Input, Value>(
  point: Point<Input, Value>,
  value: JSX.Element extends Value
    ? Component<Input & object>
    : (input: Accessor<Input>) => Accessor<Value>,
): Provision {
  return { point: point.point, use: value }
}

/**
 * The browser facet of an extension: `extensions/<name>/web.solid.tsx` default-exports one.
 */
export interface WebExtension {
  slots?: Partial<Record<SlotName, Contribution | readonly Contribution[]>>
  panels?: readonly PanelContribution[]
  surfaces?: readonly SurfaceContribution[]
  /** Tool-call renderers by tool name. */
  tools?: Readonly<Record<string, ToolRenderer>>
  /** One-line step texts by tool name, for the compact transcript's folded work rows; the last facet providing a name wins. */
  toolLines?: Readonly<Record<string, ToolLineRenderer>>
  /** Entry renderers by entry kind; they also replace the core renderer of a `pi.*` kind. */
  entries?: Readonly<Record<string, EntryRenderer>>
  inbox?: InboxRenderer
  /** Wraps the shown conversation's composer; facets compose in discovery order, each receiving the previous core. */
  composer?: ComposerRenderer
  /** Renders links in Markdown; renderers compose in discovery order, each wrapping the one before it. */
  link?: LinkRenderer
  /** Renders inline code spans in Markdown; renderers compose in discovery order, each wrapping the one before it. */
  inlineCode?: InlineCodeRenderer
  /** Turns words in plain text into links; facets apply in discovery order, before the core's `#id` mentions. */
  textLinks?: TextLinks
  /** Fenced code block renderers by language; they compose in discovery order, each wrapping the one before it. */
  codeBlocks?: Readonly<Record<string, CodeBlockRenderer>>
  /** Contributions to the hover action row on stored messages, in discovery order; `text` is what Copy message copies. */
  messageActions?: readonly Component<{ entry: EntryRecord; text: string }>[]
  /** Readouts on the hover action row on stored messages, before its time, in discovery order. */
  messageDetails?: readonly Component<{ entry: EntryRecord }>[]
  /** Inline labels after a final answer's speaker on stored assistant messages, and above an answer cut off at the output limit. */
  answerLabels?: readonly Component<{ entry: EntryRecord }>[]
  /** Overlays on the user's bubble, rendered after it inside a positioned box exactly its size (`absolute inset-0`). */
  userBubble?: readonly Component<{ entry: EntryRecord }>[]
  /** Shows matching conversations in compact mode; the visible tools of every matching facet combine. */
  compact?: CompactContribution
  /** Document renderers; a later facet wins a kind. */
  documents?: readonly DocumentContribution[]
  commands?: readonly CommandContribution[]
  /** Values for other extensions' points; the last facet in discovery order providing a point wins. */
  provides?: readonly Provision[]
}

export function defineWebExtension(extension: WebExtension): WebExtension {
  return extension
}

const marked = new WeakSet<object>()
/**
 * Marks an entry or tool renderer as one that asks the user to act or decide, such as a Fall asleep card: in a compact
 * transcript its rows never fold away, and the stretch around them splits. Register it wrapped:
 * `entries: { 'my.kind': attention(MyCard) }`. The card shows it is still open with `<Card attention>`.
 */
export function attention<T extends EntryRenderer | ToolRenderer>(renderer: T): T {
  marked.add(renderer)
  return renderer
}
export const needsAttention = (renderer: object | undefined) => !!renderer && marked.has(renderer)
