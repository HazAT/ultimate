# Ultimate {version}

**This is Ultimate 2, for [Pi Roam](https://pi.dev/roam).** Each project has one long conversation, @ultimate, which keeps the context and does the
work through agents. Version {version} is the release {release} of [HazAT/ultimate](https://github.com/HazAT/ultimate/tree/roam).

**Looking for the Ultimate app, version 1?** It is still here: `npx ultimate@1`. Version 2 is a different program: plugins for Pi Roam, not the app.

## Install

On a Mac or a Linux machine with git:

```sh
npx ultimate
```

It does the same as `curl -fsSL https://raw.githubusercontent.com/HazAT/ultimate/roam-release/ultimate | sh`. Before it changes anything it says what it
installs where: Pi Roam from pi.dev with pi.dev's own installer where it is missing (an installed one is only checked), Ultimate's plugins in
`~/.local/share/ultimate-roam/ultimate`, and our patches of Pi Roam where this release has them for its build. Then it checks both and prints a link that signs you in.

**Know what you allow.** Ultimate's code gets full access to that Pi, and its agent Ultimate becomes the Pi's Admin. Agents run commands as you, without a sandbox.

- `~/.local/share/ultimate-roam/ultimate/ultimate status`: how Pi Roam and Ultimate stand.
- `… update` and `… back`: both to their newest, and back again.
- `… undo` takes Ultimate off; `… undo --all` Pi Roam too, where this command installed it. The Pis' data stays.

## As a plugin source

Where Pi Roam runs from npm (`npm i -g @earendil-works/pi-roam`), it can take the plugins from here: `pi-roam plugin install npm:ultimate`, or Add plugin on
its Plugins page. Its Plugins page then updates them. That way Pi Roam gets none of our patches, and taking the plugins off there leaves Ultimate's Admin rights
in place: the command above is the way we know end to end. Pi Roam from pi.dev's installer has no npm, so it refuses npm sources: use the command there.

## What's new

{news}
