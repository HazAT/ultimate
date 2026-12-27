# Claude Code

Claude's models in Pi Roam through the `claude` command installed on the Pi's machine, with that command's own login. The
command only talks to the model: Pi Roam keeps the conversation and runs the tools.

Whoever may write to agents that have this provider uses the login of the `claude` command on this machine.

`ultimate.` in the plugin's name (`ultimate.claude-code`) only says who publishes it.

## Set it up

1. Install the plugin: it comes with Ultimate, and without it with the plugins that [need nothing else](../../README.md#only-some-of-the-plugins).
2. Install [Claude Code](https://code.claude.com/docs) on the machine the Pi runs on, and run `claude auth login` there in a
   terminal.
3. In Pi Roam open the Settings of the place whose sessions should use it, at the top for all of them: **New here**, then
   **Claude Code**. There is no form. A new Pi without any model provider asks for one on its start page instead: choose
   **All model providers**, then **Claude Code**.
4. Choose a model of "Claude Code" in a session.

The provider's Settings show whether the command is logged in and on which plan, how much of the plan's limits is used, and the
command's version, never whose login it is. Admins also see the command's path. After a login or logout choose **Refresh models**
there. Otherwise the command is asked when the Pi starts and every four hours.

The command itself is also one object, `ultimate.claude-code`'s `machine`, that only the owners of the Pi may read: whether it is
there and logged in, and how many models it lists, before any provider exists.

## How it works

- **The command is found as a terminal finds it:** on the `PATH` of your login shell, with its `CLAUDE_CONFIG_DIR`, or the one the Pi
  was started with. Both are read again when the shell's startup files change. A shell that can't be read within 5 seconds leaves the Pi's own `PATH`.
- **Its login stays its own.** The plugin never opens, stores or changes the login. Requests, with the sign-in the command puts
  on them, pass through a relay in the session's process on this machine to Anthropic, because Pi Roam and not Claude Code runs
  the tools: it sends one request per turn and restores Pi Roam's history where the command added to it.
- **Telemetry:** the command's own telemetry is off while it answers, and follows your settings while it lists its models. Set
  `DISABLE_TELEMETRY=1` where the Pi is started to turn it off there too; some models may then be missing.
- **Processes:** each session keeps one `claude` process for up to five minutes, about 85 MB. A turn that calls a tool ends
  it, and the next request starts another. They end with the session's process, however that ends.
- **Files:** the command has no tools of its own here and runs in an empty folder. What it is started with lies in a private
  folder in the system's temp folder and is removed after. The command keeps its usual logs in `~/.claude` and `~/.cache`.
- **A session on another machine** works: its tools run there, the command here.
- **Prompt cache:** Claude Code's entries last an hour, so "Keep cache warm" doesn't apply and isn't offered.

## Usage

Settings show a bar per limit the command reports, such as five hours and the week: the share used, when it resets, and how old
the reading is. Readings come with answers; nothing is sent to get one, so what you use elsewhere shows after the next answer
here. The newest one is kept, also over a restart of the Pi, until the command is found logged out, on another plan or with another
`CLAUDE_CONFIG_DIR`. A login changed to another account on the same plan shows the old reading until the next answer. Everyone who
can see the provider sees its usage.

## Costs

With the login of a Claude subscription, requests count against that plan. With a login for API billing
(`claude auth login --console`) each request is billed. The costs a session shows are list prices, not a bill.

**Usage credits:** when Claude Code reports that an answer was paid from usage credits instead of the plan, the plugin fails that
answer and sends nothing more by itself. That answer is already charged, and your next message can be charged again. To rule it
out, turn usage credits off at claude.ai/settings/usage. To allow it, set `PI_CLAUDE_CODE_ALLOW_USAGE_CREDITS=1` where the Pi is
started.

**Anthropic's terms:** its [help](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) (read on 27 December 2026) says plans are meant for its own apps, Claude Code among them, that other tools,
open source too, should use an API key, and that tools which route other traffic against a plan's limits are prohibited. This plugin sends Pi Roam's requests with the command's login, so it isn't covered by that wording; Anthropic
can count it against usage credits or stop it. A login for API billing is the way its terms name.

Anthropic announced, and then paused, [another way of billing](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
for programs that use the command as this plugin does. That may still come.

The plugin refuses to start the command with `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL` or a Bedrock, Vertex or Foundry
switch set where the Pi was started, and drops `ANTHROPIC_API_KEY`: each would pay another way than you see.

A model newer than Pi Roam's own list shows the limits and prices of the newest model of its family that Pi Roam knows.

## When it doesn't answer

| The session says | Do this |
| --- | --- |
| There is no claude command on the PATH of this machine's login shell | Install it, or put it on the PATH in your shell's startup files |
| Not logged in | `claude auth login` in a terminal on this machine, then **Refresh models** |
| This Pi was started with … | Start the Pi without the variables it names |
| Claude Code billing | Your plan's limit is used up, or usage credits were or would be charged; the text says which |

It depends on how the `claude` command talks to other programs. An update of the command can break that.

## Development

A lab's `claude` is a stand-in for the command (`test/fake-claude.mjs`): no login, no network. `cli/` comes from another project: `cli/README.md`.

## License

MIT ([LICENSE](LICENSE)). Claude's mark (`claude-mark.tsx`) is from [Simple Icons](https://simpleicons.org), CC0 1.0. `cli/` is based on [pi-claude-code](https://github.com/earendil-works/pi-claude-code) by Armin Ronacher and
its contributors, MIT too.
