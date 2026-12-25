# xterm.js

The terminal on a card's page: [xterm.js](https://github.com/xtermjs/xterm.js) 6.0.0 and its fit addon 0.11.0, MIT ([its text](LICENSE)), from the npm packages `@xterm/xterm` and `@xterm/addon-fit`.

`make.mjs` makes `xterm.js` from them, with these changes:

- Both are one function, `xterm()`, that answers `Terminal` and `FitAddon`: a plugin's page can't load a script later, so these 345 KB (about 85 sent) come with the page, but run only once somebody opens a terminal.
- Its style elements are constructed style sheets, and colours are set through `style.cssText`: Pi Roam's page refuses style elements and attributes made by a script.

To renew it: `npm pack` both packages, unpack them, run `node make.mjs <xterm>/package <addon-fit>/package`. It stops where a place it changes isn't there any more.
