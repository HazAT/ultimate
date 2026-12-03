# Events

Part of the [extension guide](../../extensions/README.md). The server has durable events; the browser has an
ephemeral bus and the readiness events.

## Durable events

For "this happened" that other extensions act on or people read later, use a durable event. Define its token once
with `defineEvent<Data>('<extension>.<event>', { version? })` from `shared/events.ts` in the emitter's `refs.ts`, so
the browser can use it too, and re-export it from `api.ts` (for server code) and `ui.solid.tsx` (for other extensions'
browser code). The names an extension's `api.ts` and `refs.ts` define are listed in its `ExtensionInfo.events`, so a
wait on any other name fails at once. `{ fails: '<event>' }` marks an event that rules another one out
(`workspaces.landing-failed` fails `workspaces.landed`): a wait on that one ends with it. Then:

- `host.emit(tx, Event, data)` appends it inside your commit, so it exists exactly when your state change does.
- `host.react(name, [Event, …], (tx, event) => …)` runs the handler once per event, oldest first: those emitted before
  it started, then each new one, serially per name (`<extension>/<name>`). The cursor advances in the handler's
  transaction, so writes through `tx` happen exactly once across crashes, reloads and failures; side effects outside
  `tx` (files, processes, network) are at least once. A throw rolls back the handler and the cursor and records the
  failure. A timer retries from the same cursor after 1 s, doubling the delay up to 30 s on repeated failures.
  Pending events are also retried when the harness opens. Reactors stop with their facet; a reloaded facet
  registering the same name continues from the cursor. Pass
  `{ from: 'now' }` as a fourth argument when past events must not be handled: a reactor without a cursor then starts
  after the newest event instead of replaying the log. `{ from: { cursorOf: '<extension>/<name>' } }` starts it where
  that reactor's cursor is, and after the newest event when that one has none. Hand over by retiring the old name, so
  nothing advances its cursor after the handover: `automations/triggers` and the `automations` reactors of health,
  update and cloud all start from the retired `automations/events`, so an event it had not handled yet still fires.
- `host.eventLog.recent({ events?, since?, before?, order?, limit })` reads the newest first (oldest first with
  `order: 'ascending'`) as plain copies, `since` and `before` exclusive event ids; `host.eventLog.reactors()`
  shows each reactor's cursor, lag and last failure. In the browser, `useEvents({ events?, limit })` from `@/sdk/solid` streams
  the root's feed of the latest 100 events.

Each distinct `host.notice` message of a facet, and each distinct notice of the core (extension `core`), is recorded as an
`ultimate.notice` event once storage is open; the Activity panel shows them under problems.
Keep events few and small: they are history.

The events today: `lineage.branched` and `lineage.rooted` (lineage has conversations mark the intent title as
generated), `workspaces.landed` (lineage notes the submitter's tree root), `conversations.concluded` (coding-tools stops the
concluded tree's background processes) and `models.login-changed` (health resets
the provider's record). Recorded for the history and
the system stream: `ultimate.started` (storage opened: generation, build), `subagents.started` (a subagent,
automation run, new standing agent or branch configured: agent, model, thinking, parent), `board.sent` (a message
posted: ids, `reply`, `steer`, never the text), `workspaces.check` (each lander check run: command, result, ms),
`conversations.compacted`, `health.changed` (a provider's state flipped), `cloud.backup` (started, done or failed),
`coding-tools.committed` (a commit made through bash: full sha, repo, worktree, branch). The last four follow state
outside the caller's commit (Pi's compaction, the machine's health file, an upload, a git repository), so each commits on
its own right after it. For debugging what the user did: `user.input` (a typed prompt, steer or follow-up, an
answer or dismissal, a review: its conversation, entry or message and length, never the text) and
`ui.navigated` (the surface or Agent's conversation changed, reported by the browser after a second and deduped) and
`ui.changed` (core, `ChangedEvent` in `shared/events.ts`: stored UI state changed, in the commit that wrote it: a
`/api/ui` key set or deleted, except `shell.*`, or an action's own write through `ctx.uiChanged(tx, …)`; with `key`,
`value`, `previous` (a boolean, number or null as is, anything else as `"[value]"`) and `source` (`agent` or `person`,
every write from a page an agent opened being the agent's); an unchanged value and the app's own writes record nothing; opening, closing,
hover and focus are never stored, so never recorded; the System surface's UI changes tab, `extensions/ui`),
each with the browser's `device` label (kind, browser and OS, such as `phone chrome on android`), its time `zone` (the page's `x-ultimate-zone` header, an IANA name, dropped when invalid) and, through Tailscale Serve, the `login` and the client's tailnet `address`
(`100.64.0.0/10` or `fd7a:115c:a1e0::/48`, for example `100.64.0.2`; any other forwarded address is dropped). UI
action calls get the same `Device` as `ctx.device`, without the `login` when the page marks the call as an agent's or the app's, and `ctx.uiChanged(tx, …)` records a change with who made the
call: `agent` for an agent's call on the server, or the page's `x-ultimate-source` header (`agent` while the page's
agent bridge runs an `act`, `app` inside `writingAs('app', …)`, else `person`, or `agent` on a page an agent
opened). A `/api/ui` op's own `who` overrides the header, so one page-exit request carries several writers. The page's claim is an attribution label, not a
permission. Who wrote an input stays with it, as a
`Writer` (`device`, `zone`, and `login` through Tailscale Serve) in its data: a prompt, steer or follow-up typed in the
composer is placed as a `pi.user` entry with it (plus `typed`, the text as typed, when a `/skill:` command was expanded), an answer from a card as a `board.message` input and a dismissal as a
`board.message` note, a review as `review.comments`, a side-chat turn as `side-chat.turn` and a handoff as
`side-chat.handoff` (its side chat's latest turn's writer). Loopback input carries `device` and `zone` without a login.
Input from agents (also an agent driving the page, `x-ultimate-source: agent`), the app, automations, other projects
and ACP carries none, and no entry stores the address. Action handlers get it as `ctx.writer`, set only for a person's
call. The `sender` extension names it to the model. The login is attribution, not proof: it is what Serve vouched for, and a process with local
access to the machine is inside that trust boundary. The fields are optional and open: any server extension that submits a user
message on someone's behalf, such as a bridge from a chat app or a phone, may set `entry: {kind: 'pi.user', data:
{device, login, zone}}`, and readers treat it the same whoever wrote it; a browser cannot set the login (typed input
takes it only from Serve, and a review ignores a `login` argument). `sender` reads writers in a `beforeRequest` hook over
the live context, not `beforeInput`, which runs only for a new run's first input and misses follow-ups placed with it,
mid-run steers and notes. A typed input and a review commit
right after Pi admits them, which has no hook for queued inputs; answers commit with their reply. Something the user must see
exactly once and that feeds the result the owner reports, like the lander waking a landed branch's starter, stays a
call, idempotent by request id; when it calls up the layering, it goes through an
[extension point](contracts.md#services-in-apits).
`onCommit(host.harness(), …)` (`lib/commits.ts`, over Pi Durable's `Session.observeCommits`) remains for watching Pi's
own records (entries, tasks, submissions, conversation records, usage and live documents), which are no domain events.
Do not invent an event only to replace one.

## Browser events

The browser
has an ephemeral `events` bus from `@/sdk/solid`: it queues and replays nothing, catches and logs handler errors with the
channel while other handlers continue, and `on(channel, handler)` returns an unsubscribe; clean it up when its owner
is removed.

Name channels `<extension>:<event>`; `ultimate:*` is reserved for the core. Keep durable state in documents, not on the
bus. In a web component, use
`useEvent(channel, handler)` to subscribe for its mount and always call the latest handler:

```tsx
import { Show } from 'solid-js'
import { events, useEvent, useReady } from '@/sdk/solid'

function Receiver() {
  useEvent('hello:selected', (data) => console.log(data))
  const ready = useReady()
  return (
    <span>
      {ready().ready ? 'Ready' : 'Loading'} {ready().failed.join(', ')}
      <Show when={ready().timedOut}>Still loading: {ready().pending.join(', ')}</Show>
    </span>
  )
}
// From another facet:
events.emit('hello:selected', { name: 'example' })
```

The registry emits `ultimate:extension-loaded { name }` or `ultimate:extension-failed { name, error }` as each
facet settles. `ultimate:ready { failed, pending, timedOut }` fires once per page load when
the current loader generation has settled (loaded or failed) and the first system snapshot has arrived, or after
an 8 s deadline from the first loader map. Superseded imports do not determine readiness. `useReady()` returns
`{ ready, timedOut, failed, pending }`, even for a subscriber mounted after the event. `ready` and `timedOut` stay
sticky for the page; `failed` names current load failures and `pending` names current unsettled imports.
The deadline reveals even without a system snapshot; `timedOut` distinguishes that reveal from normal readiness.
Facets import in parallel and their contributions render as soon as they install, except the app itself: the shell
shows the surface and starts its shortcuts only once ready. In particular, root overlays can render while another
facet is still loading; they need not wait for ready.
A reload of a rendered page (a core restart, a switch to a new web bundle, F5) paints the previous page's view from
`sessionStorage` before any module loads and fades it out once the app has rendered and settled
(`web/src/sdk/resume.ts`); `covered()` from `@/sdk/solid` is true while that picture still covers the page, so a loading overlay can stay away.
Before it fades, the page gets back the transcript's reading position, the text of named fields, the focused field
with its caret and the keys typed while the picture showed (`web/src/sdk/resume-place.ts`). A text field opts in with
`data-resume="<key>"` (every `PromptBox` is named by its draft); a field the new page already filled keeps its text,
and typed keys are dropped when the focused field did not come back unchanged. The transcript comes back at its top
row when that row is among the entries the new page loads first; otherwise it follows the end.
