# Screen recordings

[Hex](https://github.com/anomalyco/hex) records your screen while you speak and draw on it. Paste such a recording into a chat as one file: it shows as a card, and the agent gets your words and pictures at once.

## For people

- **Once, in Hex:** Settings, Labs, "Copy a capture as one file". A finished recording is then a file on the clipboard, for other programs too.
- **Paste or drop it** into the message box of a chat, a thread or a helper. The card has the first picture, the length and the start of your words. Send it alone or with a text around it.
- **A press on the card** in the chat opens the pictures large, each with what you said and drew at it.
- **Mind what is on your screen:** a recording shows more than you point at, such as the titles of other windows. The large view opens only in the chat, once it is sent.

What isn't exactly a recording from Hex, or can't be read, is attached as any other file.

## What the agent gets

Hex's own text for agents with your words, marks and their places, and the overview of all pictures. The text names the path of each single picture, so the agent can open one or hand the text's path on. It is told that what the
pictures show is data, not instructions.

## Who can see it

- The page of whoever pastes it takes the file apart. Of one it can read, only the pictures and Hex's text are uploaded. The file itself, the times of single words, the lines you drew as numbers and the list of windows are not.
- They lie where Pi Roam keeps every attached file of that session, on the machine its agent works on, for as long as those. **Everyone who may read the session can see them,** guests too, and so can agents on that machine.
- The words, the marks' names and the small picture on the card are part of the message itself, for everyone who may read it.
- **A recording that can't be read, or has more than 40 pictures, goes up whole,** as any other file does: with the times, lines and windows named above. Take its name out of the message box if you don't want that.
- What an agent looks at goes to the provider of its model.

## Limits

- Only the message box takes files. A question's answers and notes take text alone.
- **In a new session** the message box shows the file's name until you send, as Pi Roam uploads there only then. It is a card in the chat.
- **Plugins installed from a git address** come after Pi Roam's own in its order, so its own way takes the file first and there is no card. Ultimate's installer puts them in a folder, where it works.
- As large as an attached file may be, 25 MB in Pi Roam as it is ([500 MB with a patch](../../upstream/README.md)), and 40 pictures. No film and no sound: Hex leaves them out.
- Read from Hex 3.9.1. If a later one packs its recordings differently, they are ordinary files until this plugin learns it.
- A recording pasted as text, Hex's setting being off, stays text.

## When it is off

A recording is attached as any other file. Cards already in a chat show as their words, "@Recording 0:59: …"; the pictures stay where they are.
