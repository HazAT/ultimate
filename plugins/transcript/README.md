# Ultimate transcript

How a chat looks: a run as one line that unfolds, a card for each tool call, folded messages between agents, answers and the message box.

## For people

- **Who is speaking** stands above each turn of an agent: a project's @ultimate as its project's row in the sidebar (the project's sign, its name in its colour above the wordmark, two lines high), the Ultimate above all projects by its U and the wordmark, a coordinator by its label, a helper with its role, a specialist by its name, a thread, a side chat by its title with @ultimate's U in grey, or another session by its title, with the sign and colour they have
  in the sidebar. Once per turn, not above each paragraph; it isn't part of what you copy.
- **Above who is speaking**, as a divider across the chat, what changed at that run: another model or thinking level, or the provider's cache missed. It is [`ultimate.context`](../context/README.md)'s.
- **A run is one line.** While the agent works it begins with what the agent does right now ("Reading", "Scripting"), counts what it did so far and shows the step it is on with its newest thoughts. Done, one quiet line stays ("Worked · 3 reads · 1 command · 9 steps · 1m 3s"). A press unfolds the
  steps in the chat.
- **The pictures an agent saw** in a run (a file it read, a screenshot, a board, a video's frames: whatever a tool answered with a picture) stand small under its folded line, done or still at work, the newest as soon as it was read: six, three where
  the chat is narrow, and a key with the number of the rest. A press opens one large, and steps through all of the run's. Opened, the run shows them in their steps instead. They are read only once the line comes near the screen, as small copies.
- **Tool calls** are cards: a line with a sign, words, figures and time, which opens to what the tool was given and gave back. A command shows its programs, an edit its diff, a script its code and calls.
  One that failed has a second line with the start of why: a command's last line, a script's error, else the first line of what the tool or the harness said.
- **A command that runs** counts how long it has run, then how long it may still take: until its `sleep` is over or its `timeout` ends it, else "/ 10m", the tool's limit. In the opened card the step that runs
  now is marked with how long it has run, or how long it may still take; each step that is over shows how long it took, from 100 ms on, also once the command is done. On the machine the Pi runs on, bash itself tells which step runs
  ([`ultimate.crew`](../crew/README.md)). Elsewhere only the words can tell (the `sleep`s, an `echo` or a `cat` into a file between them, and the last step once those are over), and after anything else nothing is marked.
  Without crew the card counts nothing until the command is done.
- **A skill read whole**, by `read` or a lone `cat` of its `SKILL.md`, is a card of its own: the cap, its name, "home" or "project", its size. Open, its path, its description and its text as
  Markdown, with a key to show the file as it is. A part of the file stays a plain read.
- **Under an answer** its buttons and the time show while the mouse is on it or the keyboard is in that row; where nothing hovers, always. What tells a result or is at work stays, as Copy's "copied" and the key that stops reading aloud, and so do its threads.
- **News** (a note, a landing, a test's end) and **messages between agents** are one line that unfolds in place: what happened, whose, the start of the words. What failed has a second line with why. What people write is never folded.
- **A failure is told once**, as the provider's sentence: "The answer failed · Overloaded · tried 4 times". A press shows all that the provider sent. What holds no sentence stands there as it came.
- **A band of light** along the foot of the message box says that the agent of this chat works, also while you type. With reduced motion it stands still.
- **A link to a thing** (a widget, a document, a board) in an answer, a question, a to-do or any other card opens it in a tab beside the chat, as "Showed something" does; pressed again it shows that tab. The chat stays where it was. On a phone the
  thing is a tab of its own beside the chat's. Ctrl, ⌘ or the middle button open its own page in a new browser tab. In the Inbox a link in a question or a to-do opens its chat with the thing beside it.
- **What the chat showed** stands at its top right, where the chat is wide enough beside its column of text: each thing an agent showed beside it (`open`: a widget, a document, a board), once, the newest first, as a small
  live picture of the thing's own view with its name, its kind and when it was shown last. Of several things with one name only the newest stands, as an agent often makes a new one in place of the one before. A press opens it
  beside the chat, as its "Shown" row does. The key above them folds them, for this person on this device in every chat. Where the chat is narrower it is the key alone, which opens the list over the chat; on a phone that
  key stands above the message box of the session's own chat, on the helpers' shelf (`ultimate.subagents`), with its sign and number alone where another key shares it; in other chats at their top. A coordinator's key to its changes stands beside it. A chat that showed nothing has neither, and takes no room.
  Each reader puts away what they no longer want there, with the key on a thing's corner (always there on a touch screen) or its menu (a right click, a long press): it leaves the strip for "Put away N" at its end, which
  unfolds to their names, each to open or bring back. Put away, it is gone from the chat's + too (`ultimate.shell`), until it is brought back. It is the reader's alone, in this session, on every device; the thing, its "Shown" row and the chat stay as they are. Nothing leaves the strip by itself.
- **The share button** stands in the message box, beside the microphone, with who else is here, how many have access and the lock of a Private session. A long name is cut before anything else
  moves. Who may only read has no message box, and finds it above the foot of the chat.
- **The arrow to the chat's end** shows once you scrolled up, at the end of the helpers' shelf, which keeps room for it then, or where that line isn't, at the text's right edge.
- "Interrupted, then went on by itself" is a restart of the Pi; "Stopped" is somebody's stop.

**The run's line and the cards need the patch run-line (`upstream/README.md`) in Pi Roam.** Without it Pi Roam's own line stands there and opens the steps in a pane beside the chat. **Who is speaking needs the patch turn-head (`upstream/README.md`)**; without it nothing
stands there. **A failed call that stands as a line of its own**, as a refused question, is Pi Roam's line: with the patch failed-line it says why, and a press shows its step; without it it says "Failed", and a press finds no run. The rest works without either.

Everyone who may read a chat sees all of this. It shows nothing the reader couldn't get from Pi Roam's own page.

## How it works

It replaces parts of Pi Roam's page (`RunLine`, `SenderLine`), fills one (`TurnHead`, after 1.12 `RunHead`), gives its share button (`SessionHere`) another place, and restyles the rest with CSS. A failure's notice is no such part: our words are put into it on the page (`failures.tsx`), and `../shared/failure.ts` reads the sentence out of what providers send. Everything is drawn from what the page has already; no model is asked for a summary. Only a longer command's plain line comes from one, by [`ultimate.functions`](../functions/README.md). Commands are read with the parser `unbash`; one it
can't read stays as written. The colours come from [`ultimate.shell`](../shell/README.md), and from Pi Roam where that is off. If a part fails, Pi Roam's own shows there.

- **What an agent does right now, elsewhere** (`contract.web.ts`, `LiveWork`): the head of its run's line, its step and its newest thoughts and words (there is no chat beside it, so what it wrote stays), growing with them up to a few lines, for a card or a list. A model may send no thinking text at all (GPT Astra through Codex sent none when tried): then the words it writes between its calls are all it shows. It follows that conversation's feed (`AgentConversation`, public in Pi Roam)
  with the reader's own right, only while it is in sight, and draws at most ten times a second. The caller takes it away once the agent is done. Its counts and time are of all the agent's work since it was last asked, and a very long one (over 500 entries before what the feed begins with) shows no counts.
- **Words that come in change texts, not elements** (`FadingWords`): each element that comes or goes has the browser check the `:has()` rules of the whole page. With an element per word, four agents at once took half of the page's time.
- **Typing changes no element** (`form-value.ts`): Elanor's composer (0.3.3) keeps its text in a hidden, controlled `<textarea>`, whose text child React replaces on each keystroke; the page's `:has()` rules then cost
  about 50 ms a key in a long chat. The facet skips that `defaultValue` write for Elanor's form value once it is on the page; `.value` is written as before. It goes once Elanor renders that textarea uncontrolled;
  if Elanor renames its class, typing is only slow again.
- **What changes out of sight is laid out at once**, a message or a run's step (`changed-rows.ts`). Pi Roam skips messages out of sight, and with a screen reader or the like on, Chromium's tab can crash over one
  that changed while skipped, as when a code block gets its colours. Whoever adds `content-visibility: auto` somewhere has to do the same there, and never switch it on what is in sight: in a zoomed page its text moves by
  part of a pixel each time, which flickers.
- **A sign of another plugin in the message box** goes into the element `data-ultimate-box-signs` with `createPortal`, as reader mode's does: an `IconButton`, `density="default"`,
  `hierarchy="tertiary"`. A session's own box has one, a helper's and a thread's too. On a phone there is room for two beside the microphone.
- **Links to things** (`things-beside.tsx`): a listener on Pi Roam's session frame (`data-coding-session`), mounted with the share button, takes a plain press on a link to `/at/w/…/t/<thing>` or `/w/…/t/<thing>` before the
  page's own and opens the thing with the area's `useSessionSide().open`. Away from a chat the cards' Markdown
  (`../shared/page-markdown.tsx`, `AwayChat`) opens the chat at `~thing/<thing>`, the coding app's address of a view beside it.
- **What the chat showed** (`shown.tsx`, `worker.ts`): the session's worker reads the conversation's entries once from its start and then each new one (`Shown`): the `open` calls that ended well, alone or in a script, whose
  results are kept. What a person put away is a row of theirs in the session's own store (`put-away`, by person and thing), which `Shown` hands each reader as `away`; it goes with the session. The page finds each thing as the reader sees it, as Pi Roam's item card does, and leaves out one they may not see. Each picture is the thing's own view (`HostedView`), drawn only while it is near the
  screen, made small with `zoom` (a transform would have the browser paint a widget's frame only as far as it reaches unscaled) and `inert`: nothing in it takes a press or the focus. It is live: a new version of a widget
  shows there too. On a phone a widget keeps its kind's sign: Chromium paints a frame made small there only in part, with zoom as with a transform. `ChatCorner` (`contract.web.ts`) is the top right of every chat, which `ultimate.subagents` places around Pi Roam's `Transcript`, with the key to a coordinator's changes in it.
- **A chat keeps its place** (`chat-stays.tsx`) as the first tab opens beside it or the last one closes, by any way: Pi Roam's pane layout then moves the chat's pane into another element, which loses its scroll. Each transcript
  in the session's frame is put back before that frame is painted, at its end if it stood there, else with the same message at the same height: what it read at its last scroll event, found again by a `ResizeObserver` once its pane's parent changed.
- **For whoever changes the CSS:** the order of the plugins' style sheets isn't yours to choose. A rule that has to win over another plugin's needs the stronger selector.

## Limits

- What a script's calls answered, and their long arguments, Pi Roam doesn't keep. The card says so.
- A picture of a widget is a frame of it as any other: it counts among the frames its agents' `frames` lists, and a board's picture shows the reader as present. A frame that moves loads again, and its first try is
  refused (a 401 in the console) before it asks for a new address: Pi Roam's way, harmless.
- Pi Roam's own words are changed in English, and in German the message box's: `german-words.ts`.
- A Pi Roam update can break it where it goes by names: message keys, `data-*` attributes, class names of its item cards, and the patches' `RunLine` and `TurnHead` (after 1.12 `RunHead`).

## When it is off

Pi Roam draws its own chat, in Ultimate's colours while `ultimate.shell` is on.
