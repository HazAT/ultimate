/** Project sidebar layout and live project actions. */
import { actionRef } from '../../shared/extension-api.ts'
import type { Mutation, Snapshot } from './types.ts'

/** Read the shared project order, appearance and running instances. */
export const ListAction = actionRef<null, Snapshot>('project-sidebar', 'list')

/** Save a user-requested change to the shared rail. */
export const ChangeAction = actionRef<Mutation, Snapshot>('project-sidebar', 'change')
