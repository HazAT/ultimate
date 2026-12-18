import { createContext, createEffect, createMemo, onSettled, useContext } from 'solid-js'
import {
  api,
  cn,
  useAgent,
  useConversation,
  useConversationId,
  useDoc,
  useExternal,
  useModels,
  useSystem,
  writingAs,
} from '@/sdk/solid'
import type { ConversationId } from '@earendil-works/pi-durable'
import { familyColor } from '../../lib/families.shared.ts'
import { familiesCache, familyOf, refresh, refreshFor, thinkingOf } from './family-state.web.ts'
import { FamiliesAction, FamilyDoc, SetFamilyAction } from './refs.ts'
import type { FamilyView } from './refs.ts'
import { notePick, thinkingDialog } from './state.web.ts'
import type { ModelPick, ModelRef, PickerTarget, ThinkingLevel } from './state.web.ts'

const fetchFamilies = () => api.action(FamiliesAction, null)

export function useFamilies() {
  const families = useExternal(familiesCache.get, familiesCache.subscribe)
  const system = useSystem()
  const revision = createMemo(
    () => `${system()?.code.sha} ${JSON.stringify(system()?.project.settings)}`,
  )
  createEffect(revision, (next) => {
    void refreshFor(next, fetchFamilies)
  })
  onSettled(() => {
    const reload = () => void refresh(fetchFamilies)
    addEventListener('focus', reload)
    return () => removeEventListener('focus', reload)
  })
  return families
}

export function FamilyDot(props: { color: string | undefined; class?: string }) {
  return (
    <span
      aria-hidden="true"
      class={cn('inline-block size-2 shrink-0 rounded-full', props.class)}
      style={{ 'background-color': familyColor(props.color) }}
    />
  )
}

export async function selectModel(
  model: ModelRef,
  id: ConversationId | undefined,
  source: string,
  family: FamilyView | null = null,
) {
  const level = family && thinkingOf(family)
  await api.configure({ model, ...(level ? { thinkingLevel: level } : {}) }, id)
  await writingAs(source, () =>
    api.action(SetFamilyAction, { family: family?.name ?? null }, { conversationId: id }),
  )
  notePick()
}

export function useConversationFamily() {
  const current = conversationModel()
  const families = useFamilies()
  return createMemo(() =>
    familyOf(families(), current.ref(), current.thinking(), current.recorded()),
  )
}

export const PickContext = createContext<ModelPick | null>(null)

export function useCurrentModel():
  | ReturnType<typeof conversationModel>
  | ReturnType<typeof pickedModel> {
  const pick = useContext(PickContext)
  const own = conversationModel()
  if (!pick) return own
  const picked = pickedModel(pick)
  const chosen = () => (pick.active?.() === false ? own : picked)
  return Object.defineProperties(
    {} as typeof own,
    Object.fromEntries(
      Object.keys(own).map((key) => [
        key,
        { get: () => chosen()[key as keyof typeof own], enumerable: true },
      ]),
    ),
  )
}

function useCatalogModel(ref: () => ModelRef | undefined) {
  const models = useModels()
  return createMemo(() =>
    models()?.models.find(
      (candidate) => candidate.provider === ref()?.provider && candidate.id === ref()?.modelId,
    ),
  )
}

function conversationModel() {
  const id = useConversationId()
  const agent = useAgent()
  const conversation = useConversation()
  const recorded = useDoc(FamilyDoc)
  const ref = () => agent().model
  return {
    label: 'Model and thinking',
    dialog: () => (id() === undefined ? undefined : thinkingDialog(id())),
    target: (): PickerTarget => id(),
    ref,
    model: useCatalogModel(ref),
    thinking: () => agent().thinkingLevel,
    recorded: () => recorded()?.name,
    loading: () => conversation().loading || recorded() === undefined,
    select: (model: ModelRef, source: string, family: FamilyView | null = null) =>
      selectModel(model, id(), source, family),
    setThinking: (level: ThinkingLevel): Promise<unknown> =>
      api.configure({ thinkingLevel: level }, id()),
    byId: true,
    cycles: true,
  }
}

function pickedModel(pick: ModelPick) {
  return {
    label: `${pick.name} model`,
    dialog: () => thinkingDialog(pick.name),
    target: (): PickerTarget => pick,
    ref: pick.ref,
    model: useCatalogModel(pick.ref),
    thinking: pick.thinking,
    recorded: pick.family,
    loading: () => pick.ref() === undefined,
    select: (model: ModelRef, source: string, family: FamilyView | null = null) => {
      const { pickModel } = pick
      if (pickModel) return writingAs(source, () => pickModel(model, family?.name ?? null))
      return family
        ? writingAs(source, () => pick.pickFamily(family.name))
        : Promise.reject(new Error(`${pick.name} runs on a family: pick one`))
    },
    setThinking: pick.setThinking,
    byId: !!pick.pickModel,
    cycles: false,
  }
}
