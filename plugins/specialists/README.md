# Specialists

Agents that use what @ultimate built in a project, each for one kind of work: a designer for the parts your tool prints, a filmmaker for the engine it renders with. Each comes from one file in the repository and has its own
skills, tools and memory, a row in the sidebar, and as many chats as you like.

**@ultimate builds, specialists use.** When one lacks something, it asks @ultimate, which has it built and tells that chat.

## For people

- **Get one:** tell @ultimate what you would use it for. It becomes a file in the repository and lands like any change. A few seconds later its row stands below what works for @ultimate.
- **Start a chat** with the + of its row, for each piece of work one. The newest five show, and every one that needs you or has something new; "more" shows the rest. A chat is a session like any other: rename it, archive it, make it Private.
- **"Ask @ultimate to build"**, below its message box, has it say what is missing. It also does that by itself. @ultimate builds what it asks for **without asking you first** and says so in a line in its own chat. A rule of
  the project still holds, such as that a visible change needs your yes before it lands.
- **Its page**, a press on its row: what it has, its text, and what it remembers, where Editors can delete a memory.
- **Change one** by telling @ultimate. Its chats follow the new version from their next answer on.

## The file

`.pi/specialists/designer.md`:

```md
---
name: Designer
description: 3D-printed parts
sign: pen
family: design
skills: print-parts, slice
tools: read, bash, write, edit, mcp__printer
writes: designs
---
You design parts that print well without supports. Each part has a folder of its own in `designs/`, with a README:
what it is for, its measures, what was tried. Read `designs/hardware.md` first.
```

- **The file's name is what it is known by for good:** small letters, digits and dashes, a letter first, at most 40. Its chats and its memory belong to that name, so change `name`, not the file's.
- **`name`:** what people read, at most 24 characters. Left out, it is the file's name.
- **`description`:** what it is for, in a line of at most 200 characters without `<` or `>`. The sidebar cuts it after about 25.
- **`sign`:** `star` (left out), `pen`, `film`, `cube`, `game`, `music`, `camera`, `book`, `chart`, `code`, `globe` or `wrench`.
- **`family`:** the model family its new chats start on, `review`, `fast`, `tiny` or `design` ([crew](../crew/README.md#model-families)). Left out, or where none is set, they start as new sessions of the project do.
- **`skills`:** the names of the skills it is told of. Others aren't listed to it. One that isn't found is named to it as missing.
- **`tools`:** any of `read`, `bash`, `write`, `edit`, and tool groups by the name agents see, such as `mcp__printer` or `pi__canvas__board`: all of a group or none. It gets none that a session of the project wouldn't have.
- **`writes`:** folders from the repository's top, in which `write` and `edit` work and whose files it may commit. Never the whole repository, and none that starts with a dot. Left out: none.
- **The text:** what it does and how, what to read first, what a finished piece looks like. Say it where a skill tells its agent to build what is missing: this one asks for it instead.
- **Limits:** the first 20 files by name, 20,000 bytes each. No other fields, each on one line.

**It counts as it landed last.** A file with a fault says so on its row and its page, and its chats and new ones go on with the last good version. Once the file is gone, chats and memory stay, and no new chat starts; a file of
that name brings it back.

**Every one also has** scripts, the questions to people, its own memory, the project's memory to read, the project's `AGENTS.md`, what was said in its chat before a summary, and the way to @ultimate. A tool of a server that connects later
comes with its next request.

## What it isn't told

The principles of those who build, what a side conversation is for, the project's helpers, and the skills and tool groups its file doesn't name. `AGENTS.md` and the project's memory are written for builders: it is told to take
from them what helps it use the tool.

## What holds, and what is only asked

| | |
| --- | --- |
| Only the tools its file names | the server and the session refuse others, in threads and to helpers too |
| `write` and `edit` only in its folders | refused elsewhere, also through a link |
| Other files, by `bash` | **only asked.** With `bash` it can change and read whatever your user can, as every agent with a shell |
| That it asks @ultimate instead of building | only asked |
| That it passes on no wish it only read in a page or a file | only asked, and @ultimate is told to look out for it |

**Whoever can land a change decides what a specialist is told and may do,** as with `AGENTS.md`. Who may write in its chat has it work for them.

## Its files

It works in the project's own folder, not in a worktree, and commits its files itself, on the branch the project lands on. **No check runs over that commit.** It isn't pushed: the next landing takes it along, after its checks ran over all of
it. So a file of its that fails a check stops the next landing, until it is mended.

- **Only files it names one by one, in its folders, up to 50 MB each,** and only those its own tools made or changed last: what changes in its folders while one of them runs counts as its. A file somebody else changed later is
  refused, and so is one that is staged. What others changed or staged stays as it is.
- If you change a file in its folder while one of its commands runs, that can count as its own.
- **A landing under way** starts its checks again when such a commit comes first.
- It commits only while that branch is checked out in the project's folder.
- What isn't committed there holds up only landings that touch the same files.

## Its memory

One for each, for all its chats: what it learned about the work and how people like it. The rules are those of the [project's memory](../agent/README.md#the-memory). Only its own chats write it. @ultimate reads it. **Everybody from Participant up can read it,
also what it learned in a Private chat.** Where something was learned is shown only to who may open that chat. A chat starts from the lines as they were then, and can look at today's.

Deleting the project's thing "Specialists" deletes what all of them remember.

## Asking @ultimate

What it asks arrives in @ultimate's chat in the agent's own name, never as a person's word: it opens nothing that needs somebody's own words. Everyone who can open @ultimate's chat reads it; the chat's name shows only to who may open that one. When it is
built, @ultimate writes to the chat, which wakes it. That @ultimate remembers to is asked, not enforced.

## Who may do what

By the role in the project; a guest of one chat sees that one alone, and has no page.

| | Viewer | Participant | Editor, Admin |
| --- | --- | --- | --- |
| See them, and the chats one may open | yes | yes | yes |
| Write in a chat, read what they remember | no | yes | yes |
| Start a chat, read a text, delete a memory | no | no | yes |

## When it is off

No rows, no new chats. **A chat there is becomes an ordinary session** with the tools it had: it isn't told what it is, and `write` and `edit` work everywhere. What was stored stays. Without `ultimate.branches` nobody reads the files
and nothing is committed; without `ultimate.shell` the thing "Specialists" is the way to them.

## How it works

`follow.ts` looks every few seconds what landed and keeps each file's last good version. A chat is a session whose row in `chats` says which one it is. `worker.ts` filters that session's tools in Durable's own agent document, so the filter outlives a
restart, asks again at each call, and wraps the prompt's sections by their names: if Pi Roam or `ultimate.crew` renames one, its own text is back and nothing breaks.
