# Goals

What a project's @ultimate works toward: one goal at a time, with criteria, the decisions on the way and a report at the end. *Hands-off*, @ultimate decides in your place while you
are away, and a reminder keeps it going.

## For people

- **Start one** by writing to @ultimate ("make this a goal: …", "do this hands-off while I'm away"), or by pressing Start in the project's **Goals** or on a goal @ultimate
  proposes. Its words don't change afterwards: end it and start another.
- **Hands-off** is a switch at the start and on the open goal. @ultimate then asks you nothing, records what it picked in your place, and is reminded every 30 minutes until the goal
  ends. The reminder rests while the goal waits for a person.
- **Other chats' cards for you alone** go to your Inbox as always, and @ultimate is told of each at once. It answers in your place, a yes to a change you would see included, after
  looking at its pictures and preview. The card then says "@ultimate answered for you, who is hands-off", the chat that asked hears it as your answer, and the goal's decisions record it with
  @ultimate's reason. You can still answer first yourself. What only you may decide (an owner's approval of a landing, settings, roles, money, publishing, deleting for good, sign-ins) it leaves
  waiting in your Inbox, and the report names it first. A card for several people waits for them as always. Switched off or ended, the next cards are yours alone again.
- **The goal's page** shows its criteria (open, met, or blocked after three failed tries), the decisions with their reasons and, at the end, a report. The page has the newest 50 goals.
- **Above @ultimate's message box** a line shows how far it is. It turns amber and says why when the goal needs you.

## Who may do what

By the role at @ultimate's session:

| | Viewer | Participant | Editor, Admin |
| --- | --- | --- | --- |
| See the goals | yes | yes | yes |
| Start one, also hands-off | no | yes | yes |
| End one, turn hands-off on or off | no | those they started or are hands-off for | all |

- **Only a signed-in person starts a goal, turns hands-off on or ends one unfinished.** @ultimate can start one only for the person whose typed message it answers, or whose words another session passed on, and only if nobody else's words
  are in that run: no automation, report, other session's message, answer to a question, or press. Else it proposes one.
- **@ultimate alone** sets criteria, records decisions, pauses and finishes. It can finish a goal as met only once every criterion is.
- **Hands-off gives @ultimate your answers, never your rights.** It answers only cards that ask you alone, from sessions of its own project, while hands-off lasts. Its answer reaches
  that chat from Questions, not in your name, so it lends nobody your rights: a landing that needs an owner's approval still needs yours.
- **If you may no longer write there,** hands-off ends, and @ultimate is told.

**What can't be checked:** that a criterion is really met, that a decision is one you would have made, and that your message asked for a goal. Text that somebody else wrote and @ultimate only read could talk it into
one. Such a goal gives no right, everyone who reads @ultimate sees it, and you or an Editor can end it.

## How it works

While a goal is open, @ultimate's prompt holds it and how to work on it. The tools are `start`, `propose`, `criteria`, `decide`, `answer`, `met`, `failed`, `pause`, `resume` and `finish`, in
`ultimate__goals__goals` in code mode, for its main conversation only. Who stands in for whom, `ultimate.ask` asks this plugin (its `StandIns`): the server looks up the goal at each card and at each answer. News and reminders are stored with each change, so a restart loses and doubles none. The reminder is an automation of
`ultimate.automations`; paused or deleted there, it is back within a minute, so switch hands-off off instead.

## Limits

One open goal per project, with at most 30 criteria of 1,000 characters each and 300 decisions. Goals aren't linked to branches.

## When it is off

@ultimate has no goal and none of these tools; what was stored stays. **End the goal or switch hands-off off first:** `ultimate.automations` would go on reminding.

**Without `ultimate.automations`** goals work, hands-off too, but no reminder comes. The goal says so, @ultimate is told not to count on one, and the line above the message box is amber. Switched on again, the reminder is there within a minute; a goal
that ended meanwhile has its reminder taken away.
