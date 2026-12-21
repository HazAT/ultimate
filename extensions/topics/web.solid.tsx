import { defineWebExtension } from '@/sdk/solid'
import {
  ReconcileNote,
  ReconcileReset,
  RETIRED,
  RetiredNote,
  SuggestionsCard,
} from './flow.solid.tsx'
import { ReconcileEntry, SuggestionsEntry } from './refs.ts'

export default defineWebExtension({
  entries: {
    [ReconcileEntry.kind]: ReconcileNote,
    [SuggestionsEntry.kind]: SuggestionsCard,
    'pi.reset': ReconcileReset,
    ...Object.fromEntries(RETIRED.map((kind) => [kind, RetiredNote])),
  },
})
