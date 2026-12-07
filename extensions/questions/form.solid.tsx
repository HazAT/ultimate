import type { JSX } from '@solidjs/web'
import { MessageCircleQuestion } from '@lucide/solid'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { PromptBox, cn, errorMessage, useUiState, writerNow, writingAs } from '@/sdk/solid'
import type { Question } from '../messages/refs.ts'
import { QuestionItem } from './question.solid.tsx'
import { EMPTY_CARD, answerOf, cardOf, choices, selectChoice } from './state.web.ts'
import type { CardState } from './state.web.ts'

type PreviewMode = 'markdown' | 'plain'

export type QuestionSubmission = {
  answers: { question: string; selected: string[]; other: string }[]
  note?: string
}

type FormProps = {
  questions: readonly Question[]
  draftKey: string
  previewMode: PreviewMode
  onSubmit: (submission: QuestionSubmission) => void | Promise<unknown>
  onDismiss?: () => void | Promise<unknown>
  label?: string
  sendLabel?: string
  class?: string
}

export function QuestionFormView(props: {
  class?: string
  card?: string
  frameRef?: (element: HTMLDivElement) => void
  children: JSX.Element
  questions: readonly Question[]
  scope: string
  draftKey?: string
  previewMode: PreviewMode
  drafts: CardState['drafts']
  current: number
  disabled: boolean
  hints?: boolean
  allowFiles?: boolean
  ready: number
  note: string
  onNote: (value: string) => void
  onNoteKey?: Parameters<typeof QuestionItem>[0]['onFieldKey']
  onNoteSend?: () => Promise<unknown>
  noteRef?: (element: HTMLTextAreaElement) => void
  onOpen: (index: number) => void
  onSelect: (index: number, option: number, pressed?: boolean) => void
  onText: (index: number, value: string) => void
  onFieldKey?: Parameters<typeof QuestionItem>[0]['onFieldKey']
  onFieldSend?: () => void
  onUploading?: (box: string) => (pending: boolean) => void
}) {
  return (
    <div
      class={props.class}
      data-questions-card={props.card}
      ref={(element) => props.frameRef?.(element)}
    >
      <div class="flex items-center gap-2 px-3 pt-2.5 pb-1 font-mono text-[11px] text-muted-foreground">
        <MessageCircleQuestion class="size-3.5 text-brand" />
        <span class="text-foreground">
          {props.questions.length === 1 ? '1 question' : `${props.questions.length} questions`}
        </span>
        <Show when={props.questions.length > 1}>
          <span class="ml-auto flex items-center gap-2">
            <span>
              {props.ready}/{props.questions.length}
            </span>
            <span class="flex items-center gap-1" aria-hidden="true">
              <For each={props.questions} keyed={false}>
                {(question, i) => (
                  <span
                    class={cn(
                      'h-1 rounded-full transition-[width,background-color] duration-300 ease-out',
                      answerOf(question(), props.drafts[i])
                        ? 'w-3 bg-brand'
                        : 'w-1.5 bg-muted-foreground/30',
                    )}
                  />
                )}
              </For>
            </span>
          </span>
        </Show>
      </div>
      <div class="space-y-0.5 px-1.5">
        <For each={props.questions} keyed={false}>
          {(question, index) => (
            <div data-question={index}>
              <QuestionItem
                question={question()}
                index={index}
                scope={props.scope}
                draftKey={props.draftKey && `${props.draftKey}:question:${index}`}
                previewMode={props.previewMode}
                draft={props.drafts[index]}
                current={index === props.current}
                disabled={props.disabled}
                hints={props.hints ?? false}
                onOpen={() => props.onOpen(index)}
                onSelect={(option, pressed) => props.onSelect(index, option, pressed)}
                onText={(value) => props.onText(index, value)}
                onFieldKey={props.onFieldKey ?? (() => false)}
                onFieldSend={props.onFieldSend}
                allowFiles={props.allowFiles}
                onUploading={props.onUploading?.(`question ${index}`)}
              />
            </div>
          )}
        </For>
      </div>
      <div class="px-3 pt-2" data-note-box>
        <PromptBox
          accepts={{ images: false, files: props.allowFiles === true }}
          disabled={props.disabled}
          draft={props.draftKey && `${props.draftKey}:note`}
          label={`A note to send with your answer to ${props.scope}`}
          minimal
          name={`the note to ${props.scope}`}
          onKeyDown={(event) => props.onNoteKey?.(event) ?? event.key === 'Enter'}
          onSubmit={() => props.onNoteSend?.() ?? Promise.resolve()}
          onUploading={props.onUploading?.('note')}
          onValue={(value) => props.onNote(value)}
          placeholder="Anything else? Sent with your answers, or on its own…"
          ready={() => !!props.onNoteSend && props.ready > 0}
          ref={(element) => props.noteRef?.(element)}
          sendButton={false}
          value={props.note}
        />
      </div>
      <div class="flex flex-wrap items-center gap-2 px-3 pt-2 pb-2.5">{props.children}</div>
    </div>
  )
}

export function QuestionForm(props: FormProps) {
  return (
    <Show when={`ext.questions.form:${props.draftKey}`} keyed>
      {(key) => <StandaloneForm {...props} storageKey={key} />}
    </Show>
  )
}

const readDraft = (draft: CardState | null, questions: readonly Question[]) =>
  cardOf(draft ? { draft } : undefined, 'draft', questions)

function StandaloneForm(props: FormProps & { storageKey: string }) {
  const [stored, setStored] = useUiState<(CardState & { submitted?: true }) | 'submitted' | null>(
    () => props.storageKey,
    null,
  )
  const submitted = () => {
    const saved = stored()
    return typeof saved === 'string' || saved?.submitted === true
  }
  const state = createMemo(() => {
    const saved = stored()
    if (typeof saved === 'string') return EMPTY_CARD
    return saved?.submitted ? saved : readDraft(saved, props.questions)
  })
  const change = (edit: (old: CardState) => CardState, unrecorded = false) => {
    const questions = props.questions
    const write = () =>
      setStored((old) =>
        typeof old === 'string' || old?.submitted ? old : edit(readDraft(old, questions)),
      )
    if (unrecorded) writingAs('app', write)
    else write()
  }
  const scope = () => props.label ?? props.questions[0]?.text ?? 'questions'
  const [busy, setBusy] = createSignal(false)
  const disabled = () => busy() || submitted()
  const [error, setError] = createSignal<string>()
  const answers = createMemo(() =>
    props.questions.flatMap((question, index) => {
      const draft = state().drafts[index]
      if (!draft) return []
      const selected = choices(question).flatMap((choice, i) =>
        !choice.custom && draft.chosen.includes(i) ? [choice.label] : [],
      )
      const other = question.kind === 'text' || draft.other ? (draft.text?.trim() ?? '') : ''
      return selected.length || other ? [{ question: question.text, selected, other }] : []
    }),
  )
  const note = () => state().note.trim()
  let pending = false
  const run = async (source: string, callback: () => void | Promise<unknown>) => {
    if (pending || submitted()) return
    pending = true
    setBusy(true)
    setError(undefined)
    try {
      await writingAs(source, callback)
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      pending = false
      setBusy(false)
    }
  }
  const send = async (source: string) => {
    const selected = answers()
    const extra = note()
    if (source !== 'person' || (!selected.length && !extra)) return
    const card = state()
    const submit = props.onSubmit
    await run(source, async () => {
      await submit({ answers: selected, ...(extra ? { note: extra } : {}) })
      writingAs('app', () => setStored({ ...card, submitted: true }))
    })
  }
  const fieldKey: Parameters<typeof QuestionItem>[0]['onFieldKey'] = (event) => {
    if (event.key !== 'Enter' || event.shiftKey) return false
    event.preventDefault()
    event.stopPropagation()
    void send(writerNow())
    return true
  }
  return (
    <QuestionFormView
      class={props.class}
      questions={props.questions}
      scope={scope()}
      draftKey={props.storageKey}
      previewMode={props.previewMode}
      drafts={state().drafts}
      current={state().current}
      disabled={disabled()}
      ready={answers().length}
      onOpen={(current) => change((old) => ({ ...old, current }))}
      onSelect={(index, option, pressed) => {
        const question = props.questions[index]
        const choice = choices(question)[option]
        if (choice)
          change((old) =>
            selectChoice(old, index, option, choice, question.kind === 'multi', pressed),
          )
      }}
      onText={(index, text) =>
        change(
          (old) => ({
            ...old,
            drafts: {
              ...old.drafts,
              [index]: { ...(old.drafts[index] ?? { chosen: [] }), text },
            },
          }),
          true,
        )
      }
      onFieldKey={fieldKey}
      note={state().note}
      onNote={(value) => change((old) => ({ ...old, note: value }), true)}
      onNoteKey={fieldKey}
    >
      <span class="ml-auto flex flex-wrap items-center gap-2">
        <Show when={props.onDismiss}>
          {(dismiss) => (
            <Button
              aria-label={`Dismiss ${scope()}`}
              variant="ghost"
              size="sm"
              class="max-md:h-11 max-md:px-4"
              disabled={disabled()}
              onClick={(_, details) => run(details.source, dismiss())}
            >
              Dismiss
            </Button>
          )}
        </Show>
        <Button
          aria-label={`${submitted() ? 'Sent' : (props.sendLabel ?? 'Send')}: answer to ${scope()}`}
          size="sm"
          type="button"
          class="max-md:h-11 max-md:px-4"
          data-agent-confirm="Send these answers"
          disabled={disabled() || (!answers().length && !note())}
          onClick={() => send(writerNow())}
        >
          {submitted() ? 'Sent' : busy() ? 'Sending…' : (props.sendLabel ?? 'Send')}
        </Button>
      </span>
      <Show when={error()}>
        <p role="alert" class="w-full text-xs text-error">
          {error()}
        </p>
      </Show>
    </QuestionFormView>
  )
}
