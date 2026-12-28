Says goodbye once: a card above @ultimate's composer tells people that Ultimate is moving to Pi Roam, how to bring a project along, and that this app keeps working.

It shows only in @ultimate's conversation, never in other agents' conversations. **Keep using this app** dismisses it
for every project and browser on this machine by writing `~/.ultimate/farewell.json`; a preview copies that file, so it
stays quiet there too. Moving is never required, and the card changes nothing by itself.

The command is `npx ultimate@latest`, not `npx ultimate`: in a clone of this app, or with version 1 in npx's cache, the
short form starts this app again.

`extensions.disable: ["farewell"]` turns it off.

## Actions

- `show`: true until the card was dismissed on this machine.
- `dismiss`: records the dismissal.
