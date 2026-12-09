import { Brain } from '@lucide/solid'
import { createMemo, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { cn, prettyName, shortenPath, useSystem } from '@/sdk/solid'
import { MEMORY_SURFACE, useOpenMemory } from '../lineage/ui.solid.tsx'
import type { GithubRepo } from '../workspaces/refs.ts'
import { useProjectRepo } from '../workspaces/ui.solid.tsx'
import { useMemorySummary } from './root.solid.tsx'
import { useSurface } from './state.solid.tsx'
import { ProjectSwatch, RepoLabel } from './ui.solid.tsx'

function Repo(props: { repo: GithubRepo }) {
  return (
    <div class="mx-2 flex min-w-0 pr-2 pl-[24px]">
      <a
        class="group/repo flex min-w-0 items-center gap-1.5 self-start rounded-sm font-mono text-[10px] leading-4 text-muted-foreground/80 outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
        data-project-repo={props.repo.key}
        href={props.repo.url}
        rel="noreferrer"
        target="_blank"
        title={`Open ${props.repo.name} on GitHub`}
      >
        <RepoLabel repo={props.repo} />
        <Show when={props.repo.visibility}>
          {(visibility) => (
            <span class="shrink-0 text-muted-foreground/60 group-hover/repo:text-muted-foreground">
              {visibility()}
            </span>
          )}
        </Show>
      </a>
    </div>
  )
}

export function Project() {
  const system = useSystem()
  const repo = useProjectRepo()
  const heading = createMemo(() => {
    const current = system()
    if (!current) return undefined
    const home = current.machine.home
    const worktree = /\/\.ultimate\/projects\/(.+)-[\da-f]{8}\/worktrees\/(\d+)$/.exec(
      current.project.root,
    )
    const path = worktree ? `#${worktree[2]}` : shortenPath(current.project.root, { home })
    const folder = worktree?.[1] ?? current.project.name
    return {
      folder,
      name: prettyName(folder),
      path: current.persistence.path.startsWith(`${home}/.ultimate/projects/`)
        ? path
        : `preview · ${path}`,
    }
  })
  return (
    <div class="mb-1.5 border-b border-border/70 pt-1.5 pb-2">
      <div
        class="mx-2 flex h-12 min-w-0 items-center gap-2.5 pr-1 pl-2.5"
        title={system()?.project.root}
      >
        <ProjectSwatch class="h-8 w-1 rounded-full" folder={heading()?.folder ?? ''} />
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-[14px] leading-5 font-semibold tracking-tight text-foreground">
            {heading()?.name}
          </span>
          <span class="truncate font-mono text-[10px] leading-4 font-normal text-muted-foreground/70">
            {heading()?.path}
          </span>
        </span>
        <MemoryHint />
      </div>
      <Show when={repo()}>{(found) => <Repo repo={found()} />}</Show>
    </div>
  )
}

function MemoryHint() {
  const openMemory = useOpenMemory()
  const surface = useSurface()
  const shown = () => surface() === MEMORY_SURFACE
  const memory = useMemorySummary()
  return (
    <Button
      aria-current={shown() ? 'page' : undefined}
      aria-label="Open the project memory"
      class={cn(
        'flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 font-mono text-[10px] font-normal text-muted-foreground/60 outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring',
        shown() &&
          'bg-sidebar-accent text-foreground hover:bg-sidebar-accent hover:text-foreground',
      )}
      data-memory-hint="true"
      onClick={() => openMemory()}
      size={null}
      title={`Memory · ${memory().counts}`}
      variant={null}
    >
      <Brain class="size-3" />
      {memory().total || ''}
    </Button>
  )
}
