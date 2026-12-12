import { AnswerSpeaker, AnswerText, attention, defineWebExtension, provide } from '@/sdk/solid'
import { handoffOf } from '../lineage/ui.solid.tsx'
import { CompactAnswer, MessageAnswerLabel, HiddenEntry } from './compact-answer.solid.tsx'
import { scriptMessaged } from './data.web.ts'
import { MessageInput } from './message-input.solid.tsx'
import { ReportText } from './report.solid.tsx'
import { Speaker } from './speaker.solid.tsx'
import { BranchCall, MessageCall } from './tool-cards.solid.tsx'
import { MessageNavigation } from './navigation.solid.tsx'
import { OpenMessages } from './open.solid.tsx'
import { QuestionPointer } from './pointer.solid.tsx'
import { OffscreenQuestions } from './waiting.solid.tsx'
import { CrossSurfaceDraftSweep } from './sweep.solid.tsx'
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
    'board.asked': attention(QuestionPointer),
    'board.answered': hidden,
    'board.wake': hidden,
    'board.open': hidden,
    'pi.assistant': CompactAnswer,
  },
  tools: { message: MessageCall, ask: MessageCall, branch: BranchCall },
  compact: {
    tools: [
      'ask',
      'workspace',
      (call) => call.name === 'message' && call.arguments?.to === 'user',
      (call, docs) => scriptMessaged(call, docs.board as MessagesData | null | undefined),
    ],
    docs: ['board'],
    workEntries: [
      (entry, entries) =>
        entry.kind === 'board.message' &&
        (entry.data as { from?: unknown } | undefined)?.from !== 'user' &&
        handoffOf(entries, entry.conversationId)?.brief.id !== entry.id,
    ],
  },
  answerLabels: [MessageAnswerLabel],
  provides: [provide(AnswerSpeaker, Speaker), provide(AnswerText, ReportText)],
})
