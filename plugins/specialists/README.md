# Specialists

Agents that use what @ultimate built in a project, each for one kind of work: a designer for the parts your tool prints, a filmmaker for the engine it renders with. Each comes from one file in the repository and has its own
skills, tools and memory, a row in the sidebar, and as many chats as you like.

**@ultimate builds, specialists use.** When one lacks something, it asks @ultimate, which has it built and tells that chat. What is another specialist's work it asks that one for. For @ultimate they are a tool belt: what you ask it for that is one's work, it gives to that one, in a chat you find under its row.

## For people

- **Get one:** tell @ultimate what you would use it for. It becomes a file in the repository and lands like any change. A few seconds later its row stands below what works for @ultimate.
- **Ask one from any chat of the project:** a message that begins with `@` and its name starts a new chat of it with your words, and its answer comes back into the chat you wrote in ([crew](../crew/README.md#writing-to-another-agent-with-)). Elsewhere in a message the name only names it. It needs what starting a chat needs.
- **Start a chat** with the + of its row, for each piece of work one. The newest five show, and every one that needs you or has something new; "more" shows the rest. A chat is a session like any other: rename it, archive it, make it Private.
- **A chat starts with a card:** its sign and name, what it is for, that what it lacks it asks @ultimate for, and what it was given (its system prompt's parts, its tools and skills, the project memory), folded. Its tab has its sign.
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
- **`name`:** what people read, at most 24 characters. Left out, it is the file's name, so a file whose name is longer needs it.
- **`description`:** what it is for, in a line of at most 200 characters without `<` or `>`. The sidebar cuts it after about 25.
- **`sign`:** `star` (left out), `pen`, `film`, `cube`, `game`, `music`, `camera`, `book`, `chart`, `code`, `globe` or `wrench`.
- **`family`:** the model family its new chats start on, `review`, `fast`, `tiny` or `design` ([crew](../crew/README.md#model-families)). Left out, or where none is set, they start as new sessions of the project do. A model an Editor chooses for it on the Agents page ([crew](../crew/README.md#the-agents-page)), or an agent on an owner's word, comes first; the branches its chats start then run on that model too, before the coordinators' row. The file has no `model:`: it goes along with the repository to Pis that may not have that provider.
- **`skills`:** the names of the skills it is told of, of those the project's agents get: the repository's `.pi/skills/` and `.agents/skills/` ([setup](../setup/README.md#skills)). A skill for it alone goes
  there too, named only here; the project's other agents see it listed. Others aren't listed to it. One that isn't found is named to it as missing. Its context's details say which it has.
- **`tools`:** any of `read`, `bash`, `write`, `edit`, and tool groups by the name agents see, such as `mcp__printer` or `pi__canvas__board`, or
  single tools of a group ([below](#single-tools-of-a-group)). It gets none that a session of the project wouldn't have. One that isn't found is named to it as missing.
- **`writes`:** folders from the repository's top, in which `write` and `edit` work and whose files it may commit. Never the whole repository, and none that starts with a dot. Left out: none.
- **The text:** what it does and how, what to read first, what a finished piece looks like. Where people see or wait for its work, how it should look and how they learn that a piece is done, such as a note in their Inbox; without that line it leaves them a note there. Say it where a skill tells its agent to build what is missing: this one asks for it instead.
- **Limits:** the first 20 files by name, 20,000 bytes each. No other fields, each on one line.

A plugin of the project's own can supply one too, the same way ([below](#for-an-app-of-the-project)).

**It counts as it landed last.** A file with a fault says so on its row and its page, and its chats and new ones go on with the last good version. Once the file is gone, chats and memory stay, and no new chat starts; a file of
that name brings it back.

**Every one also has** scripts, the questions to people, its own memory, the project's memory to read, the project's `AGENTS.md`, what was said in its chat before a summary, the way to @ultimate, and the way to the project's other specialists. A tool of a server that connects later
comes with its next request.

### Single tools of a group

Name single tools where a group can do more than the work needs, such as a server that searches the web and also manages keys and bills:

```md
tools: read, mcp__acme__web_search, mcp__acme__web_fetch
```

- **The full name, letter by letter,** as a script calls it after `tools.`. Of a large group `api("mcp__acme")` lists only what follows `mcp__acme__`.
- **It has those alone.** It is told of them, a search for tools shows it no others, and a call of any other is refused. A helper it starts with the whole group sees the others, and is refused them too.
- **A name gives nothing that only starts like it:** `mcp__acme__get` doesn't give `mcp__acme__get__all`. Only where a plugin named a whole group just like another group's tool, that name gives both.
- **It may still read of the others,** in what the server says of itself. Its calls go out with the server's one sign-in: the limit is the session's, the server doesn't know it.
- The group named too gives all of it.

## What a chat is about

A chat can say which one of the project's things it is about: its subject, a name on one line such as `phone-stand`. An app of the project then opens that thing's chats from the thing's own page, or starts one
([below](#for-an-app-of-the-project)). Without such an app nobody needs it, and nothing shows it.

- **The app gives it** when it starts a chat. Until somebody writes there, the chat is called by it.
- **The specialist gives it** in a chat started with the +, or changes it, with its tool `set_subject`. It does so only if its file or a skill says what a subject is here, in the very words the app looks for:
  "A chat's subject is the name of the part's folder in `designs/`, such as `phone-stand`."
- **Who may open the chat may read it, nobody else.** The specialist reads it as a name, never as something it is asked to do.

## What it isn't told

The principles of those who build, what a side conversation is for, the project's helpers, and the skills and tool groups its file doesn't name. `AGENTS.md` and the project's memory are written for builders: it is told to take
from them what helps it use the tool.

## What holds, and what is only asked

| | |
| --- | --- |
| Only the tools its file names | the session refuses others, in threads and to helpers too |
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

## Asking another specialist

Where a project has more than one, each can ask the others with its tool `ask_specialist`: the film specialist asks the picture specialist for a texture, which makes it and answers with the file's path. Its file
needs no line for it. It is told who the others are, by their name and `description`.

- **It goes to that specialist's chat about a subject,** a name such as the piece's folder: the newest one about it that isn't Private and in which everybody behind the question may write, else a new one, called by
  the subject. Its first entry is the question, in the asking agent's name, never as a person's word, with the way back to the chat it came from; that chat's name shows only to who may open it.
- **The answer comes back by itself** into the asking chat, as a card with the way to the other chat, and wakes its agent. So does what came of it otherwise: it failed, was stopped,
  archived or deleted. The asked one works with its own tools, as for a person.
- **It may ask people there something first,** with a card. The asking chat hears of that as news, and the question stays open: once somebody answers that card, the final answer of the run its answer
  starts comes back as the answer, exactly as Pi Roam settled it. If that run shows another card, the same goes on, as many rounds as it takes. Only the card counts: if somebody writes in that chat before
  answering it, the asking chat hears that the result stays there, and nothing more comes. A newer question to the same chat that arrives first takes over: the older one ends without a word. If the asked
  chat became Private meanwhile, or somebody who reads the asking chat may no longer open it, the answer's card says so and its words stay there.
- **Only for a person's own message.** It may ask while its run answers a person's message, their answer to a question or their automation, never for a message of another agent, nor once that answer woke it: two agents never keep each
  other going, and nobody gets work done that no person asked for. A run may ask several. Work @ultimate gave it counts as the message of the person behind it (below), once: the one it asks can't ask on.
- **Never more than those behind it may:** each person whose words the run goes by (as `ultimate.automations` counts them) has to be able to write in the chat it goes to. A new chat needs each of them to be an
  Editor in the project, as starting one by hand does. Somebody who reads the asking chat but couldn't open the asked one, as a guest of that one chat, stops it: else they would read its answer.
- **Who reads it:** everyone who can open the asked chat reads the question, also from a Private chat: the agent is told so. Files go by their path, in the project's folder on the same machine.

The refusal says why, in the asking chat's steps.

## @ultimate gives one work

When you ask @ultimate for something that is a specialist's work, or that its building needs, it gives it to that specialist with its tool `task`, the same way one specialist asks another: in its chat about a subject, a new one in your name where none will do. The chat stands under the
specialist's row like any you started; read along and write in it. Its first entry is @ultimate's text, in @ultimate's name: a person's word only where it quotes them with their name. What came of it comes back into @ultimate's chat by itself and
wakes it, as above: where the specialist asks you something first, its finished work still comes back once you answered its card. The same subject again goes to the same chat, so @ultimate goes on talking to it there.

- **Only while it answers your own message,** your answer to its question or your automation: never for a report or another agent's message. The rules above hold for each person behind it: who may write in the chat, the Editor role for a new one, no Private chat, and nobody who reads @ultimate's chat may be left out of the asked one.
- **The watchdog** treats such a chat as every session of the project: @ultimate hears of it when it hangs.

## Who may do what

By the role in the project; a guest of one chat sees that one alone, and has no page.

| | Viewer | Participant | Editor, Admin |
| --- | --- | --- | --- |
| See them, and the chats one may open | yes | yes | yes |
| Write in a chat, read what they remember | no | yes | yes |
| Start a chat, also from an app, read a text, delete a memory, choose its model on the Agents page | no | no | yes |

## When it is off

No rows, no new chats. **A chat there is becomes an ordinary session** with the tools it had: it isn't told what it is, and `write` and `edit` work everywhere. What was stored stays. Without `ultimate.branches` nobody reads the files
and nothing is committed; without `ultimate.shell` the thing "Specialists" is the way to them.

## For an app of the project

For a plugin in a repository of its own. It builds on [`contract.chats.ts`](contract.chats.ts), which needs nothing else of Ultimate. In its `package.json`, with the commit you tried:

```json
"dependencies": { "ultimate-roam-independent": "git+https://github.com/HazAT/ultimate.git#<full commit id>" }
```

Then `npm install --ignore-scripts`, and commit the lock file. If the plugin runs already, Pi Roam says "needs install" until its server restarts. A folder of the same machine (`file:…`) is refused at the build, as a link leads out of
`node_modules`; `git+file:///<checkout>#<commit>` works. A key on the page of one part, which opens its newest chat or starts one:

```tsx
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useHeld, useLinks } from "@earendil-works/pi-roam/v1/web";
import { SpecialistChats } from "ultimate-roam-independent/specialists/contract.chats";

const READ = ["specialists"] as const;

function ChatKey({ project, part }: { readonly project: WorkspaceId; readonly part: string }) {
	const links = useLinks();
	const hold = useHeld(SpecialistChats, { project }, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held?.plain);
	const designer = held?.data.specialists.find(({ id }) => id === "designer");
	const chat = designer?.chats.find(({ subject }) => subject === part);
	if (!held || !designer || (!chat && !designer.canStart)) return null;
	const go = (workspace: WorkspaceId) => links.open({ kind: "workspace", workspace });
	const press = async () => {
		if (chat) return go(chat.session);
		const made = await action.run((ctx) => held.plain.start({ id: designer.id, subject: part }, ctx));
		if (made.kind === "done") go(made.value.session);
	};
	return (
		<>
			<button disabled={action.pending} onClick={() => void press()} type="button">
				{chat ? "Open its chat" : "Start a chat about it"}
			</button>
			<ErrorLine text={action.error} />
		</>
	);
}
```

- **`specialists`** are the project's, by their files' names. `chats` has those about something that this reader may open, the newest first, archived ones too, and changes by itself. Several can be about one thing.
- **Compare subjects letter by letter,** at most 200 characters, without spaces around them. Take what stays, such as a folder's name, not a title somebody may change.
- **`start`** gives a new chat, or the reader's last one about the same thing while nobody wrote in it. It sends no message: the specialist knows the subject from its first answer on, and the person writes what they want.
- **Hide your key** as above, and nothing fails:

| | What you get |
| --- | --- |
| `ultimate.specialists` is off, not installed, or older than this | the hold never is `ready` |
| the reader has no role in the project, or is a guest of one chat | `specialists` is empty |
| they are Participant or Viewer | `canStart` is false; the chats they may open are there |
| the specialist's file is gone | `canStart` is false; its chats are there |

**What a chat is about, for a worker in it** (a prompt section, a tool), from [`contract.subject.ts`](contract.subject.ts), read only:

```ts
import { ChatSubject } from "ultimate-roam-independent/specialists/contract.subject";

// `session`: the chat the worker runs in. `subject`: a string, or null when nothing is said yet or it is no specialist's chat.
const subject = await chord(async (ctx) => (await ctx.get(ChatSubject, { session })).subject.value, context);
```

Only that session's own workers are let in; any other caller is refused. It changes by itself when the specialist sets another subject. Where `ultimate.specialists` is off or older than this, the call fails: catch it and say nothing.

Don't name `ultimate.specialists` under `requires`: your plugin works without it. For people's pages only: an agent and server code are refused.

**A specialist your plugin supplies,** from [`contract.supply.ts`](contract.supply.ts), in its server code. Each is what a file in `.pi/specialists/` would be: `name` the file's name without `.md`, `text` all that the file would hold, fields and text,
and `project` the project it is for:

```ts
import { defineFacet, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SuppliedSpecialists } from "ultimate-roam-independent/specialists/contract.supply";

export default defineFacet((_host, self) => {
	const project = "…" as WorkspaceId; // the project's id, as your plugin knows it
	self.contribute(SuppliedSpecialists, [{ project, name: "reviewer", text: REVIEWER }]);
});
```

- **It is one as a landed file is:** its row, chats with a subject, its memory, its limits on tools and folders, `SpecialistChats` with `canStart`. Its page says which plugin it comes from, and @ultimate is told so.
- **A landed file of the same name wins;** once it is gone, yours counts again.
- **Once your plugin is off or stops supplying it,** it is as if its file were gone: chats and memory stay, no new chat starts. Supplying it again brings it back.
- **A definition with a fault** says so on its row and its page, as a file's does, and the last good version goes on. So do the file's limits: 20,000 bytes, and 20 that plugins supply to one project.
- **Only in a project with a Repository** (`ultimate.branches`), and looked at when its files are, every few seconds: `writes` are folders from its top. While its files can't be read, nothing changes, as for a file.
- **Who may:** a plugin the Pi's owner installed and turned on, for any project of this Pi, as its server code can do all else there too. What it supplies holds as a landed file's. A second plugin that supplies the same name for the same project,
  or a contribution that isn't as the contract says, is left out and reported on the Plugins page; the first by plugin name keeps the name.

Don't name `ultimate.specialists` under `requires` for this either. Where it is off or older than this, nothing reads what you contribute.

## How it works

`follow.ts` looks every few seconds what landed and what plugins supply (the registry `SuppliedSpecialists`), and keeps each one's last good version. A chat is a session whose row in `chats` says which one it is. A question to another specialist is a job on the server (`asking.ts`) that waits, also across a restart, until Pi Roam's record of that input names the answer that settled it, read on the asked
chat's process (`../shared/answer-of.ts`, which `ultimate.crew` uses for messages people send to other agents). Where that answer showed people a card, the job keeps it, and `reply.ts` finds the card's answer in the chat
and follows Pi Roam's record of it the same way. `worker.ts` filters that session's tools in Durable's own agent document, so the filter outlives a
restart, asks again at each call, and wraps the prompt's sections by their names: if Pi Roam or `ultimate.crew` renames one, its own text is back and nothing breaks.
