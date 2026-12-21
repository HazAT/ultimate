import { DatabaseIcon } from '@lucide/solid'
import { defineWebExtension } from '@/sdk/solid'
import { CodemodeCall, CodemodeLine } from './call.solid.tsx'
import { StoreDocument } from './store.solid.tsx'

export default defineWebExtension({
  tools: { codemode: CodemodeCall },
  toolLines: { codemode: CodemodeLine },
  documents: [
    {
      kind: 'pi.codemode.store',
      title: 'Store',
      icon: DatabaseIcon,
      component: StoreDocument,
    },
  ],
})
