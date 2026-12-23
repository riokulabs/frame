# Spike: does the guard row hold at scale and when a node dies?

Decision: UCS-02 Result: partly tested, the times of the mixed load are still to come Date: 2026-12-23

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
- **The test itself:** on each setup once without the guard row, which must show overlaps. If it does not, that run is repeated, up to five times. If it still does not, the test cannot see it there, and that part is "not tested". The report gives the number of runs. For missing rows: in each result one confirmed row is taken out, and the count must rise by one. On the two single servers also one run with a server that confirms before it saves, which must show missing rows: MariaDB with `innodb_flush_log_at_trx_commit=0` (with 2, a stop of the process loses nothing), PostgreSQL with `synchronous_commit=off` and `wal_writer_delay` at 2 seconds. If none is missing, that run is repeated, up to five times. If it still shows none, the test cannot see missing rows on that server, and that part is "not tested".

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
- **The test itself:** each case once on each setup without the guard row, which must give out too much. If it does not, that run is repeated, up to five times. If it still does not, the test cannot see it there, and that part is "not tested". The report gives the number of runs. In each result one confirmed row is taken out, and the count of missing rows must rise by one. The refused requests are also tried with no rows at all, and then all of them must count as wrongly refused.

## What was run

PostgreSQL 16.16 and MariaDB 11.8.10 in containers, with 4 CPUs and 6 GB for one server, and 1.33 CPUs and 5 GB for each of the three Galera nodes. Clients and servers shared one computer, which did other work beside it. That makes waits longer, but changes no count. So all that only counts was run now. The mixed load is judged by times and waits for a quiet computer.

- **A void first start.** The first start on PostgreSQL showed 10 overlaps for the one item, with the guard row. Five rows too many were in the table. They were booked for another case, by a client of a short trial that had been ended and was still alive: it wrote into the new database. Since then no run begins while an old client is alive, and one that finds rows of another client is void. A row that was put there on purpose was noticed, in both kinds of run. The three results of that start are not used.
- **One break.** After PostgreSQL the script stopped, because a container still had the name of the next one. PostgreSQL was not repeated, and the rest ran in a second go. No run was left out or repeated because of its result.
- A short trial with 150 clients came before. It does not count.

## Results so far

**One item,** 1,000 clients, 5 times, with one kill:

| Setup | Booked | Overlaps | Missing | Same key twice | No answer | Longest wait |
| --- | --- | --- | --- | --- | --- | --- |
| PostgreSQL | 104 of 5,000 | 0 | 0 | 0 | 0 | 17.0 s |
| MariaDB | 110 of 5,000 | 0 | 0 | 0 | 0 | 11.4 s |
| Galera, 1 writer | 116 of 5,000 | 0 | 0 | 0 | 0 | 18.2 s |
| Galera, 2 writers | 104 of 5,000 | 0 | 0 | 0 | 0 | 22.1 s |

**Pool, seat and chairs,** 1,000 clients in each round. On Galera each number is the worst of the three nodes:

| Setup | Case | Rounds | With a kill | Given out at once | Missing | Refused although it fits | No answer | There, but nobody was told | Longest wait |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PostgreSQL | pool | 5 | 3 | 100 | 0 | 0 | 0 | 0 | 13.3 s |
| PostgreSQL | seat | 10 | 10 | 1 | 0 | 0 | 0 | 0 | 13.2 s |
| PostgreSQL | chairs | 5 | 3 | 10 | 0 | 0 | 0 | 0 | 18.4 s |
| MariaDB | pool | 5 | 3 | 100 | 0 | 0 | 0 | 0 | 12.4 s |
| MariaDB | seat | 10 | 10 | 1 | 0 | 0 | 0 | 0 | 17.1 s |
| MariaDB | chairs | 5 | 3 | 10 | 0 | 0 | 0 | 0 | 11.3 s |
| Galera, 1 writer | pool | 5 | 3 | 100 | 0 | 0 | 0 | 0 | 19.5 s |
| Galera, 1 writer | seat | 10 | 10 | 1 | 0 | 0 | 0 | 0 | 21.0 s |
| Galera, 1 writer | chairs | 5 | 3 | 10 | 0 | 0 | 0 | 0 | 12.0 s |
| Galera, 2 writers | pool | 5 | 3 | 100 | 0 | 0 | 0 | 0 | 14.4 s |
| Galera, 2 writers | seat | 10 | 10 | 1 | 0 | 0 | 0 | 0 | 19.4 s |
| Galera, 2 writers | chairs | 5 | 3 | 10 | 0 | 0 | 0 | 0 | 18.8 s |

**The test itself:** without the guard row each case gave out too much in the first run, so none was repeated:

| Setup | One item, overlaps | Pool, rounds above 100 | Seat, rounds above 1 | Chairs, rounds above 10 |
| --- | --- | --- | --- | --- |
| PostgreSQL | 32 | 5 of 5, up to 125 | 9 of 10, up to 40 | 5 of 5, up to 26 |
| MariaDB | 28 | 5 of 5, up to 120 | 10 of 10, up to 37 | 5 of 5, up to 16 |
| Galera, 1 writer | 29 | 5 of 5, up to 123 | 10 of 10, up to 32 | 5 of 5, up to 16 |
| Galera, 2 writers | 75 | 5 of 5, up to 152 | 10 of 10, up to 70 | 5 of 5, up to 24 |

With a server that confirms before it saves, 2 confirmed rows were missing on PostgreSQL and 187 on MariaDB, each in the first run. In every result one confirmed row was taken out, and the count of missing rows rose by one. With no rows at all, every refused request counted as wrongly refused.

**Collisions.** A collision is a transaction that the database ends because another one was faster. The single servers had none. Two writers had many. The two-writer cases ran once more afterwards, because the first runs had only the sum and not the number for each request. That second time also met every count of the mark:

| Case | Requests | Collisions, 1 writer | Collisions, 2 writers | The same, second time | Requests with more than 3, second time | Most for one request |
| --- | --- | --- | --- | --- | --- | --- |
| One item | 5,000 | 87 | 67,086 | 32,833 | 922 (18%) | 41 |
| Pool | 5,000 | 197 | 29,304 | 46,896 | 2,900 (58%) | 40 |
| Seat | 10,000 | 182 | 18,175 | 10,962 | 888 (9%) | 43 |
| Chairs | 5,000 | 0 | 31,992 | 35,213 | 2,287 (46%) | 40 |

The client of this test goes on for up to 60 seconds for one item, and up to 120 seconds for the others. The framework repeats 3 times at most and then answers `system.busy` (RFC 16 rule 19, RFC 23 rule 26). So with two writers, about as many requests as in the last but one column would have been answered "busy" when everybody wants the same thing at once. It is not the exact share: the framework waits up to 50, 100 and 200 milliseconds between its tries, and this client up to 20 after the first, 40 after the second and so on up to 200.

| Part of the mark | Met |
| --- | --- |
| One item: 0 overlaps, 0 missing | Yes, on all four |
| Pool, seat and chairs: never too much, 0 missing, each gets an answer, exactly 100 and exactly 1, no wrong refusal | Yes, on all four, for a client that asks until it has an answer. With two writers that takes many more than 3 repeats |
| Mixed load: 0 overlaps, 0 missing, p95 under 250 ms | Counts met in 8 disturbed runs on three setups. Times and two writers: not yet |

## What was not tested, and why

- **The times of the mixed load,** because they need a quiet computer. Until then the whole is at most "partly tested".
  A first try on 2026-12-23, from 06:05 to 06:23, was disturbed: another program built and tested on the same computer until 06:22, in all about 7 full checks and 35 builds. So it was stopped, its times are left out whatever they show, and all twelve runs are repeated with the same plan. The check for a quiet computer had looked only before each run. From now on it also looks during the run, and more than 3 cores used by others in any 10 seconds make the run void.
  What does not depend on time counts as it is. Each run had one hard stop of the node that took the writes:

  | Setup | Runs | Confirmed | Overlaps | Missing | Same key twice | Requests with more than 3 repeats after a collision |
  | --- | --- | --- | --- | --- | --- | --- |
  | Galera, one writer | 2 of 3 | 44,397 / 44,508 | 0 | 0 | 0 | 0 of 50,000 |
  | MariaDB, one writer | 3 of 3 | 44,413 / 44,312 / 44,392 | 0 | 0 | 0 | 0 of 50,000 |
  | PostgreSQL, one writer | 3 of 3 | 44,321 / 44,378 / 44,392 | 0 | 0 | 0 | 0 of 50,000 |

  With one row taken out on purpose, every run noticed it. Galera with two writers did not run.
- **A kill just after the seat was given.** The kill came at random within 50 ms after the first request, as fixed before. In all 40 rounds nobody had an answer by then. In the pool and the chairs, 30 clients had one at each kill.
- **The 3 repeats of the framework.** With two writers it is not shown that each person gets "booked" or "refused": many would get "busy" and have to ask again.
- **Another way of reading.** All was measured at READ COMMITTED, and what was read after the guard row was raised was read with a lock: `FOR SHARE` on PostgreSQL, `LOCK IN SHARE MODE` on MariaDB. Reading without a lock, or at another level, was not tested.
- **A power failure, and a slow network between the nodes.** A stopped process loses nothing that the operating system has, and all nodes stood on one computer.
