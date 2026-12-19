import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { readJson, writeJson } from '../../lib/json-file.ts'
import { acquireLock } from '../../lib/lock.ts'
import type { Appearance, Layout, Mutation, Project, Snapshot } from './types.ts'

export const layoutPath = (userHome: string) => join(userHome, '.ultimate', 'project-sidebar.json')
const defaultLayout = (): Layout => ({
  pinned: false,
  sections: [{ id: 'default', title: '', projects: [] }],
  appearance: {},
})

export function inputObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected an object')
  return value as Record<string, unknown>
}

function text(value: unknown, label: string, limit: number): string {
  if (typeof value !== 'string' || !value.length || value.length > limit || /\p{Cc}/u.test(value))
    throw new Error(`Invalid ${label}`)
  return value
}

function title(value: unknown): string {
  const trimmed = text(value, 'section title', 80).trim()
  if (!trimmed) throw new Error('Section title cannot be empty')
  return trimmed
}

export function projectPath(value: unknown): string {
  if (typeof value !== 'string' || !value.length || value.length > 4096 || value.includes('\0'))
    throw new Error('Invalid project path')
  return value
}

function projectId(value: unknown): string {
  const path = projectPath(value)
  if (!isAbsolute(path)) throw new Error('Expected a canonical project path')
  return path
}

function rasterIcon(value: unknown): string {
  const maxBytes = 64 * 1024
  if (typeof value !== 'string' || value.length > Math.ceil(maxBytes / 3) * 4 + 24)
    throw new Error('Project icon must be a PNG, JPEG or WebP of at most 64 KiB')
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  if (!match || match[0] !== value)
    throw new Error('Project icon must be a PNG, JPEG or WebP data URL')
  const [, format, encoded] = match
  const bytes = Buffer.from(encoded, 'base64')
  const kindMatches =
    format === 'png'
      ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      : format === 'jpeg'
        ? bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
        : bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
          bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  if (!kindMatches || bytes.length > maxBytes || bytes.toString('base64') !== encoded)
    throw new Error('Invalid project icon raster data')
  return value
}

function appearance({ color, icon }: Record<string, unknown>): Appearance {
  if (
    color !== undefined &&
    (typeof color !== 'string' || color.length !== 7 || !/^#[0-9a-f]{6}$/i.test(color))
  )
    throw new Error('Project color must be a #RRGGBB hex value')
  return {
    ...(color !== undefined && { color }),
    ...(icon !== undefined && { icon: rasterIcon(icon) }),
  }
}

export function parseMutation(value: unknown): Mutation {
  const args = inputObject(value)
  const id = (field: unknown) => text(field, 'section ID', 100)
  switch (args.type) {
    case 'pin':
      if (typeof args.pinned !== 'boolean') throw new Error('pinned must be a boolean')
      return { type: 'pin', pinned: args.pinned }
    case 'section-add':
      return { type: 'section-add', title: title(args.title) }
    case 'section-rename':
      return { type: 'section-rename', id: id(args.id), title: title(args.title) }
    case 'section-remove':
      return { type: 'section-remove', id: id(args.id) }
    case 'move':
      return {
        type: 'move',
        project: projectId(args.project),
        section: id(args.section),
        ...(args.before !== undefined && { before: projectId(args.before) }),
      }
    case 'appearance':
      return { type: 'appearance', project: projectId(args.project), ...appearance(args) }
    default:
      throw new Error('Unknown project layout change')
  }
}

export async function readLayout(path: string): Promise<Layout> {
  const value = inputObject(await readJson<unknown>(path, defaultLayout()))
  if (typeof value.pinned !== 'boolean' || !Array.isArray(value.sections))
    throw new Error('Invalid project sidebar layout')
  const ids = new Set<string>()
  const projects = new Set<string>()
  const sections = value.sections.map((entry: unknown, index) => {
    const section = inputObject(entry)
    const id = text(section.id, 'section ID', 100)
    const isDefault = id === 'default'
    if (ids.has(id) || isDefault !== (index === 0) || !Array.isArray(section.projects))
      throw new Error('Invalid project sidebar sections')
    ids.add(id)
    return {
      id,
      title: isDefault ? '' : title(section.title),
      projects: section.projects.map((field: unknown) => {
        const root = projectId(field)
        if (projects.has(root)) throw new Error('Project is listed more than once in the layout')
        projects.add(root)
        return root
      }),
    }
  })
  if (!sections.length) throw new Error('Project sidebar layout is missing its default section')
  return {
    pinned: value.pinned,
    sections,
    appearance: Object.fromEntries(
      Object.entries(inputObject(value.appearance)).map(([id, override]) => [
        projectId(id),
        appearance(inputObject(override)),
      ]),
    ),
  }
}

function addUnplaced(layout: Layout, ids: Iterable<string>) {
  const placed = new Set(layout.sections.flatMap((section) => section.projects))
  for (const id of ids) if (!placed.has(id)) layout.sections[0].projects.push(id)
}

export function snapshot(layout: Layout, known: Project[]): Snapshot {
  const byId = new Map(known.map((project) => [project.id, project]))
  const sections = layout.sections.map((section) => ({
    ...section,
    projects: section.projects.filter((id) => byId.has(id)),
  }))
  const visible = {
    ...layout,
    sections,
    appearance: Object.fromEntries(
      Object.entries(layout.appearance).filter(([id]) => byId.has(id)),
    ),
  }
  addUnplaced(visible, byId.keys())
  return {
    layout: visible,
    projects: sections.flatMap(({ projects }) => projects.map((id) => byId.get(id)!)),
  }
}

function apply(layout: Layout, change: Mutation, known: Set<string>) {
  const section = (id: string) => {
    const found = layout.sections.find((item) => item.id === id)
    if (!found) throw new Error('Project section no longer exists')
    return found
  }
  const requireProject = (id: string) => {
    if (!known.has(id)) throw new Error('Project is not listed on this host')
  }
  switch (change.type) {
    case 'pin':
      layout.pinned = change.pinned
      break
    case 'section-add':
      layout.sections.push({ id: randomUUID(), title: change.title, projects: [] })
      break
    case 'section-rename':
      if (change.id === 'default') throw new Error('The default section cannot be renamed')
      section(change.id).title = change.title
      break
    case 'section-remove': {
      if (change.id === 'default') throw new Error('The default section cannot be removed')
      const removed = section(change.id)
      layout.sections[0].projects.push(...removed.projects)
      layout.sections = layout.sections.filter((item) => item !== removed)
      break
    }
    case 'move': {
      requireProject(change.project)
      const target = section(change.section).projects
      const origin = layout.sections.find(({ projects }) =>
        projects.includes(change.project),
      )!.projects
      if (change.before !== undefined) {
        requireProject(change.before)
        if (!target.includes(change.before))
          throw new Error('The target project is not in that section')
        if (change.before === change.project) break
      }
      origin.splice(origin.indexOf(change.project), 1)
      target.splice(
        change.before === undefined ? target.length : target.indexOf(change.before),
        0,
        change.project,
      )
      break
    }
    case 'appearance': {
      requireProject(change.project)
      const { color, icon } = change
      if (color === undefined && icon === undefined) delete layout.appearance[change.project]
      else layout.appearance[change.project] = { color, icon }
      break
    }
  }
}

export async function changeLayout(
  path: string,
  change: Mutation,
  known: Set<string>,
  signal: AbortSignal,
) {
  await mkdir(dirname(path), { recursive: true })
  const lock = await acquireLock(`${path}.lock`, { pid: process.pid }, 3000)
  try {
    signal.throwIfAborted()
    const layout = await readLayout(path)
    addUnplaced(layout, known)
    apply(layout, change, known)
    await writeJson(path, layout, { mode: 0o600 })
    return layout
  } finally {
    await lock.close()
  }
}
