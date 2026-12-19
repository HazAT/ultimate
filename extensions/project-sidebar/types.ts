export type Appearance = { color?: string; icon?: string }

export type Layout = {
  pinned: boolean
  sections: { id: string; title: string; projects: string[] }[]
  appearance: Record<string, Appearance>
}

export type Project = {
  id: string
  name: string
  url?: string
  current: boolean
  busy?: number
  questions?: number
  repo?: { name: string; url: string; visibility?: 'public' | 'private' | 'internal' }
  tailnetPort?: number
}

export type Snapshot = { layout: Layout; projects: Project[] }

export type Mutation =
  | { type: 'pin'; pinned: boolean }
  | { type: 'section-add'; title: string }
  | { type: 'section-rename'; id: string; title: string }
  | { type: 'section-remove'; id: string }
  | { type: 'move'; project: string; section: string; before?: string }
  | { type: 'appearance'; project: string; color?: string; icon?: string }
