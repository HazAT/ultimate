# Threads

Take one answer further in a conversation of its own beside the main chat, and send back only what you choose.

## For people

- **Start.** The thread button under a finished answer opens a thread, a copy of the conversation up to that answer, in a tab beside the chat, on a phone as a sheet. It works while the main agent is busy, and from an
  older answer too.
- **Talk.** The main agent sees nothing of it but what is sent or noted, and the main chat goes on.
- **Send back.** The arrow under an answer of the thread sends that answer, with a note if you like, to the main chat. The arrow at the thread's top sends a note alone. It arrives as your message.
- **A note from its agent.** Ask the thread's agent to leave the main chat a note. It also leaves one by itself when something was decided or started in the thread that the main chat has to know, such as a go or a
  branch, and says so. The note wakes nobody: the main agent reads it with the next request there, or at its next step while it works. It is the agent's word, not your message.
- **Find.** A chip under the answer names its threads. The list is behind ← in a thread, in the "+" menu and in the command menu ("Show threads"). A thread is named after its first message; you can
  rename it.
- **Close.** A closed thread stops, stays readable and can be reopened.

## Who may do what

| Who, at the session | May |
| --- | --- |
| Viewer | read all threads |
| Participant | also start, write, rename, send back, close and reopen |
| Editor | also give a thread the main chat's model |

A thread shows who started it. Only a thread's own agent leaves notes, in a run that somebody who may write there began, or a report of its branch.
Its subagents can't, nor can other chats. A note counts for no person: a tool that wants a person's own message passes over it.

## How it works

A thread is a fork of the main conversation. The copied part stays as it was, so the provider's cache holds and a thread's first question costs little. The list is stored with the session, and is archived and
removed with it. If a part of this plugin fails on the page, the chat goes on: the pane says so, and the row under the message box is Pi Roam's own again.

## Limits

- **The model** stays the one a thread was started with. "Switch to …" gives it the main chat's. After a restart a thread whose model differs from the main chat's needs that switch, else a message
  fails with `no_model`.
- **What would answer to the main chat is refused in a thread:** subagents in the background, messages to other sessions, automations. A subagent works when the call waits for its answer.
- A thread's subagents are listed with the main chat's.
- **A branch started in a thread** reports into that thread, also once it is closed, and to the main chat if the thread is gone. The main chat gets a note of how it ended. A refused landing is told in the branch's own main chat.
- A thread isn't in the session's working mark, in unread or in search; the list and the chip say when it is replying. It works in the main chat's folder.
- Chat mode counts for the whole session: with it on, a message in a thread goes to the people, not to the agent.
- No threads of threads, on subagents, or in another session.

Pi Roam plans forks of its own. This plugin goes once they are there.

## When it is off

The buttons, the tab and the list are gone. The threads stay stored with their session.
