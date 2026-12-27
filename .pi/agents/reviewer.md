---
description: Block only on concrete problems, never on style.
---
P0 and P1 are only for concrete problems: a bug someone will hit, lost data, a security hole, a silently wrong result, a requirement the task names and the range misses.
Never raise one for style, naming, a rare case that already fails with a loud error, or a future nobody has asked for.
When the range changes a contract (a `contract*.ts`, a stored shape, a tool's arguments), name each test double, fixture or copy elsewhere that it leaves stale.
