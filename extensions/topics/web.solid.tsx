import { ComposerPlaceholder, defineWebExtension, provide } from '@/sdk/solid'
import {
  ReconcileNote,
  ReconcileReset,
  RETIRED,
  RetiredNote,
  SuggestionsCard,
} from './flow.solid.tsx'
import { AcceptNext, nextPlaceholder } from './next.solid.tsx'
import { ReconcileEntry, SuggestionsEntry } from './refs.ts'

export default defineWebExtension({
  provides: [provide(ComposerPlaceholder, nextPlaceholder)],
  slots: { 'composer.toolbar': { component: AcceptNext, order: 1 } },
  entries: {
    [ReconcileEntry.kind]: ReconcileNote,
    [SuggestionsEntry.kind]: SuggestionsCard,
    'pi.reset': ReconcileReset,
    ...Object.fromEntries(RETIRED.map((kind) => [kind, RetiredNote])),
  },
})
