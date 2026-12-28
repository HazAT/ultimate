Says goodbye once: a card above @ultimate's composer tells people that Ultimate is moving to Pi Roam, how to bring a project along, and that this app keeps working.

It shows only in @ultimate's conversation, never in other agents' conversations. **Keep using this app** dismisses it
for every project and browser on this machine by writing `~/.ultimate/farewell.json`. Previews don't show it; to look at
it on one, write `{ "dismissed": false }` to `farewell.json` in the preview's own `user/.ultimate/`. Moving is never required, and the card changes nothing by itself.

The command is `npx ultimate@latest`, not `npx ultimate`: in a clone of this app, or with version 1 in npx's cache, the
short form starts this app again.

`extensions.disable: ["farewell"]` turns it off.

## Actions

- `show`: true until the card was dismissed on this machine; false on a preview.
- `dismiss`: records the dismissal.
