# Ultimate look

The sidebar, the tabs, the colours and the type of Ultimate in Pi Roam's own page. How a chat looks is [`ultimate.transcript`](../transcript/README.md).

## The sidebar

- **A project is a tree.** Its row is @ultimate's too, the sessions people started there hang right below it, each a line in small type with its mark on the line, newest first (not at the least detail), then its *coordinators* (the agents of branches, `ultimate.branches`), and everybody's helpers (subagents) stand one step further in. At the end, folded, what landed and what was concluded without landing: the same rows, the newest five first. One marked "kept" still has work nobody landed.
- **Only the project you are in is unfolded**, and it stands on top, below Ultimate and what is pinned; the others follow by when somebody last wrote or an agent last answered there, in the sessions you see. When you go to
  another project it unfolds, the one before folds, and everything glides to its new place in the same half second; the sidebar scrolls up, so far that the row you pressed stays in sight. A press in the sidebar counts for nothing
  meanwhile, so a double click can't hit another row. After Back, Forward or a reload, and with reduced motion, everything is in its place at once. On a page of no project the last one stays unfolded.
  The arrow in the place of a project's sign, on a phone the sign itself, unfolds another one or folds the current one, until you go to another project.
  Who doesn't want the order to change turns off "Current project on top" (your settings, Preferences, Appearance; for all your devices): then all stand by name, and the one you press stays where it is.
- **A project's sign** is a small tile in a colour of its own with two letters of its name: those its first two words begin with. The colour is elsewhere only in its name. The one you are in has the stronger sign and the brighter name, and its row is filled as an open row while its @ultimate is open, while another of its rows is a little less. The same sign stands on Home and, on a phone, in the status bar.
  **An icon of your own** takes the letters' place: commit an SVG as `.pi/icon.svg` in the project's repository. It counts as it landed, within half a minute. Its shape shows in the letters' colour, so draw it on a
  transparent ground of 15 x 15, 20,000 bytes at most. Its first colour (`fill`, `stroke` or `color` as `#rrggbb`), unless grey, is the project's own: the tile and the name take its hue in place of the one the page chose. Drawn in two colours or more, it is a whole tile and shows as drawn, the first colour its ground (this repository's own is Ultimate's mark). It may have plain shapes alone (`path`, `rect`, `circle` and the like): with anything else in it, or if it can't be drawn, the letters stay.
  Ultimate draws one for a project it sets up, and another or none when you say so ([how](../branches/docs/project-icon.md)).
- **A project's row is its @ultimate's:** talking to the project is talking to it. The sign and the name in the project's colour, at the end a square for each who works and the number of what @ultimate asks you (folded, of all of it), as under Marks below; below them, while @ultimate has something to say, its state in small grey type, or what it asks instead, and at the end its age, before it the + that starts a session in the open project; the row is then two cells high, on a phone two and a half, and below that how many are stuck and on which machines. While its squares say all (it rests, works or waits for somebody else) there is no second line: the project's age ends the name's line, then the blue dot when @ultimate's answer is new for you, as at the end of every other row; the + stands before the squares, and the row is a cell and a half high, on a phone two. A press on the name opens @ultimate, one on the sign (or the arrow in its place) folds the project. Its ⋯ has @ultimate's items first (Mark as read, Project memory), then the project's, then "Ultimate's settings"; renaming renames the project. A project without an @ultimate is Pi Roam's own row.
- **A coordinator's row** is one line, also once it landed or was concluded: its label, what it does, its age; one from before there were labels has its title there. The title is the hover text, what a screen reader says, the head of its ⋯ menu on a phone, and what one renames. A second line stands there only while there is something to
  say: a question, why it is stuck, a test, the lander's step, another machine.
- **Order in a project:** whoever needs you first, then who is stuck, then who works, then who is idle or waits, then what the lander has. While your pointer, finger or focus is in the sidebar, rows keep their places; 5 seconds
  of rest, or leaving, lets them move.
- **States:**

  | Shown | Means |
  | --- | --- |
  | a number in the colour of whoever asks, with bright words below the row | it waits for you: a question you can answer, a yes to a landing, something to do, a goal that needs you. The question in one line; the Inbox has it whole |
  | a blue dot | a new answer you haven't read, or a note of its agent's; a finished branch has the dot after `landed`, `concluded` or `kept`. While somebody works, tests or lands, the word for that stays. If an agent marked the answer for you, quiet words below the row say why ([`ultimate.unread`](../unread/README.md)) |
  | `stuck`, red | nobody and nothing will move it: its run failed, it could not start, or it stopped and nobody took care of it for 10 minutes. It says why |
  | `asked someone else`, `asked an owner` | a question you can't answer |
  | its square, `testing` | it works or rests, which its square says without a word; a test it started runs in the background, and the command stands there for who may read that chat |
  | `waits for …` | another branch has to land first |
  | `queued`, `landing` | the lander has it |

- **One state at a time.** What you must answer comes first, then what it does, then what is new to read. Each row says it so, @ultimate's, a coordinator's and a session's, on a phone too; a pinned one has no line below, and a folded project counts the same way:

  | Its session | Its state | Below it | At its end |
  | --- | --- | --- | --- |
  | works, and asks you | its square | the question, in one line | the number |
  | rests, asks you, and has news | none | the question, in one line | the number; the blue dot and why it is marked come once you answered |
  | rests, and has news | the blue dot | why it is marked, if it is | its age; @ultimate's and the one above all projects' blue dot after it, as they have no line below to hold it |
  | works, and has news | its square | nothing | no age, a coordinator's minutes at work; the blue dot once it rests |

- **The lander** has a row of its own: `landing` while it lands and how many wait; nothing at rest, as "Landed" below says when it last landed something. Which step of how many (`3/5 checking: …`) stands on the row of the coordinator whose branch it lands. It opens the log of all landings.
- **Helpers** show while they work, and, if they failed, for an hour or until their starter submitted. More than three of one starter, on a phone more than one, fold to a line.
- **[Specialists](../specialists/README.md)** stand below the tree, after what landed and the project's own plugins, each with its sign on a tile, all in one colour. The + starts a chat, a press on the row opens its page. Below it its chats hang on a line from its tile, each a line in small type with its mark on the line:
  the newest five, the one that is open, and every one that needs you, works or has something new. No hairline divides one specialist from the next. The square on the tile says that it works in one of them.
- **Labels and colours:** each branch has two or three words in a colour, the same in the sidebar, on its tab and on cards, also once it landed or was concluded. No two open ones share a colour before all eight are taken; one
  that finished before there were colours is grey. A project's sign has a colour of its own; from the seventh project on they repeat.
- **Squares** at the end of a project's name: who is at work there now, folded or open, one square each, as under Marks below. Agents, @ultimate, coordinators, people's sessions, helpers and threads, and the commands that run while a session's own agents may rest: a test in the background, a branch's setup while it starts, and its landing (checks, setup, push, the command after it). So the project shows as busy as long as anything below it runs, and goes still with the last of them; under the pointer it says which. It counts the
  sessions you see in that project, each by what its own row already says; who rests, waits, or is stuck, and a pinned session are not in it. An automation's look, a script of a few seconds at each turn, is not either: once it finds something, the agent it wakes works. After them the number of what @ultimate asks you; while the project is folded, that for all of it, and a blue dot if an answer in it is marked for you, or @ultimate's at any time; with both, the dot is before the number.
- **One column at the right edge:** ages and the last mark of each row end there, and a blue dot stands below the middle of a one-digit number. What there is for you is always the last, so it stays in its place when agents start or stop. A mark that isn't there takes no room. On a desktop ⋯ takes the last one's place under the pointer, on a phone it stands after them.
- **Another machine:** what works on another one than this Pi's own says so with a small screen and the machine's name: a coordinator, also a finished one, a session, a helper that works elsewhere than its session, and below the
  project's name each machine its open branches and sessions work on now, folded or open. Work on this device says nothing. While a branch waits to start there because the machine does not answer, the screen is struck through and
  words say it. Otherwise nothing is said of whether it can be reached: Pi Roam doesn't know that for sure.
- **The project's own plugins**, those neither Pi Roam's (`pi.`, `earendil.`) nor Ultimate's (`ultimate.`), have their things stand in an area of their own below the tree. Each is a row as the lander's: its own sign on a
  tile tinted in the sign's colour, its name, and below it the line its plugin gives the row, if any. The ◇ in the sidebar's foot changes how much the other things show; these show at every level. At the least they are all that stands below the tree: no Agents, Goals or memory.
  They stand by name until you put them in an order of your own: drag a row to another place, where a line shows it would go; press Alt and ↑ or ↓ on a row that has the focus (keys you can change in your settings, Keyboard shortcuts); or
  take "Move up" and "Move down" in its ⋯ menu, which is the way on a phone. The order is yours alone, one for each project, on all your devices. A new thing comes last; one that goes and comes back, or that you couldn't see for a while, has its place again.
  Dropped into a chat, a dragged row is there what it was before: a mention where its plugin lets its things be mentioned, else its address. Two of your pages that change an order at the same moment: the later one counts, for all projects, as they are one preference (`ultimate.shell.apps-order`).
- **A project linked with it** (`ultimate.crew`, "Linked projects") is a row below those, above its repository: its sign, "works with <project>", "paused" where one way is, and the age of their last message; it opens that @ultimate's chat. Owners end the link with its ✕, after a question. A reader who may not see the other project gets no row.
- **Its repository on GitHub** is the last row of a project that has one there, and opens it in a new tab. It says `owner/name` where that fits whole, else the name alone, and whether it is private or public, if GitHub says so. Under the pointer stands the whole name.
- **Mark as read** stands first in the ⋯ menu of every session's row that has something new for you, a blue dot, and of a project's row for its @ultimate, and nowhere else ([`ultimate.unread`](../unread/README.md)).
- **The top row** is Search and the + beside it, Pi Roam's sheet for a session, a project or another thing, also before there is a project: no "New session" row. "Show me around", Pi Roam's tour of itself, is hidden under a new session's message box (`brand.css`).
- **Project memory** opens from the menu of a project's row. **New session** is the + on its second line, or before its squares where it has none; at the least detail it is in that row's menu instead.
- **Ultimate**, the session above all projects, has one row on top, for owners, with "Ultimate's memory" below it as a project has its Project memory, where the sidebar shows things. One it was shared with gets the same row, tab and name above its answers, without the memory, which only owners read; however the page was opened, a Radius link too.
  Sessions started outside a project, with the + on its row or the one beside Search, hang on a line from its tile above that memory, as a project's below its @ultimate. They are its side chats, for one-off questions beside its long chat, so they and that + show at every detail, each with its ⋯ to archive it; at the least detail its memory doesn't. Its menu opens that memory too, and the Automations at the top of the Pi, which hold its "Compaction nudge" and have no row of their own.
- **Projects**, a heading in the type of a fact, parts the projects from that row where it stands above them.
- **Groups of projects** are each person's own, the same on all their devices, and nobody else sees them. Drag a project onto another to make a group of the two: it comes first among the groups with its name a field, already chosen, to type into (Enter or leaving it saves, Escape keeps "Group"). Drag a project onto a group's row, or onto a project in it, to add it; onto "Projects" to take it out. A group that loses its last project goes. Drag a group's row above or below another to reorder them. What a drop would do shows while dragging: the row it joins framed in Ultimate's colour, a line where a group would go. A double click on a group's name renames it. Projects of no group stand first, under "Projects", then the groups in your order, each with its projects in the order of the rest of the sidebar. A group's row is laid out as a project's, a cell and a half high (on a phone two): its sign the tiles of its first four projects, each with its icon where it has one, with a pointer the caret in its place on a hover; its name; at its end how many it holds where a project says its age, and ⋯ in that place on a hover (on a phone always, after it), with Rename and Remove group, which puts its projects back under "Projects". A press on the row folds it, on this device alone. Folded, the one grey square says somebody works inside, the blue dot that something is new to read, the amber number what waits for you, as folded "Landed" says it; the project you are in stays under its folded group. A phone gets no drag: there, and on a desktop too, "Group…" in a project's ⋯ moves it into a group, out of all, or into a new one, and renames its group.

## Tabs

Over a chat of such a project: @ultimate first, with the project's name (a long one is cut; under the pointer it is whole), then its coordinators, then Pi Roam's own (Files, Changes). A side chat that is open has its tab after the coordinators, with @ultimate's U in grey, and a specialist's chat with the specialist's sign. A coordinator gets its tab by itself, in the background. × closes the tab and stops nothing; it stays closed until you open that coordinator again. Once a branch landed or
was concluded its tab goes; if you were on it, you are at @ultimate, with what you had typed there and not sent.
The + after the tabs is Pi Roam's, but for the things you put away in the chat's Shown strip (`ultimate.transcript`): they are not in its list,
nor do they light its dot. On a desktop that list is a property of the element Pi Roam hands the band, no part of its contract: where that changes, the + lists them again.

**On a phone** the tabs stand in the window's title bar, in one row with ☰ and your initial, on every session that has some. The one shown is always whole in sight, its name cut where it must be, and ⋯ closes it. While a coordinator is shown, @ultimate's tab has the project's name and the square alone. A lost connection, a plugin
that failed or waits to be applied, and other plugins' controls are behind your initial, which then has a sign on it. The project's name stands in the status bar (`ultimate.bar`). A page without tabs keeps its title; the repository's is "Lander", as its row.

## The rest of the page

- **The Pi's address** (`/`) opens what an owner chose under Preferences, This Pi, Start app. "Ultimate" opens the @ultimate you used last on this device, else the first you may open, else Pi Roam's start screen.
  On a Pi that `ultimate.setup` set up it is Ultimate's Home.
- **A page of an app without a sidebar** (Media, Plugins, Home, any plugin's) and a thing's settings have a back key ← at the start of the title bar, before the mark to Home. It goes back as the browser's Back; in a tab opened on that page, with nothing to go back to, Home. On a desktop Escape does the same, unless a field, a dialog, a menu or a video full screen has it. Where the Radius shell or a desktop app draws its own Home, the bar stays as Pi Roam draws it.
- **Our settings pages** (Model families, Functions, Claude Code, both memories) are built of `shared/settings-look.tsx`: a strip that says whose set it is and how much of it differs from the whole Pi's, one line of what the page is for with the rest behind a "?" key, and a table for each group. A row has its sign, who it is with a line in mono, its value (pickers in a hairline box, in aligned columns) and where it is set: grey "as whole Pi", purple "changed here", amber "not set". On a phone a row takes two lines. Pi Roam's "Override here", on a thing's page that comes from above, is a key in Ultimate's colour (`touch.css`).
- **Theme:** your choice in Pi Roam, else the device's. Fonts are Inter and JetBrains Mono.
- **The Inbox** shows each request as a card, and what opens from it without a second frame (`inbox.css`). Each says first which project it comes from, by its sign and name, and who asks there: a coordinator by its label, also once it is finished, @ultimate, a specialist
  by its sign, a session or an automation by its name. The Ultimate above all projects stands there without one. A helper and a side conversation ask as their session. Where both don't fit in a line, the label takes one of its own. Pi Roam's own line stays for what a person or a
  plugin asks, for sessions outside projects, for a person's session that was archived, and where you have no role in the project.
- **The way to the Inbox** in the sidebar's foot has an amber number of what waits for you there; news of automations and an agent's notes are a blue dot. That a branch stopped is in it, as the Inbox asks what to do; in the sidebar's rows that is `stuck` instead, so their numbers can add up to less.
  A goal that waits for you is the other way round. No session's row counts what stands in the Inbox alone. Scrollbars are thin on every page; behind an open sheet none shows.
- **Not available**, where an address leads to what you may not open or what is gone, is ours: its lock and title in one line, then why, and keys out. A finished branch's chat, archived 2 days after it finished ([branches](../branches/README.md#cleanup)), is named
  by its label and title, says whether it landed or was concluded, and opens the chat that started it, mostly @ultimate. Anything else says what it may be (for one who isn't an owner: not shared with them, ask an
  owner) and leads Home. Back stands beside them where there is a page to go back to. Pi Roam draws no app around that page, so the sidebar isn't there; it would need a change of Pi Roam's frame.
- Ultimate's mark, the U on its purple tile as [ultimate.engineer](https://ultimate.engineer) has it, stands for Pi Roam's mark, in the browser's tab too, whose name begins with the project's.
- **Voice mode**, where the plugin `badlogic.voice` is installed ([its repository](https://github.com/badlogic/pi-roam-voice)): its microphone stays an icon, and once voice mode is on it is a key that was taken, framed and lightly filled in its phase's colour, with a square mark in place of the glowing orb (`voice.css`). Listening is the text's colour,
  hearing you green, working and speaking Ultimate's (working pulses), an error red. The download is a line at the microphone's foot, an error's dot a square. Its setup sheet and settings take our look from Pi Roam's tokens by themselves.

## One look

Everything keeps to one measure, and the values are in `look.css`. A new part takes them from there and adds none.

- **The measure:** a cell is 24 px (`--u-cell`), and it isn't drawn. The sidebar is 12 cells wide, its rows are whole cells high (a project's name and a coordinator with nothing more to say one and a half), tabs whole cells wide. In the sidebar marks and the tree's line stand one cell in, text starts two cells in.
- **Gaps in a chat** are three, from letter or edge to letter or edge: what belongs together stands near (8 px: a name and its words, an answer and the row under it), the parts of a turn and the message box 14, turns 20, on a
  touch screen 24. Lines one can press, one after the other, are a cell high, on a touch screen a finger, 44 px. The values stand once, in `transcript/transcript.css` (`--ultimate-gap-…`): a part gives its row no room of its own and takes back what is around its letters; of two rows the larger gap holds.
  In such a line signs share one column and words the next.
- **Text:** 11 px for facts, 13 for the interface, 15 for what one reads and writes, 18 for a title, 12 for code; on a phone 12 and 14 for the first two. They are Pi Roam's own tokens (`ui-tertiary`, `ui-secondary`,
  `prose-primary`, `heading-app-6`, `code-secondary`), so a style sheet names no size of its own; a field on a phone has 16 px, as a browser zooms into a smaller one. Mono is what the system reports: states, times, counts, paths. Sans is what somebody named or wrote. Wide capitals are the wordmark's alone: the name of the one above all projects in the sidebar, Ultimate's name above its messages, the one above all projects' in a line of words too (its name is the wordmark), on the tab of the one above all projects and in the list behind ⋯, on its tile on Home and on the page Agents. The lander's name has the wordmark's wide letters too, in its green and not in capitals: the project's landing line, no agent.
  What an agent wrote shows without Markdown's signs where it has one line (`unmarked` in `shared/first-words.ts`), and drawn as Markdown where it has more.
- **Shapes:** a box has a corner of 4 px (`radius-small`), a mark one of 2. A circle is only a radio button, whose shape says that one can be chosen, and the blue dot of something unread, which everybody knows. Areas are flat, from edge to edge, with a hairline between them.
- **Marks:** a small square is what somebody does now, in the colour of that state. A blue dot is something new to read, and nothing else has its colour. At a project's name each who works has a square, all evenly apart: @ultimate's purple always first and the lander's green always last, faint at rest, between them each coordinator's in its label's colour, in the order they started, keeping their relative order when another rests, then anybody else's in grey, all in one row, for which the name gives way; the specialists' in their own colour in a row of their own below, in the order their chats started, only while one works or waits. Who waits for you grows its square to hold the number, in its own colour, there two squares wide, at the end of its row and on its tab; amber are only the Inbox's number, a folded group's and a goal's that waits for you. No word says "working" or "idle", and no age stands while somebody works: a coordinator's row shows there, in the purple of working, the minutes since its branch started ("started" in its first minute, then "1m", "27m", "1h 5m"), and its hover text when it started. A tile is who works on the project: @ultimate's is its project's sign, the Ultimate above all projects' Ultimate's mark (`shared/mark.tsx`), a coordinator's branch sign in its label's colour, the lander's framed as well, as it is code, its sign a darker green at rest; a specialist's sign; its square stands in the corner. A grey one is a helper's role, the mark in the text's grey a side chat. One full of its colour, without a square, is a project.
  A session a person started beside @ultimate, or beside the Ultimate above all projects, is a side chat: @ultimate's U in grey, a little smaller, as its row has one line. A specialist's chat has its mark on the line from the specialist's tile. A branch is its tile and beside or below it its label, the same in the
  sidebar, on its tab, on cards and above its coordinator's messages; in a line that opens with a sign of its own, as "Started" does, the label alone. The line that opens a message is one cell high: who speaks in 13 px, the role in 11 px mono; a project's @ultimate takes two, as its row does.
  Wherever a project's @ultimate is named (above its messages, its chat's first card, the Inbox, a message to it from another chat, the list of @), it is its project's sign, the project's name in its colour and the wordmark; in a line of words (a fork's line, a handoff's "by", a landing's "Started", who asked and why) its sign and name alone, so that the name reads whole. `branches`' `UltimateName` and `UltimateSign` draw it, and nothing else does.
- **A group of projects** is the one sign of more than one colour: its first four projects' tiles as a tile split into two, three or four, each with its project's icon small where it has one, no letters. It tells a group from a project at a glance, which a square in one colour couldn't.
- **Signs in one column** look equally large: what is drawn counts, not the box around it (`even.tsx` measures it once for each icon, another plugin's too).
- **Touch** (`touch.css`): what does something is a key. It stands 2 px high on an edge of its own colour and goes down when pressed; a choice that is taken stays down. Elanor's filled and framed buttons are keys by
  themselves, an element of ours with `data-ultimate-key`. An icon or a tab only gives way 1 px. No glow, no gradient.
- **Two fingers** don't zoom the page, or it would slide under every finger after; a picture opened full screen zooms. Who needs it to read allows it for themselves, on all their devices:
  your settings, Preferences, Appearance, Zoom with two fingers.
- **Where one is:** a straight line in Ultimate's colour, 1 px over the tab shown, 2 px at the foot of the box one writes in. While its agent works, a light glides there instead. What is left of a limit is hatched (`--u-hatch`).

## Room for a finger

On a phone, rows and headings in the sidebar are at least 44 px high, and ⋯ is at least 48 × 40 px. Helpers are 40 px high with the room below them. Texts are 12 to 14 px there. In the row at the top every button is 44 px high, ☰, @ultimate and your initial at least 40 px wide, + and ⋯ 36. All texts have a contrast of at least 4.5:1 in both themes.

## Who sees what

Every row comes from a list Pi Roam or another plugin gives this reader. A branch shows only to those who may open its session, or, before it has one, the session that started it. Of a Private session, neither the row nor
its helpers are shown or counted to others. A machine's name comes from Pi Roam's list of those this reader may see; for any other, or one that was removed, it says "another machine". A + shows only where you may make something.

## How it works

It replaces Pi Roam's `RailView`, `PaneTabBar`, `SessionStripView`, `CodingScreenTitle`, `TitleBarView` (a phone's in a browser; everywhere else Pi Roam's own is drawn, with the back key before its mark to Home) and `WorkingMark`; the rows are Pi Roam's own, with their menus, renaming, dragging and pinning. Around Pi Roam's `RailFootView`, `RowList` and `RequestSheet` it draws the Inbox's number and who asks. Colours, type and radii are values for Pi Roam's
design tokens (`look.css`). If a part fails, Pi Roam's own shows until the page loads again.

## The installed app

Added to a home screen or installed from Chrome, the page is "Ultimate" with the U, in the one look's colours (`app.ts`). Pi Roam's head names its own manifest, icons and title; a head script points them at ours under
`/x/ultimate.shell/app/` while the page is read, before the browser looks at them. The manifest keeps Pi Roam's id, start and scope, so an app installed before stays the same app. The pictures in `app/` are `mark.svg` drawn
with `rsvg-convert` (192 and 512 px), and `app/full.svg`, the U smaller on a full tile, for the maskable icon (512) and the touch icon (180, without transparency).

## Limits

- The other plugins fill the sidebar: without `ultimate.branches` it has no coordinators and no lander, without `ultimate.crew` a testing session shows as resting, without `ultimate.unread` only questions are counted.
- Two people can see a project in different colours, if they don't see the same projects.
- Tabs, and rows Pi Roam draws (Pinned, projects without @ultimate), don't name a machine. One that is only reached by `ssh` from a command isn't known.
- The page while it loads and the signed-out page stay Pi Roam's.
- An app installed while Pi Roam's name was served keeps it until its person accepts the change: Chrome shows "App update available" in the app's window. A home screen icon on iOS never changes: it is added anew.
- Who asks stands in the Inbox's rows by their props (`inbox-askers.tsx`), which Pi Roam doesn't promise. A request to run a sign-in for an automation names its session, not the automation.
- Voice mode's look goes by `badlogic.voice`'s attributes: `data-voice` with the phase, `data-voice-button`, `data-voice-mute`, `data-phase` on the orb, `data-state` on the download's ring. If one changes there, that part is its own round, glowing orb again.
- A Pi Roam update can break what goes by its names: the model of its sidebar, `data-*` attributes, message keys, the address of a helper's tab, the drawing of its mark. Mostly Pi Roam's own shows then.

## When it is off

Pi Roam's own sidebar, tabs, colours and type are back, and `/` no longer opens @ultimate.
An installed app offers Pi Roam's name and icon again, as an update to accept.
