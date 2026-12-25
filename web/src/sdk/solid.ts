/** The SDK for Solid facets: contributions, live readers, client actions and shared UI parts. See docs/extensions/sdk.md. */
export {
  actionRef,
  api,
  attention,
  bundle,
  definePoint,
  defineWebExtension,
  docRef,
  events,
  notify,
  provide,
  ROOT,
  switched,
  useAction,
  useEvent,
  useEvents,
  useReady,
  writerNow,
  writingAs,
} from './hooks.ts'
export {
  closePanel,
  commandApplies,
  composerDraft,
  covered,
  fillComposer,
  focusComposer,
  getConversation,
  getState,
  getUiState,
  insertIntoComposer,
  openPanel,
  overlays,
  refreshModels,
  replaceInComposer,
  runCommand,
  setShortcuts,
  setUiState,
  showSurface,
  switchConversation,
  touchKeyboard,
  uncoveredComposer,
  useAgent,
  useCommands,
  useConnection,
  useConversation,
  useConversationId,
  useConversations,
  useConversationsById,
  useConversationSummary,
  useDialog,
  useDoc,
  useDocKind,
  useDocOf,
  useExtensionUiState,
  useEnabled,
  useExtensions,
  useModels,
  useNotices,
  usePanels,
  useRegionOpen,
  useRestart,
  useStore,
  useSurface,
  useSystem,
  useTasks,
  useUiState,
  useViewport,
} from './hooks.ts'
export {
  AnswerSpeaker,
  AnswerText,
  codeBlockRenderers,
  CompactEnabled,
  ComposerPlaceholder,
  ComposerRedirect,
  composerRenderers,
  ConversationScope,
  createTranscriptFrame,
  Dictation,
  DictationShortcut,
  documentItems,
  EmptyTranscript,
  entryRenderers,
  ErrorReport,
  ExtensionDetails,
  ExtensionName,
  FileUpload,
  FirstRunSetup,
  inboxRenderer,
  inlineCodeRenderers,
  linkRenderers,
  messageItems,
  ParkedRuns,
  provisionsOf,
  RunStart,
  toolLine,
  toolRenderers,
  Transcript,
  TranscriptMark,
  TranscriptMarks,
  useCompact,
  useTranscript,
  useTranscriptElements,
  WorkNarrator,
} from './hooks.ts'
export {
  cn,
  chordOf,
  column,
  elidePath,
  errorMessage,
  formatAgo,
  formatBytes,
  formatDuration,
  formatKeys,
  holdEscape,
  listShortcuts,
  onShortcutsChanged,
  pageAgent,
  registerShortcut,
  sameKeys,
  useShortcut,
  formatTime,
  formatTokens,
  isMac,
  keepLast,
  plural,
  prettyName,
  shortenPath,
  useCopy,
  useNow,
} from './hooks.ts'
export type {
  AuthEvent,
  AuthPrompt,
  CodeBlockRenderer,
  CommandContribution,
  CommandItem,
  WorkNarratorInput,
  WorkNarratorStep,
  WorkNarratorValue,
  WorkThought,
  ComposerTarget,
  DictationSink,
  DictationTake,
  PromptBoxProps,
  PromptInput,
  ConversationState,
  ConversationSummary,
  DocumentItem,
  DocumentProps,
  EntryRecord,
  InlineCodeRenderer,
  JsonValue,
  LinkRenderer,
  LiveState,
  ModelsResponse,
  Notice,
  Point,
  SolidComposerProps,
  SolidEntryProps,
  SolidInboxProps,
  SolidToolProps,
  ShortcutMap,
  SystemInfo,
  ToolCallView,
  UltimateActions,
  UltimateContext,
  Usage,
  UseActionOptions,
  WebExtension,
} from './hooks.ts'
export { useConversationWidth, useExternal, usePageVisible } from './page.ts'
export type {
  CompactCallTest,
  CompactContribution,
  RootDocs,
  ComposerRenderer,
  DocumentContribution,
  EntryRenderer,
  InboxRenderer,
  PanelContribution,
  Provision,
  SlotName,
  SurfaceContribution,
  ToolLineRenderer,
  ToolRenderer,
} from './types.ts'
export { ActionError } from './api.ts'
export type { ActionOptions, Api } from './api.ts'
export type { UiAgent } from './agent.ts'
export type { Connection, State } from './store.ts'
export type { Viewport } from './viewport.ts'
export type { PanelItem } from './registry.ts'
export type { ActionRef, DocRef } from '../../../shared/extension-api.ts'
export { defineEvent } from '../../../shared/events.ts'
export type { EventContext, EventData, EventRecord, EventToken } from '../../../shared/events.ts'
export type {
  ExtensionActionRequest,
  ExtensionActionResponse,
  ExtensionInfo,
} from '../../../shared/protocol.ts'
export type {
  AgentState,
  ConversationView,
  InboxItem,
  JsonObject,
  TaskGraph,
  TaskGraphNode,
  ToolDiagnostic,
  ToolSlot,
  UsageState,
} from '@earendil-works/pi-durable'
export type {
  AssistantMessage,
  TextContent,
  ThinkingContent,
  ToolCall,
  ToolResultMessage,
  UserMessage,
} from '@earendil-works/pi-ai'
export { resumed } from './resume.ts'
export { scopeOf } from './scope.ts'

export { Card } from '../app/card.solid.tsx'
/** A card that folds to one quiet line in compact mode; `label` names its button. The reader's choice survives reloads. */
export { Fold, useFold } from '../app/fold.solid.tsx'
export { MessageActions } from '../app/message-actions.solid.tsx'
/** Renders any transcript entry through its registered renderers; defaults tool results from the surrounding transcript. */
export { EntryView } from '../app/entry.solid.tsx'
export { UserText, UserView } from '../app/user-turn.solid.tsx'
/** A project reference (`project:name@machine`, optionally one message in it) as text, and read back from a link's href. */
export { parseProject, projectText } from '../components/ai/mentions.ts'
export type { ProjectReference } from '../components/ai/mentions.ts'
/** `quoteText` is a message as a quote any composer takes as a chip; `visibleText` is what its bubble shows of a prompt. */
export { quoteText, visibleText } from '../app/quotes.ts'
export { useToolDuration } from '../app/tool-call.solid.tsx'
/**
 * The values every provider gives for `point`, in discovery order. A provider that throws shows its inline error card
 * in `failures`, an element the caller places, when given.
 */
export { useAllProvided } from './contribution.solid.tsx'
/** Point values with their providing extension and version, for rendering them in the provider's scope. */
export { useAllProvidedEntries } from './contribution.solid.tsx'
/** The value the last provider in discovery order gives for `point`; `failures` as above. */
export { useProvided } from './contribution.solid.tsx'
/** Building blocks of surfaces; see docs/extensions/surfaces.md. */
export { Header } from '../app/header.solid.tsx'
export { Conversation, Dock, Panels, Sidebar, StatusLine } from '../app/shell.solid.tsx'
/**
 * The transcript of the scoped or shown conversation alone, without its prompt box; `dock` uses the narrow column side
 * chats use. Only the conversation's own entries show, so a fork hides the history it inherited.
 */
export { Transcript as ConversationTranscript } from '../app/transcript.solid.tsx'
/** The scoped conversation's active condensed work row alone, without nested scroll, actions or transcript.end slots. */
export { LiveWork } from '../app/transcript-folds.solid.tsx'
/** The prompt box of the scoped or shown conversation alone, without its transcript; wrap it in `ComposerRedirect` to send elsewhere. */
export { Composer } from '../app/composer.solid.tsx'
/**
 * A prompt box on its own: text, paste and drop, attachment chips, dictation and the record slot, with Keel's hairline.
 * `draft` keys its durable draft, `onSubmit(input)` sends it (a rejection keeps the draft and shows the error), `accepts`
 * picks inline images and uploaded files.
 */
export { PromptBox } from '../app/prompt-box.solid.tsx'
export { ToolCallBlock } from '../app/tool-call.solid.tsx'
/** An extension's failure, inline or as a block with a report button, as the shell shows it. */
export { ErrorCard } from '../app/error-card.solid.tsx'
/** A contribution's `icon` (a panel's, a surface's) with `class`. */
export { ContributedIcon } from './contribution.solid.tsx'
/**
 * As a component, renders a registered contribution in its extension's scope. As a type, a slot component, optionally with an `order` (default 0; ties keep folder-name order); in the status line,
 * `phone` keeps the item on the line on a phone, the others move behind its ⋯ popover there.
 */
export { Contribution } from './contribution.solid.tsx'
export { Provided, renderEntry, ScopedConversation, Slot } from './parts.solid.tsx'
