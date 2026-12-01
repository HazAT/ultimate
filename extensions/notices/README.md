Notices as small toasts centred under the header, so they never cover the sidebar or an open right panel: what answers the user's own action in this page (a failed command or action, unsaved UI state, a refused subscription) and the few notices the server sends to that page's stream (an unknown or unwatchable document). Info fades after 5 s, warnings after 9 s, errors after 15 s; hovering keeps them, and each can be dismissed.

What the server notices on its own (an extension's `host.notice`, a failed build or cleanup) never toasts: nothing in the page can act on it. It is recorded as an `ultimate.notice` event and shows in the Activity panel under problems.

An `overlay` slot component over `useNotices()`; the last four show at once.
