---
name: solid-ui
description: Write or review Solid 2.0 UI in Ultimate (a `*.solid.tsx` file, a UI kit component, a Solid extension facet) with ui-sdk components and behaviors. Use before writing or changing any `.solid.tsx` file or anything under web/src/components/ui.
---

# Solid UI in Ultimate

## Read first

- `node_modules/solid-js/skills/solid-2.0/SKILL.md`: read before writing Solid. Check unfamiliar APIs in
  `node_modules/solid-js/CHEATSHEET.md`.
- `node_modules/@ui-sdk/core/skills/ui-sdk/SKILL.md` and the pages you need from
  `node_modules/@ui-sdk/solid/docs/llms.txt`. These match the installed version.
- A `[CODE]` in a test or dev build: read its section in
  `node_modules/solid-js/skills/reactivity-diagnostics/SKILL.md` and fix the cause.

Start at the [extension guide](../../extensions/README.md#topics). Use the [Solid SDK](../../docs/extensions/sdk.md)
for readers and writes, the [renderer guide](../../docs/extensions/renderers.md) for transcript and composer parts,
[web points](../../docs/extensions/contracts.md#web-points) for providers, and [surfaces](../../docs/extensions/surfaces.md)
for shell layout. Render registered UI through `Contribution`, `Slot` or `Provided` so its scope and error boundary
stay attached. Read a point once per row or list, not once per cell. Keep UI and data in separate points.

## Kit

Look in `web/src/components/ui/` before building a control. For missing behavior, build a kit control with
`definePrimitive` from `@ui-sdk/core`. Use the [theme and spacing guide](../../docs/extensions/styling.md) and target
SDK state attributes such as `data-open:` and `data-pressed:`. The base stylesheet already supplies pointer cursors.

- **Button:** return the `onClick` Promise to show pending. For an unstyled button use `size={null} variant={null}`;
  add `font-normal` and, for prose, `h-auto whitespace-normal text-left` (`inline` for a link).
- **Form:** Enter in an Input and a Textarea's `submitShortcut` press the submit Button. Start the write in its
  `onClick`. Use `autoResize` with CSS `max-h-*`; shortcuts other than Enter or mod+Enter use `onKeyDown`.
- **Selection:** match Tabs tab and panel values. Keep a Toggle's label stable. Accordion and ToggleGroup use an
  array in `bind`. Name a multi-item Accordion and put each trigger in its item's `AccordionHeader`.
- **Collapsible:** the closed panel unmounts unless `keepMounted`. Put secondary buttons beside the trigger,
  including buttons rendered by another component.
- **Toast:** `createToaster()` owns duration, pausing and dismissal. Name close buttons by their toast.
- Start menu and Command writes in the root's `onAction(value, details)`. A Command's `onValueChange` moves the highlight.
- With `filter={false}` on Command, set `autoHighlight={false}` and derive the highlight (current row, else first
  match). Search uses `label` and `keywords`; the agent names an item by its rendered text. Prefer `filter="contains"`
  for long keyword lists. `CommandEmpty` stays mounted and hides through `data-empty`.
- For a Tooltip trigger rendered as `Button`, set `onClick` and `aria-label` on `TooltipTrigger` so it can forward
  the props and close on press. Use `aria-label` on a trigger rendered as a `span`; its text alone won't name it.
- To return focus somewhere other than the dialog opener, pass `DialogContent` a `finalFocus` function that
  resolves a fresh element at close. Capture the target id in an effect on the controlled `open` (a command may
  open it without `onOpenChange(true)`); fall back to the shown conversation. Resolve an uncovered target and
  use its `dataset.conversation` for any write. See `uncoveredComposer()` for composer focus.

## Reads and writes

- Put state that should survive reloads, restarts or another tab in a document or durable UI state. Pass the
  whole tuple to the control: `const digest = useExtensionUiState('digest', false)` then `<Switch bind={digest} />`.
  For an action-backed switch use `bind={[() => state().on, (on) => void toggle(on)]}`.
- Persist the selected row's replacement when it leaves, so a later arrival doesn't take over the pane. Give
  rows a stable sort tie-breaker. Repair stored state in `writingAs('app', …)`; UI state won't resend a refused
  app value until the key changes or the value is written.
- For remote reads use [`useAction`](../../docs/extensions/actions.md), not an async memo. Its `loading()` is the
  shared store's flag, not a Solid `<Loading>` boundary. Read root state with `{ conversation: ROOT }` for an
  action or `useDocOf(() => ROOT, ref)` for a document. Poll only while visible with
  `every: () => (visible() ? ms : undefined)` and refetch when shown. A read with its own deadline or process-specific
  data needs an effect keyed on the connection and generation; don't put a deadline on the shared read.
- Keep writes in the writer scope set by the kit handler. `events.emit` in that scope inherits the writer.
  After an `await`, re-enter the scope for the write:

  ```tsx
  <Button
    onClick={async (_event, { source }) => {
      const next = await prepare()
      writingAs(source, () => setSaved(next))
    }}
  >
    Save
  </Button>
  ```

  In a helper called by the handler, use `writerNow()` before awaiting. For work not initiated by a person or
  agent (such as a timer or URL), use `writingAs('app', …)` so it records no user action. In a kit wrapper, read
  a callback prop into a local before calling it inside `writingAs`.

- Format with the SDK helpers ([reference](../../docs/extensions/sdk.md#reading-and-acting)). Keep one `Intl`
  object when formatting per row. A shared helper can use `lib/` formatters without loading the browser SDK.

## Reactive work

- Use a computed value, not a signal an effect copies into. In an effect's compute phase read each field the
  apply phase needs; `snapshot()` won't track the nested fields. Give apply a block body when calling a setter
  so Solid doesn't interpret the returned value as cleanup.
- For a one-shot fetch the component owns, read the Promise-returning memo under `<Errored>` and
  `<Loading on={key}>`. Read its inputs and register its `AbortController` with `onCleanup` before awaiting.
  If several handlers and effects can end a recording or subscription, use one controller for that lifetime.
- `isPending(() => value())` signals a replacement in flight, not the first load. Use `createDeferred` for a
  widget that must not wait for slower async neighbours. Keep a local busy signal only to lock other controls.
- Use `createOptimistic` + `action` for a control with its own state. Independent rows need independent locks
  and errors: writing the same shared signal from several actions ties their transitions together.
- Use `onSettled` for one-time page work or a Web Animation that needs the element inserted. A ref callback runs
  before insertion. For a capture-phase listener, use `ref={(el) => el.addEventListener('keydown', handler, { capture: true })}`.
- A context with no default throws when unprovided; `undefined` is not a provided value. Use a `null` default
  for optional context.
- An unhandled reactive error stops the page updating. Give fallible UI an `<Errored>` boundary and don't catch
  a reactive read with `try/catch`.

## Lists and transcript

- Own a row by id with `mapArray(ids, (id) => …)` or `<For each={rows()} keyed={(row) => row.id}>` when rows are
  rebuilt. The key function makes both the row and index accessors. For data without ids that must keep its DOM
  (e.g. parsed Markdown), reconcile with `createProjection(fn, seed, { key: null })` and `<For keyed={false}>`.
  When reconciling by position, clone incoming objects that share rows with the current store.
- Give a derived renderer list a memo with `equals` comparing its items, so a registry returning a fresh array
  doesn't remount every transcript row. Memoize a lookup passed to `dynamic()` for the same reason.
- Use `empty-row` when a transcript renderer can return nothing. Use `follow()` for transcript anchoring: a
  scroll event alone can't distinguish browser anchoring from a person scrolling.
- Scope an open-state `group` style to a recursive node's own trigger and read its `aria-expanded`; an open
  ancestor's group attribute matches descendants too.
- For links from tool output or external data, parse the URL and only link `http:` or `https:`. Show other values
  as text. Set untrusted attribute values as properties (`style={{ 'text-align': align }}`), not strings that
  can alter neighboring declarations.

## Agent access

Use visible names and name icon-only controls with `aria-label`. To disambiguate repeated rows and cards, include
what the action is on (`Go back to message #812`), not just the operation. For trees use an unambiguous path such
as `doc["a.b"]`, not `doc.a.b`. Exact names win (accents and case are ignored); otherwise the bridge matches whole
words. Use the whole label when acting.

- `data-agent-confirm="what it does"` asks for a person; `data-agent-secret` marks a fillable field whose value
  agents can't read; `data-agent-hidden` hides a region from agents, not people. See the installed Solid SDK's
  `docs/agents.md#permissions` for primitives and the permission API.
- A closed popover hides its controls from the bridge; open it with `setOpen(true)`. Menu and dialog agents can
  `press` with an inner action's text; a destructive menu item requires confirmation before pressing.
- A `DropdownMenuLabel` needs a `DropdownMenuGroup` or `DropdownMenuRadioGroup` around it, also inside a fragment or
  conditional; lint catches only the direct case.
- A row action revealed only on hover or focus belongs off the resting snapshot. Test focusing the row and then
  opening its action; don't make the trigger always visible for agents.

## Tests and preview

- Use `*.test.solid.tsx` in the `solid-dom` project. Mount with `renderSolid` from `test/web/solid-dom-setup.ts`.
  Test the extension's action and arguments, attribution, confirm gate or state change; don't retest the kit.
- `flush()` from Solid applies reactive updates; `await settle()` from `@ui-sdk/core/testing` waits for deferred
  SDK work. Under fake timers advance timers while `agent.act` runs; import modules that read mocked browser
  globals before enabling fake timers.
- Mock `web/src/sdk/client.ts` with `createStore` on `FakeSource` and `fakeSubscriptions` from
  `test/web/fake-source.ts`. Mount the document reader before sending `doc`/`docOps` to its subscription,
  including root documents. Supply `registry: createRegistry()` for `useCommands` or
  `reads: createReads(api, store)` for `useAction`. Seed shared reads per case; for a restart send a changed system event.
- Use one `createAgent()` from `@ui-sdk/solid/agent` per test file. Find the live entry (`!entry.offPage`) by
  label, subscribe before acting by ref, and assert `ok`, the DOM, the request's source and events as relevant.
  A refused step is in `error.message`; `steps` holds only completed steps. The `values` keys are `"<ref> <label>"`.
- In jsdom type with `setRangeText` and an `input` event, not `.value = …`. For keyboard focus on a Tooltip,
  dispatch Tab before `.focus()`. Stub `matchMedia` for navigation. Use a real browser for modal Tab wrapping,
  inertness and Enter submitting a form.
- Use `verify-ui` for the running page. Exercise the whole page to check names across extensions. The browser
  tool attributes even its clicks and keys to the agent; use jsdom or a person's click to verify person attribution.
- For conversation switching, use `measure-switch` to compare interleaved runs with the parent. For a possible
  entry bundle increase, compare gzip sizes of the scripts and styles linked from each preview's HTML.
