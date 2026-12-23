# Spike: where do fields added by another plugin live?

Decision: FND-13 Result: not run yet Date: 2026-12-22

## Question and pass mark

Q-FND-2. Where do fields added by another plugin live?

> On a 10-million-row table in PostgreSQL 16, MariaDB 11.8 and three-node Galera, add 5 columns under load, then compare 100 added columns with side tables. Pass: writes blocked for less than 1 second, and list p95 at most 10% slower than without added columns. If it fails, use one side table per plugin.

How the mark is read, fixed before the first run:

- **Writes blocked:** the longest time any single write took, from when it was due, while the columns were added. Every try must stay under 1 second.
- **Load:** 200 short write transactions and 50 lists per second. A long open transaction is measured too, and reported apart.
- **List p95:** the same list, returning the same fields, on the table with 100 added columns against the table without. Both with the added columns empty and with every one filled. Both must stay within 10%.
- **The list:** first page of 50 tickets of one team and one status, newest first, all fields of the ticket except the added ones. Workspaces are picked by size, so large ones are read more often. It is measured twice, and both must pass: over all workspaces (the table with filled fields is larger than the memory of the database), and over 20 small and middle workspaces that always fit in memory.
