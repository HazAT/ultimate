# Where extensions live, settings and secrets

Part of the [extension guide](../../extensions/README.md).

Ultimate looks for extension folders in three places. When two have the same folder name, the later place wins and
replaces the whole extension, both facets:

| Source    | Folder                            | For                                                                |
| --------- | --------------------------------- | ------------------------------------------------------------------ |
| `builtin` | `extensions/` in Ultimate's clone | Ultimate's own features, shipped with it                           |
| `user`    | `~/.ultimate/extensions/`         | Your additions, in every project                                   |
| `project` | `<project>/.ultimate/extensions/` | One project's tools and apps, committed with the project; wins all |

A tool name follows the same layering: a project or user extension may override a built-in's tool (a project `bash`
replaces coding-tools'). Two extensions of the same source may not share one: the one that loaded second fails with
a load error such as `web_search is already provided by parallel`, and takes the name on its next reload once the
other is disabled or removed.

Every extension folder is on by default, built-in, user or project: adding the folder is the opt-in. The exception is
the built-ins listed in `defaultOff` (`shared/extension-api.ts`; see [settings](../settings.md)), which need
something of their own and ship off until `extensions.enable` names them or an enabled extension `requires` them. Turn one off
with `{ "extensions": { "disable": ["hello"] } }` in `~/.ultimate/settings.json` (this machine) or
`<project>/.ultimate/settings.json` (this project), and back on with `extensions.enable`. Settings layer defaults →
machine → project; later layers win. Settings changes apply live without a restart; unknown names produce a notice.
A core-tier extension (`export const tier = 'core'` in its `api.ts`, such as conversations, workspaces, subagents,
lineage, messages and sidebar) stays on whatever the settings say, and depends only on other core-tier extensions: an
optional extension plugs into it through a point or an event, never the other way round (lint `core-tier-deps`; see
[Core tier](core-tier.md)).

## Secrets

The `parallel` web tools read their key from `secrets`, and `deepseek-web` reads `DEEPSEEK_API_KEY` from it when set (its DeepSeek provider login stands in otherwise). Secrets are user-global, not project state.

A server facet may export `secrets: { name: string; description: string; url?: string; provider?: string }[]`, or a function of its host returning (a promise of) that list, called at each install; with `reloadOnSettings` it follows the facet's settings (mcp declares its `${NAME}` placeholders this way). Names must match `^[A-Z][A-Z0-9_]*$`, descriptions must be non-empty, and optional URLs must use http(s). `provider` names a model provider whose configured auth stands in for the secret: the setup check stops reporting it missing once that provider has auth (for `openai`, only while it points at OpenAI's own endpoint). Installed declarations appear in `ExtensionInfo.server.secrets` and the Secrets panel; values never appear in extension info. Other server facets read values with `readSecret(userHome, name)` from `lib/secrets.ts`; only the secrets extension writes them.

The `tailscale` built-in, once enabled, exposes Ultimate to your own Tailscale login; only user settings set its allowlist. See [tailscale](../../extensions/tailscale/README.md) for stable project URLs and owner-login admission.

## Projects, agents and skills

The project is the directory Ultimate was started in (`ultimate [dir]`); the Extensions panel lists every extension with its
source; the building-blocks prompt names the clone root. Put a project's app in its `.ultimate/extensions/<name>/`. When the
project is Ultimate itself, that is `.ultimate/extensions/` in the clone, not `extensions/`, which holds the built-ins.

Extensions outside the clone import exactly what built-ins import (`@/sdk/solid`, `@/components/…`,
`@lucide/solid`, any package installed in the clone): Ultimate resolves those from its clone, and Tailwind picks up their
classes. In the clone, `pnpm check` type-checks and lints `extensions/` and `.ultimate/extensions/`. Elsewhere,
`node <clone>/scripts/check-extension.ts [folder…]` type-checks them against the clone (default: the current project's
`.ultimate/extensions/*`; pass a user extension's folder to check it) and writes nothing into the clone or the project.
Never copy an extension into the clone to check it: the running host would load it.

### Ultimate's public modules: `@ultimate/`

Any extension, built-in, user or project, imports Ultimate's shared code by one name, `@ultimate/`, and only these
files: `lib/**` helpers, `shared/extension-api.ts` (`actionRef`, `docRef`), the `ExtensionHost` type from
`server/extensions.ts`, and another extension's contracts (`api.ts`, `refs.ts`, `ui.solid.tsx`). Anything else under
`@ultimate/` fails the type check, `check-extension`, the browser build and the server load with a message listing
these. A preference that shows in its own row of Settings → Extensions, as `mcp` lists its servers there:

```ts
// refs.ts
import { actionRef } from '@ultimate/shared/extension-api.ts'
/** No arguments → whether notes are compact. */
export const ReadPref = actionRef<null, boolean>('notes', 'read')
/** `{ compact }` → saves it and returns it. */
export const SavePref = actionRef<{ compact: boolean }, boolean>('notes', 'save')

// server.ts
import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '@ultimate/lib/actions.ts'
import { readSettings, updateSettings, userSettingsPath } from '@ultimate/lib/settings.ts'
import { ReadPref, SavePref } from './refs.ts'
export const actions = {
  read: implementAction(ReadPref, async (_args, { host }) => {
    const settings = await readSettings(userSettingsPath(host.userHome))
    return settings['notes.compact'] === true
  }),
  save: implementAction(SavePref, async (args, { host }) => {
    const compact = typeof args === 'object' && args !== null && !Array.isArray(args) && args.compact === true
    await updateSettings(userSettingsPath(host.userHome), (settings) => {
      settings['notes.compact'] = compact
    })
    return compact
  }),
}
export default defineExtension({ name: 'notes' })

// web.solid.tsx
import { Show } from 'solid-js'
import { Switch } from '@/components/ui/switch.solid.tsx'
import { ROOT, api, defineWebExtension, provide, useAction } from '@/sdk/solid'
import { ExtensionDetails } from '@ultimate/extensions/manager/ui.solid.tsx'
import { ReadPref, SavePref } from './refs.ts'
function Compact() {
  const { data, refetch } = useAction(ReadPref, null, { conversation: ROOT })
  const save = async (compact: boolean) => {
    await api.action(SavePref, { compact }, { conversationId: ROOT })
    await refetch()
  }
  return (
    <label class="flex min-w-0 items-center gap-2">
      <span class="w-16 shrink-0 text-muted-foreground/60">compact</span>
      <Switch aria-label="Compact notes" checked={data() === true} onCheckedChange={save} />
    </label>
  )
}
function Details(props: { name: string }) {
  return (
    <Show when={props.name === 'notes'}>
      <Compact />
    </Show>
  )
}
export default defineWebExtension({ provides: [provide(ExtensionDetails, Details)] })
```

Limits: the name exists only where Vite or tsc resolve modules (facets, tests, `check-extension`); plain `node` does
not know it, so `scripts/` and `bin/` keep relative imports. It is an API boundary, not a sandbox: an extension runs
in the host process with its file access. In the clone, lint holds `@ultimate/` imports to the same contract rules as
relative ones; elsewhere only the list above is enforced, so keep server code to `api.ts` and browser code to `refs.ts`
and `ui.solid.tsx` yourself, and nothing in `lib/` is a stable API.

Agents live in the same three places
(`agents/`); an enabled extension may also ship an `agents/` folder. Those definitions load as built-ins before
user/project definitions and overlays, and disappear when the extension is disabled. Skills load as [Discovery and settings](../settings.md) describes, later scopes winning by name. A project's `.ultimate/settings.json` may set `defaultSurface` (see
[Surfaces](surfaces.md)).
