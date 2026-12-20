/** Read aloud in the browser: the action that prepares a message for listening. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** One section of a message, rewritten for listening, with the number of sections the message has. */
export type PreparedSection = { sections: number; spoken: string }

/**
 * `{ text, section, plain? }` → section `section` (from 0) of the Markdown `text`, rewritten for listening, with the
 * number of sections the text has. Cached by the section's text. With `plain` (a local voice) it is only stripped on
 * this machine, never sent to the summary model.
 */
export const PrepareAction = actionRef<
  { text: string; section: number; plain?: boolean },
  PreparedSection
>('read-aloud', 'prepare')
