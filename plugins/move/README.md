# Move

Moves a project to another Pi as a new project there: one move file carries what the project knows, and the other Pi
keeps its chats as a read-only, searchable archive. Live sessions don't move: Pi Roam has no way to start one with
another Pi's entries.

## How a move goes

The two tools are off on every Pi but during a move, so that no agent carries them: the set "Move" is seeded with
`export`, `import` and `manage` off. Only Ultimate above all projects has a tool of it at all times,
`ultimate__move__tools__open`, which an owner's own message lets it use to switch one of them on for all of the Pi. One
export, or one import into a project, switches it off again by itself; one that fails leaves it open to be tried again, and
`on: false` closes it when a move is called off. The server refuses both tools while theirs is off. The switch decides
only whether the tools are there: whoever may change the set (an Editor on the page) can open it too, and still no export
or import runs without an owner's own message.

1. **On the old Pi**, an owner tells Ultimate to open the move (`tool: "export"`), then tells the project's @ultimate to export it. It writes a handoff for the @ultimate that goes on
   there and calls `ultimate__move__tools__export`. The file lands in `~/ultimate-moves/` on This device, for the owner alone.
2. **The owner pushes** the branches the answer names (`unpushed`): the repository travels by git, not in the file.
   **and copies by hand** the files it lists (`copy`): those git ignores in the project's folder, such as a program's data,
   which neither git nor the file carries. Each with its size, largest first, an ignored folder as one line, and their total.
   Left out are folders a build or an install makes again (`node_modules`, `dist`, `build`, `target`, `.venv`, caches: the
   list in `files.ts`), wherever they lie. A file named like a secret (`.env`, a key) is named only, never measured or read.
   Nothing is copied or refused for them. Files that are neither ignored nor committed refuse the export, as other work does.
3. **The owner downloads** the file (open its path, Download), and **uploads** it in the chat of Ultimate above all projects
   on the new Pi, saying where the project goes.
4. **Ultimate there** opens the import, reads it (`ultimate__move__tools__import` without `project`), sets the project up from its remote with
   `set_up_project`, then imports it into that project. The project's @ultimate gets the handoff and goes on.
5. **Once the new project is checked**, a person archives the old one on the old Pi. Nothing archives it by itself.

## What the file carries

| Part | On the new Pi |
| --- | --- |
| Repository settings but the folder: target, checks, setup, push, isolation, preview, after, files | set where they differ; what git or the page refuses is told |
| The project's own Model families and the model new sessions start on | set where the same model is offered by a provider of the same name; else told |
| @ultimate's whole memory | added where its slug isn't there yet, all or none, before anything else is set; one that is there stays, as adopting keeps the one here. @ultimate then writes `moved-from-another-pi` |
| Each specialist's memories and model (its file comes with the repository) | the same |
| Automations and open goals, as defined | in the handoff: @ultimate asks the owner which to make again, as only agents make automations |
| Open questions and to-dos | named in the handoff; they end with the old project |
| Every chat that everybody who may open the project may read: @ultimate's, other sessions', helpers' and threads', finished branches' kept copies | "Old conversations", read-only |
| The remotes and every branch with its commit | the import names those the clone lacks |

- **Pictures:** those of the chats that go, each up to 5 MB and 300 MB in all, as they are: nothing masks a secret in a
  picture, and the export says so. Those over the limits are counted. A finished branch's kept copy has none, and other
  attachments stay behind.
- **Never in it:** sign-ins, keys, the vault, people's or sessions' ids. What looks like a secret
  is masked at export in every text (chats, titles, the handoff, memories, goals, automations) and in chats again at import;
  a Repository command with one stays behind whole and is counted. Patterns find known shapes, not everything.
- **Left out, and counted, never named** (a session's name may be cut from its first message): Private chats, a chat that
  somebody who may open the project may not read, an archived session nobody kept (Pi Roam gives nobody an archived
  session). Their open questions and automations stay behind too. Work that isn't committed: the export refuses until
  each branch committed or concluded it.
- Each tool call cuts a command's arguments and output at 2,000 characters, as `read_chat` does.

## Who may

- **Open, and import:** Ultimate above all projects, in its main conversation, in a run that answers an owner's own typed
  message and nobody else's words. **Export:** a project's @ultimate, the same way, while it is open.
- A card's answer, a passed-on message, an automation
  or another agent's report doesn't count: a move carries every chat of a project.
- **The old conversations:** everyone with a role in the project, at the project; a guest of one session below, or
  somebody given a role on the archive alone, isn't let in to read. Such a grant still shows its one line of counts and dates. An agent reads them only where everybody who reads its chat may open the project, as what it quotes stands there.
  The export says who could read the chats on the old Pi, and the import who reads them here.

## The archive

One SQLite file per archive, `ultimate-archive/<thing>.sqlite` in the Pi's data folder, 0600, made whole or not at all,
and removed with its thing. It is in none of the Pi's stores, so Pi Roam's backup doesn't hold it: the move file does.
Its page lists the conversations, searches what was said (commands too, on request) and reads one around a match, with
its pictures, each asked for once it shows.

## The same file again

Each step finds what it did: settings that are as wanted aren't set again, memories that are there aren't added, the
archive is keyed by the project and the file and made last, and the handoff is placed once. An import cut off before
its archive is made runs again whole; one cut off after it only fills what is missing.

The handoff and everything else that came in the file reach @ultimate between `<from-the-old-pi>` tags, as data. A file that is broken anywhere, cut short
or of a newer version is refused before anything is made.
