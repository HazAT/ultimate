/** Attachments in the browser: the upload actions the composer stores non-image files with. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/**
 * One piece of a file, in order: `{ name, size, offset, data: base64 }`, plus the `id` the first piece returned.
 * Resolves with `{ id }` while pieces remain and with `{ id, path }`, the absolute path on the host, after the last.
 */
export const UploadAction = actionRef<
  { name: string; size: number; offset: number; data: string; id?: string },
  { id: string; path?: string }
>('attachments', 'upload')

/** `{ id }` → deletes an upload that has not finished; a finished one stays. */
export const CancelUploadAction = actionRef<{ id: string }, null>('attachments', 'cancel')
