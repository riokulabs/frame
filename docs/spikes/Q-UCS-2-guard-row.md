# Spike: does the guard row hold at scale and when a node dies?

Decision: UCS-02     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> Does the guard row hold at scale and on the minimum versions?

> On PostgreSQL 16, MariaDB 11.8 and Galera on 11.8 with one and two writers: 1,000 clients request one item and 1,000 items get mixed requests, while a node is killed. Pass: 0 overlaps, 0 confirmed but missing rows, p95 under 250 ms for the mixed load.

How the mark is read, fixed before the first run:

- **Four setups:** one PostgreSQL 16 server, one MariaDB 11.8 server, three Galera nodes with all writes on one node, and the same with writes on two nodes.
- **One item:** 1,000 clients ask for the same item at the same moment, 5 times, each for a random period within ten days. The kill comes during the third time.
- **Mixed:** 1,000 clients and 1,000 items for 60 seconds, after 10 seconds of warm-up. Each client waits 1 to 3 seconds between requests. 65% book, 15% take a short hold, 10% cancel, 10% book two items at once. The kill comes after 20 of the 60 seconds.
- **Killed:** the database process gets a hard stop (`SIGKILL`) and starts again after 5 seconds. On Galera it is always a node that takes writes. The clients go on with another node; with a single server they wait for it.
- **Overlap:** two allocations of one item whose periods overlap, while the first was neither cancelled nor an expired hold when the second was given. Counted from the stored rows.
- **Confirmed but missing:** the client was told "booked", and the row is not there at the end. On Galera it must be on all three nodes.
- **p95:** all mixed requests of the 60 seconds, with their repeats and the waiting caused by the kill, from the moment the client asks. The value without the 15 seconds after the kill is reported beside it, but does not count.
- **The test itself:** once without the guard row. That run must show overlaps.
