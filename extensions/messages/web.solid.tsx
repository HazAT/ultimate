import {
  AnswerSpeaker,
  AnswerText,
  attention,
  ConversationKind,
  defineWebExtension,
  provide,
} from '@/sdk/solid'
import { CompactAnswer, MessageAnswerLabel, HiddenEntry } from './compact-answer.solid.tsx'
import { scriptMessaged, threadRow, ultimateCompact } from './data.web.ts'
import { MessageInput } from './message-input.solid.tsx'
import { ReportText } from './report.solid.tsx'
import { Speaker } from './speaker.solid.tsx'
import { StretchSummary } from './stretch-summary.solid.tsx'
import { BranchCall, MessageCall } from './tool-cards.solid.tsx'
import { MessageNavigation } from './navigation.solid.tsx'
import { OpenMessages } from './open.solid.tsx'
import { QuestionPointer } from './pointer.solid.tsx'
import { OffscreenQuestions } from './waiting.solid.tsx'
import { CrossSurfaceDraftSweep } from './sweep.solid.tsx'
import { StandingDoc } from '../subagents/refs.ts'
import type { MessagesData } from './refs.ts'

const input = MessageInput
const hidden = HiddenEntry

export default defineWebExtension({
  slots: {
    overlay: [MessageNavigation, CrossSurfaceDraftSweep],
    'composer.status': [OpenMessages],
    'transcript.top': [OffscreenQuestions],
  },
  entries: {
    'board.message': input,
    'board.reply': input,
    'board.asked': attention(QuestionPointer),
    'board.answered': hidden,
    'board.wake': hidden,
    'board.open': hidden,
    'pi.assistant': CompactAnswer,
  },
  tools: { message: MessageCall, ask: MessageCall, branch: BranchCall },
  compact: {
    when: (conversation, docs) => ultimateCompact(conversation, docs[StandingDoc.kind]),
    tools: [
      'message',
      'ask',
      'branch',
      'workspace',

      (call, docs) => scriptMessaged(call, docs.board as MessagesData | null | undefined),
    ],
    docs: ['board', StandingDoc.kind],
    thread: (row, docs) => threadRow(row, docs.board as MessagesData | null | undefined),
    summary: StretchSummary,
  },
  answerLabels: [MessageAnswerLabel],
  provides: [
    provide(AnswerSpeaker, Speaker),
    provide(AnswerText, ReportText),
    provide(
      ConversationKind,
      (conversation) => () =>
        conversation()?.label === 'coordinator' ? 'branch · coordinator' : undefined,
    ),
  ],
})
