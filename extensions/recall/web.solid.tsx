import { MessageSquareMore } from '@lucide/solid'
import { defineWebExtension } from '@/sdk/solid'
import { RecallBubble } from './bubble.solid.tsx'
import { ModelOnlyRecalledMemories } from './note.solid.tsx'
import { NudgeEntry, RecalledEntry } from './types.shared.ts'

function Nudged() {
  return (
    <div class="flex items-center gap-3 font-mono text-[11px] text-muted-foreground/70 before:h-px before:flex-1 before:bg-border/70 after:h-px after:flex-1 after:bg-border/70">
      <span class="flex items-center gap-1.5">
        <MessageSquareMore class="size-3 shrink-0" aria-hidden="true" />
        nudged: decision → answer card
      </span>
    </div>
  )
}

export default defineWebExtension({
  userBubble: [RecallBubble],
  entries: { [RecalledEntry.kind]: ModelOnlyRecalledMemories, [NudgeEntry.kind]: Nudged },
})
