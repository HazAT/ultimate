The `status` action the projects rail calls on each running instance, here and over the tailnet: `status { since? }` → `Status` (`refs.ts`). `since` is epoch milliseconds and only filters `failures`; it defaults to 24 hours before the call.

- `head.behind`: commits on origin the clone lacks, from Update's last check.
- `failures`: the failed runs Watchdog reported since `since`.
- `waiting`: the open questions to the user.
- `busy`: branches, standing agents and ownerless chats from a resident definition running a turn, themselves or through any conversation they own; each counts once.
- `idle`: branches neither concluded nor running a turn.
- `extensions`: every discovered extension, with `error` when its server facet failed to load.
