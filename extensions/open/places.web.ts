import type { CommandItem } from '@/sdk/solid'

export const PLACES_KEY = 'ext.open.places'

export const commandOf = (href: string) => /^#open-([\w.:@-]+)$/.exec(href)?.[1]

export const placeTitle = (title: string) => title.replace(/…$/, '')

export const places = (commands: readonly CommandItem[]) =>
  commands
    .filter((command) => command.opens === true)
    .map((command) => ({ id: command.id, title: placeTitle(command.title) }))
