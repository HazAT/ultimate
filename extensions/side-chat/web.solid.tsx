import { GitFork } from '@lucide/solid'
import {
  defineWebExtension,
  EmptyTranscript,
  perViewerUiState,
  provide,
  renderEntry,
  writingAs,
} from '@/sdk/solid'
import {
  LegacySummaryEntry,
  LegacyVoiceHandoffEntry,
  LegacyVoiceSummaryEntry,
  LegacyVoiceTurnEntry,
  SideChatCaughtUpEntry,
  SideChatHandoffEntry,
  SideChatSummaryEntry,
  SideChatTurnEntry,
} from './entries.shared.ts'
import {
  CaughtUpLine,
  HandoffCall,
  HandoffCard,
  LegacySummaryCard,
  SummaryCard,
} from './handoff.solid.tsx'
import { dock, hideSideChat, KEYS, sideChatOpen } from './dock.solid.tsx'
import { SOURCE_KEY } from './side.solid.tsx'
import { PARKED } from './question.solid.tsx'
import { SideComposer, SideModeControls } from './frame.solid.tsx'
import { openSideChat, PANEL, SideChatPanel, SideChatOverlay } from './panel.solid.tsx'
import { ForkStart, inboxSideChat, TalkItThrough } from './question.solid.tsx'
import { SideChatRow, sideChatForks } from './row.solid.tsx'
import { inboxChat } from './side.solid.tsx'
import { QuestionPane } from '../inbox/ui.solid.tsx'
import { CardActions } from '../questions/ui.solid.tsx'
import { UnderRow, Unlisted } from '../sidebar/ui.solid.tsx'
import { PendingTurns, StoredTurn } from './turns.solid.tsx'

perViewerUiState(
  'ext.side-chat.open',
  'ext.side-chat.side-mode',
  'ext.side-chat.corner',
  'ext.side-chat.sheet',
  SOURCE_KEY,
  PARKED,
)

export default defineWebExtension({
  slots: {
    overlay: [SideChatOverlay],
    'transcript.end': [PendingTurns],
    'composer.top': [SideModeControls],
  },
  panels: [
    {
      id: PANEL,
      title: 'Side chat',
      icon: GitFork,
      component: SideChatPanel,
      tab: false,
    },
  ],
  composer: SideComposer,
  entries: {
    [SideChatHandoffEntry.kind]: renderEntry(SideChatHandoffEntry, HandoffCard),
    [SideChatSummaryEntry.kind]: renderEntry(SideChatSummaryEntry, SummaryCard),
    [SideChatTurnEntry.kind]: renderEntry(SideChatTurnEntry, StoredTurn),
    [SideChatCaughtUpEntry.kind]: renderEntry(SideChatCaughtUpEntry, CaughtUpLine),
    [LegacyVoiceHandoffEntry.kind]: renderEntry(LegacyVoiceHandoffEntry, HandoffCard),
    [LegacyVoiceSummaryEntry.kind]: renderEntry(LegacyVoiceSummaryEntry, SummaryCard),
    [LegacyVoiceTurnEntry.kind]: renderEntry(LegacyVoiceTurnEntry, StoredTurn),
    [LegacySummaryEntry.kind]: renderEntry(LegacySummaryEntry, LegacySummaryCard),
  },
  provides: [
    provide(UnderRow, SideChatRow),
    provide(Unlisted, sideChatForks),
    provide(CardActions, TalkItThrough),
    provide(QuestionPane, inboxSideChat),
    provide(EmptyTranscript, ForkStart),
  ],
  tools: { side_chat_handoff: HandoffCall },
  commands: [
    {
      id: 'side-chat.toggle',
      title: 'Side chat: open or hide',
      keys: KEYS,
      run: () => {
        const embedded = inboxChat()
        if (embedded) embedded.park()
        if (embedded || sideChatOpen()) return hideSideChat()
        writingAs('app', () => dock.setSideMode(false))
        openSideChat()
      },
    },
  ],
})
