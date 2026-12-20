import { ExternalLink } from '@lucide/solid'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog.solid.tsx'
import { useCopy } from '../sdk/hooks.ts'

export function ExternalLinkDialog(props: { href: string | undefined; onClose: () => void }) {
  const { copied, copy } = useCopy()
  return (
    <Dialog onOpenChange={(open) => !open && props.onClose()} open={props.href !== undefined}>
      <DialogContent class="gap-0 overflow-hidden p-0 sm:max-w-md" container={document.body}>
        <div class="px-4 pt-4 pb-3">
          <DialogTitle class="flex items-center gap-2 pr-6 text-[0.875rem] leading-4 font-medium">
            <ExternalLink aria-hidden="true" class="size-4" />
            Open external link?
          </DialogTitle>
          <DialogDescription class="mt-1.5 text-[0.8125rem]">
            You're about to visit an external website.
          </DialogDescription>
          <div class="mt-2 max-h-32 overflow-y-auto rounded-md bg-muted px-2.5 py-1.5 font-mono text-[0.75rem] break-all">
            {props.href}
          </div>
        </div>
        <div class="flex justify-end gap-2 border-t border-border/70 bg-sidebar px-4 py-2">
          <Button onClick={() => props.href && copy(props.href)} size="sm" variant="ghost">
            {copied() ? 'Copied' : 'Copy link'}
          </Button>
          <Button
            onClick={() => {
              if (props.href) window.open(props.href, '_blank', 'noopener,noreferrer')
              props.onClose()
            }}
            size="sm"
          >
            Open link
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
