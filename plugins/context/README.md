# Context and costs

How full a chat's context is, what the chat cost and what its prompt holds, in the row under the message box, in place of Pi Roam's own figures.

## For people

- **The row:** `↑` tokens sent, `↓` received, `R` read from the provider's cache, `W` written to it, `CH` the share of the newest request that came from the cache, the cost, then a bar with
  how much of the model's window is used. It warns above 70% and turns red above 90%. `~` stands before an estimate. Where room is short, the counts go first.
- **Hover** shows what each model and tool used and cost. **A press** opens the details: the room left, the newest answer, and every section, tool and skill of the prompt with its
  estimated size and text.
- **Skills** stand right below the system prompt: each with "home" or "project" for where its file lies, and "read" once the chat read it whole (with `read`, a lone `cat`, or as a skill
  somebody named with `@`) and it is still in the context. With none, "Skills 0" says why, from the Skills setting in effect, and links to it; for a specialist another plugin may say it
  (`SkillsWhy` in `contract.web.ts`, which `ultimate.specialists` fills). Where a file lies is told by its path, so a linked skill counts where its link lies.
- **Another plugin can add a hint** to the bar (`contract.web.ts`): it stands out in colour then, and what it offers stands first in the panel. `ultimate.automations`
  does so when @ultimate's context gets full.
- **On a phone** an answer has one row: the buttons, the time, and rounded the context and the cost, a subscription's without its mark. A press shows all of it exactly. Where the date is long the word
  beside the percentage goes first. What helpers, other agents and plugins send has no figure there.
  In the details a model's tokens stand below its name and cost there.
- **On each message,** while the mouse is on it, on a phone always: under an answer the model, the context after it, the cost, and after several steps the turn's time; under a message of yours the
  context it was sent into. That last one needs the patch message-foot (`upstream/README.md`) in Pi Roam. A `≥` marks a cost that can't be known whole.
  A question of `ultimate.ask` ends the agent's turn without an answer after it, so its card has the answer's figures below it, shown the same way.
- **What changed, as a divider across the chat** before the run where it took effect: another model or thinking level than the answer before
  (`GPT-6.1 Sol → Opus 5.6 · thinking high → medium`), and a request whose provider's cache missed what the one before had sent, from 20k tokens or $0.10
  (`cache missed · 182k tokens sent anew · +$0.61 · after 64 min idle`). Both in one divider when they came at the same answer; during a run it says from
  which step. A miss is counted as Pi's terminal app counts it, and not after a compaction or a new context. Its cause is a guess: a switch beside it, a pause longer than
  the cache lives (an hour for Claude Code, else five minutes), a changed prompt or tools, or "cause unknown". On a subscription it shows no amount.
  Old chats show it too, as it is read from the stored answers.
- **"Next answer"** above the message box, while the model or thinking level set differs from what the newest answer used, also when it was changed elsewhere.
- **"(sub)"** marks a model on a subscription. Every amount is the list price, not a bill.
- **The cost is this chat's own.** That of its subagents and threads isn't in it, and the details say so.

## Who sees what

| Who, at the session | Sees |
| --- | --- |
| Everyone who may read it | the figures on messages |
| Who may write in it | also the row under the message box |
| Who may configure its agent (Editor) | also the prompt and the sizes of its parts |

## How it works

The session's own process measures the conversation, so nothing depends on how much of it the page has loaded. The size is what the newest answer reported, the figure Pi Roam's own summarizing goes by. After a
summary no answer has measured it yet, so it is estimated at 3.5 characters per token and marked. If this plugin fails, Pi Roam's figures show again.
What changed at a run is read there too, from the run's stored answers and the one before it, once for each run in view and again while it goes on; `ultimate.transcript`
places the divider (`contract.web.ts`, `RunChanged`). No model is asked.
Another plugin may put a fact of its own at the start of the row under a message (`MessageTag`): [`ultimate.stamp`](../stamp/README.md) puts there what the message told the agent of the device.

## Limits

- Claude Code always counts as a subscription, also with a login that is billed by use.
- A provider with two logins, a key and a subscription, isn't marked. One the session may no longer use counts as paid.
- If Pi Roam renames the attribute `data-composer-figures`, both rows show.
- A message whose answer failed or was stopped has no figure. Nor has a turn that ends with a card other than a question's and no words after it.
- A turn's time includes waiting for tools and for permissions.
- The dividers stand in the place above each run (`RunHead`, the patch turn-head before Pi Roam 1.12): one whose start isn't loaded has none until it is. Answers that
  recorded no thinking level are not compared by it. Cache warming leaves no entry, so a long pause is named as the likely cause even where the cache was kept warm.

## When it is off

Pi Roam's own figures are back under the message box; messages have none, and no divider says what changed.
