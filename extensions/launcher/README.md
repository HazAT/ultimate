Launch, wake, stop, and restart Ultimate instances on this machine or a configured remote. Starting or waking a project in the UI opens its @ultimate on Agent.

## Actions

| Action    | Arguments and result                                                                                                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config`  | No arguments; returns the projects directory, driver name, remote opt-in, and machine choices.                                                                                                                        |
| `stopped` | No arguments; lists known projects whose directory still exists and whose instance is stopped, newest first.                                                                                                          |
| `start`   | `{ mode: 'existing', path }`, `{ mode: 'new', name }`, or `{ mode: 'clone', url, name? }`; returns the ready instance's name, canonical root, and URL. An instance that is already up returns `alreadyRunning: true`. |
| `wake`    | `{ root }`; starts a known project without changing its trust decision.                                                                                                                                               |
| `stop`    | `{ root }` or `{ url }`; add `self: true` to stop the responding instance.                                                                                                                                            |
| `restart` | `{ root }` or `{ url }`; swaps the core by default. `hard: true` replaces the supervisor. Hard-restarting the responding instance requires a driver with `restart`.                                                   |

`start` accepts `preTrust` (defaults to true for an existing or new directory, false for a clone) and `prompt` to send to `@ultimate` after readiness. A prompt failure leaves the instance running and returns `promptSent: false` and `promptError`. Clone accepts only HTTPS, SSH, or `git@host:path` URLs. It creates a new folder, using the repository name unless you provide one, and removes that folder if `git clone` or `git init` fails.

The four lifecycle actions accept `machine` from `config`; Launcher forwards to an instance in that machine's user-configured `remotes`. When the destination publishes a Tailscale port, `start` and `wake` return the remote HTTPS URL; without one, their loopback URL is not usable from another machine.

## User settings

In `~/.ultimate/settings.json`:

```json
{
  "launcher": {
    "projectsDir": "~/Projects",
    "allowedRoots": ["~"],
    "allowRemote": false
  }
}
```

- `launcher.projectsDir` is where `new` and `clone` create folders; it defaults to `~/Projects`.
- `launcher.allowedRoots` is where `start` may open an existing directory, defaulting to the home directory. The directory must be strictly inside one of these roots, outside `~/.ultimate`, and cannot be the home directory or the filesystem root.
- `launcher.allowRemote` must be `true` on the **destination** to accept forwarded lifecycle actions. Enable it only on a machine whose admitted callers should be able to manage local instances and prepare project directories.

The default driver launches `bin/ultimate.ts` detached on Linux and macOS and doesn't open a browser. It launches only into the supervisor's default project state directory; use a custom driver for instances started with a custom state directory. Startup details are in the instance home's `supervisor.log`, with early stderr in `launch.err`.

## Custom process managers

A separate extension can implement [`InstanceDriver`](api.ts) to use a process manager. For example, wire an existing manager into its server facet:

```ts
export default function managedInstances(host: ExtensionHost) {
  host.implement(InstanceDriver, {
    name: 'my-manager',
    start: (options) => manager.start(options),
    stop: (options) => manager.stop(options),
    restart: (options) => manager.restart(options),
  })
  return defineExtension({ name: 'managed-instances' })
}
```

Import the token from `extensions/launcher/api.ts` in the Ultimate installation. `start` receives `projectRoot`, `home`, `ultimateRoot`, and optional `port` and `env`. Start an Ultimate supervisor using that state directory; Launcher discovers its loopback port from `ultimate.lock` and waits for the matching project's HTTP stream. `stop` receives `projectRoot`, `home`, and the discovered `pid` and `url` when available. `restart` is optional and receives both sets of options; it must leave the process manager able to finish the restart after the old supervisor exits. Without `restart`, Launcher stops then starts siblings. Disabling the custom provider restores the built-in driver.
