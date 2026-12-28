/** The farewell in the browser: whether this machine still has to see it, and its dismissal. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** No arguments → true until someone dismissed the farewell on this machine; false on a preview. */
export const ShowAction = actionRef<null, boolean>('farewell', 'show')
/** No arguments → false: record for every project on this machine that the farewell was dismissed. */
export const DismissAction = actionRef<null, boolean>('farewell', 'dismiss')
