# Spike: does the guard row hold at scale and when a node dies?

Decision: UCS-02 Result: not run yet Date: 2026-12-22

## Question and pass mark

> Does the guard row hold at scale and on the minimum versions?

> On PostgreSQL 16, MariaDB 11.8 and Galera on 11.8 with one and two writers: 1,000 clients request one item and 1,000 items get mixed requests, while a node is killed. Pass: 0 overlaps, 0 confirmed but missing rows, p95 under 250 ms for the mixed load. Then three more cases on each setup, also while a node is killed: 1,000 clients request one each from a pool with 100 left, 1,000 clients request the same seat, and 1,000 clients request one to three of ten chairs for overlapping periods of 1 to 5 hours within two days, with nothing given back. Pass: never more than 100 given out and the seat given out once, 0 confirmed but missing rows; each client that asks until it has an answer gets one, and then exactly 100 are given out. At no moment more than ten chairs are given out, and each refused request would still not fit at the end. No time limit for these three.

How the mark is read, fixed before the first run:

- **Four setups:** one PostgreSQL 16 server, one MariaDB 11.8 server, three Galera nodes with all writes on one node, and the same with writes on two nodes.
- **Connections:** 40 to each server, shared by all clients. That is four processes with the 10 of the design. Waiting for a free one counts as time.
- **One item:** 1,000 clients ask for the same item at the same moment, 5 times, each for a random period of 1 to 5 hours within ten days. The kill comes during the third time. No time limit is judged here.
- **Mixed:** 500 requests a second over 1,000 items for 90 seconds, after 10 seconds of warm-up. That is what 1,000 clients send who ask every two seconds. Each request starts at a fixed time, whatever became of the ones before: people keep arriving while a server is down. 65% book, 15% take a short hold, 10% cancel, 10% book two items at once. A booking is 1 to 5 whole hours long and lies within 30 days, so an item has room for about 240 bookings of average length, and about 50 are asked for. The share of requests to book that got a booking is reported: a refusal writes nothing, and a run of refusals would prove little. The kill comes after 20 of the 90 seconds, which leaves 40 after the pause in the judgement (see p95). Each setup runs three times, and every run counts.
- **Killed:** the database process gets a hard stop (`SIGKILL`) and starts again after 5 seconds. On Galera it is always a node that takes writes. Requests go on with another node; with a single server they wait for it.
- **No answer:** the client asks again with the same repeat key, for up to 60 seconds. A request that has no answer then stays in the times with its full length. Only the judged ones among them count for the p95 of the mark (see p95), so their number is reported twice: planned within the 30 seconds after the kill, and outside of them. A booking that is there although nobody was told is allowed and reported. The same key booked twice is a miss.
- **Overlap:** two allocations of one item whose periods overlap, while the first was neither cancelled nor an expired hold when the second was given. Counted from the stored rows.
- **Confirmed but missing:** the client was told "booked", and the row is not there at the end. On Galera it must be on all three nodes. A hard stop of the process does not test the disk: what the server had already given to the operating system is kept. So 0 missing says nothing about a power failure.
- **p95:** from the planned start of a request to its answer, with repeats and waiting. **Judged** are all requests whose planned start is not within the 30 seconds after the kill, on all four setups. While a server is down nothing can answer, and those 5 seconds alone are more than the 5% that p95 leaves out. So p95 over everything would fail whatever the guard row does, and would test nothing.
- **The 30 seconds are a limit too:** requests that are still waiting after them slow down the judged ones that follow.
- **Always reported beside it,** also when the mark is met: p95 over all 90 seconds, and the longest time without any answer. Overlaps and missing rows count over the whole run, the 30 seconds included.
- **The test itself:** on each setup once without the guard row, which must show overlaps. For missing rows: in each result one confirmed row is taken out, and the count must rise by one. On the two single servers also one run with a server that confirms before it saves, which must show missing rows: MariaDB with `innodb_flush_log_at_trx_commit=0` (with 2, a stop of the process loses nothing), PostgreSQL with `synchronous_commit=off` and `wal_writer_delay` at 2 seconds. If none is missing, that run is repeated, up to five times. If it still shows none, the test cannot see missing rows on that server, and that part is "not tested".

How the three further cases are read, also fixed before the first run:

- **How it is given out:** as for one item. The action raises the one guard row of the pool, the hall or the chairs, reads what is given out now, and writes only if it still fits. For the seat, it reads the rows of that seat. The 40 connections and the repeat key are those of above.
- **All at once:** the 1,000 clients of a round ask at the same moment, each once. Each round has a new pool, a new hall or new chairs.
- **Pool:** 5 rounds. **Chairs:** 5 rounds, each request for 1, 2 or 3 chairs and 1 to 5 whole hours that lie within 48. **Seat:** 10 rounds, because only one booking counts in each.
- **Killed:** in rounds 2 to 4 of the pool and the chairs, as soon as 30 clients were told that they have something. So the kill falls into the time in which things are given out. In every round of the seat, 0 to 50 ms after the first request, at random: the seat is gone after the first answer. The report says for each round how many were told before the server was asked to stop. The next round starts when all servers are back.
- **An answer:** "given" or "refused", saved in the database with the repeat key. A client asks for up to 120 seconds. One without an answer by then is a miss.
- **More than there is:** counted from the stored rows, on Galera from those of each node. For the chairs it is the highest number at any one moment. A period that ends when another begins does not overlap it. A thing that is there although nobody was told counts as given out.
- **Exactly 100:** in each round of the pool, and exactly 1 for the seat.
- **Refused although it fits:** each refused request is tried again in memory, with the rows that are there at the end. Nothing is given back, so one that fits then would have fitted before.
- **One round that misses is a miss** for its case and setup. The longest wait of each round is reported, without a limit.
- **The test itself:** each case once on each setup without the guard row, which must give out too much. In each result one confirmed row is taken out, and the count of missing rows must rise by one. The refused requests are also tried with no rows at all, and then all of them must count as wrongly refused.
