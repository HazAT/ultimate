# Goals

What a project's @ultimate works toward: one goal at a time, with criteria, the decisions on the way and a report at the end. A watchdog keeps every open goal moving. *Hands-off*,
@ultimate decides everything of the goal in your place until it is finished.

## For people

- **Start one** by writing to @ultimate ("make this a goal: …", "do this hands-off while I'm away"), or by pressing Start in the project's **Goals** or on a goal @ultimate
  proposes. Its words don't change afterwards: end it and start another.
- **Hands-off** is a switch at the start, and beside the goal's line above @ultimate's message box; or tell @ultimate ("go on without me", "I'm off to bed, decide yourself"). @ultimate then
  decides everything of the goal in your place until it is finished: your standing rules of who approves what don't hold for it. It asks you nothing (its questions to you are refused),
  records what it picked with its reason, and doesn't pause: it finishes. Switched off or ended, people decide again.
- **Other chats' cards for you**, alone or beside others, go to your Inbox as always, and @ultimate is told of each at once. It answers in your place, a yes to a change you would see included,
  after looking at its pictures and preview. The card then says "@ultimate answered for you, who is hands-off", the chat that asked hears it as the answer for everybody it asked, and the
  goal's decisions record it with @ultimate's reason. You can still answer first yourself. A card from a Private chat, or from one whose readers differ from @ultimate's, still waits for
  you: its words may not stand in @ultimate's chat.
- **Landings:** if you are an owner, switching hands-off on yourself is your yes, in advance, to the landings of the goal's branches: those @ultimate started since the goal began, in a run
  of nobody's words but yours (not one a guest asked for, or an automation). It is given as each of them submits, before any card goes out, and counts as your yes on the card for that
  submission; switched on later, it covers the next submission. Without it a landing waits for an owner's yes while people who are no owners have a role in the Pi.
- **What only you can do yourself** (a sign-in or a secret typed at a hidden prompt, a command only your account can run, as `npm publish` under your login) comes to your Inbox as a to-do.
  @ultimate goes on with everything else, and its report names those first. A goal isn't finished as met while one waits.
- **The watchdog** looks at every open goal every 10 minutes, also while it waits, and wakes @ultimate only with what holds it up, each thing once: a branch stopped, refused or at rest
  for 30 minutes, nothing at work for 30 minutes while criteria are open, or, hands-off, a card for you waiting 30 minutes. Without hands-off, what waits for people (a card for 30 minutes, a
  goal that waits) reaches whoever started the goal as a line in their Inbox, at most once an hour.
- **The goal's page** shows its criteria (open, met, or blocked after three failed tries), the decisions with their reasons and, at the end, a report. The page has the newest 50 goals.
- **Above @ultimate's message box** a line shows how far it is. It turns amber and says why when the goal needs you.

## Who may do what

By the role at @ultimate's session:

| | Viewer | Participant | Editor, Admin |
| --- | --- | --- | --- |
| See the goals | yes | yes | yes |
| Start one, also hands-off | no | yes | yes |
| End one, turn hands-off on or off | no | those they started or are hands-off for | all |

- **Only a signed-in person starts a goal, turns hands-off on or off, or ends one unfinished.** @ultimate can start one, or switch hands-off, only for the person whose typed message it answers, or whose words another session passed on, and only if nobody else's words
  are in that run: no automation, report, other session's message, answer to a question, or press. Else it proposes one. Hands-off is always for whoever switched it on.
- **@ultimate alone** sets criteria, records decisions, pauses (not while hands-off) and finishes. It marks a criterion met with how it checked it, which the decisions show. It can finish a goal as met only once every
  criterion is, and while nothing of the goal's chats waits for people.
- **Hands-off gives @ultimate your answers, not your sign-in.** It answers cards that ask you, from sessions of its own project, while hands-off lasts. Its answer reaches
  that chat from Questions, not in your name. Your yes to landings it borrows only as above: for that goal's branches, while you are an owner.
- **If you may no longer write there,** hands-off ends, and @ultimate is told.

**What can't be checked:** that a criterion is really met, that a decision is one you would have made, and that your message asked for a goal. Text that somebody else wrote and @ultimate only read could talk it into
one. Such a goal gives no right, everyone who reads @ultimate sees it, and you or an Editor can end it.

## How it works

While a goal is open, @ultimate's prompt holds it and how to work on it. The tools are `start`, `hands_off`, `propose`, `criteria`, `decide`, `answer`, `met`, `failed`, `pause`, `resume` and `finish`, in
`ultimate__goals__goals` in code mode, for its main conversation only. Who stands in for whom, and whom @ultimate may not ask, `ultimate.ask` asks this plugin (its `StandIns`): the server looks up the goal at each card and at each answer.
Whose yes a landing has beforehand, `ultimate.branches` asks it (`AdvanceApprovals`) before it asks the owners. News are stored with each change, and what the watchdog told with each look, so a restart loses and doubles none. The watchdog is an automation of
`ultimate.automations` that looks with this plugin's code ("Goal watchdog" in the project's Automations); paused or deleted there, it is back within a minute.

## Limits

One open goal per project, with at most 30 criteria of 1,000 characters each and 300 decisions. Goals aren't linked to branches.

## When it is off

@ultimate has no goal and none of these tools; what was stored stays. Its watchdog's looks fail meanwhile, which its automation's page shows. **End the goal first.**

**Without `ultimate.automations`** goals work, hands-off too, but no watchdog looks. A hands-off goal says so, @ultimate is told not to count on one, and the line above the message box is amber. Switched on again, the watchdog is there within a minute; a goal
that ended meanwhile has its watchdog taken away.
