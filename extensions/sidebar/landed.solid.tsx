import { createMemo, For, Show } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { events, formatAgo, keepLast, ROOT, useAction, useEvents } from '@/sdk/solid'
import { CommitCount, useGithubRepo } from '../workspaces/ui.solid.tsx'
import { LandingsAction, SubmissionLanded } from '../workspaces/refs.ts'
import { FeatureTag } from '../conversations/ui.solid.tsx'
import { groupLandings, landingsOf } from './landings.web.ts'
import type { Landing, LandingGroup } from './landings.web.ts'
import { More, Section } from './section.solid.tsx'
import { referenceOnClick } from './reference-click.web.ts'
import { shell, useSidebarState } from './state.solid.tsx'

export function useLandings() {
  const live = useEvents({ events: [SubmissionLanded], limit: 1 })
  const github = useGithubRepo()
  const landed = useAction(
    LandingsAction,
    { limit: 50 },
    { conversation: ROOT, onError: keepLast, on: () => live()?.[0]?.id },
  )
  return createMemo(() => landingsOf(landed.data() ?? [], github()))
}

const FIRST = 5

export function Landed(props: { landings: readonly Landing[]; now: number }) {
  const [all, setAll] = useSidebarState('landedAll', false)
  const groups = createMemo(() => groupLandings(props.landings))
  return (
    <Show when={groups().length > 0}>
      <Section count={groups().length} id="landed" label="Landed">
        <ul class="flex flex-col">
          <For each={all() ? groups() : groups().slice(0, FIRST)} keyed={(group) => group.label}>
            {(group) => <LandedRow group={group()} now={props.now} />}
          </For>
        </ul>
        <Show when={groups().length > FIRST}>
          <More
            all={all()}
            hidden={groups().length - FIRST}
            label="landings"
            onToggle={() => setAll(!all())}
          />
        </Show>
      </Section>
    </Show>
  )
}

function LandedRow(props: { group: LandingGroup; now: number }) {
  const latest = () => props.group.landings[0]
  const commits = createMemo(() =>
    props.group.landings.reduce((sum, landing) => sum + landing.commits, 0),
  )
  const single = () => props.group.landings.length === 1
  const open = () => {
    const landing = latest()
    events.emit('messages:open', { conversation: landing.from, entry: landing.entry })
    shell.switchConversation(landing.from)
  }
  return (
    <li
      class="mx-2 flex h-7 min-w-0 items-center gap-1.5 rounded-md pr-2 pl-2.5 font-mono text-[0.625rem] text-muted-foreground hover:bg-sidebar-accent/50"
      data-landed={latest().sha}
    >
      <Button
        aria-label={`Open landing ${props.group.label} · #${latest().entry}`}
        class="flex min-w-0 flex-1 items-center justify-start gap-1.5 rounded-sm text-left text-[length:inherit] leading-[inherit] font-normal outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={(event) => {
          if (!referenceOnClick(event, `#${latest().from}/${latest().entry}`)) open()
        }}
        size={null}
        title={[
          ...new Set(
            props.group.landings.map(
              (landing) => `${landing.sha.slice(0, 7)} ${landing.title ?? props.group.label}`,
            ),
          ),
          `Open #${latest().from}/${latest().entry}`,
        ].join('\n')}
        variant={null}
      >
        <Show
          when={props.group.feature}
          fallback={
            <span class="truncate font-sans text-[0.7188rem] text-foreground/80">
              {props.group.label}
            </span>
          }
        >
          {(feature) => <FeatureTag class="max-w-full" feature={feature()} />}
        </Show>
        <Show when={!single()}>
          <span class="shrink-0 text-muted-foreground/70">×{props.group.landings.length}</span>
        </Show>
      </Button>
      <CommitCount
        card={latest().entry}
        name={`sidebar landing #${latest().entry}`}
        class="text-muted-foreground/80"
        count={commits()}
        href={single() ? latest().compare : undefined}
      />
      <span
        class="w-6 shrink-0 text-right text-muted-foreground/60"
        title={new Date(latest().at).toLocaleString()}
      >
        {formatAgo(latest().at, props.now)}
      </span>
    </li>
  )
}
