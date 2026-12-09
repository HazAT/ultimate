import { definePoint } from '@/sdk/types.ts'

export const Review = definePoint<string, (() => void) | undefined>('workspaces.review')
