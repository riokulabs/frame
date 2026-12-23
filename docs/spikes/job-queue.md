# Spike: can one SQL database carry the jobs, the outbox and the feed?

Decision: BEH-11, BEH-12, SHR-06, CON-09 Result: Q-BEH-4 passed, Q-CON-7 failed on MariaDB, the others partly tested or not run yet Date: 2026-12-23

One trial answers four questions, because all four run the same path: an outbox row is saved with a change, a relay gives it a place in the feed and makes a job, a worker claims the job and finishes it. Each question keeps its own mark and gets its own result.

## Questions and pass marks

**Q-BEH-3:** Can one SQL queue be fair and fast enough?

> Repeat on MariaDB 11.8, MariaDB 12.3 and PostgreSQL 16 with 1, 100 and 20,000 workspaces for 30 minutes, including enqueue load. Pass: 1,000 jobs per second sustained, small-workspace p95 wait under 1 s behind a 1,000,000-job backlog, lane counts correct after random worker kills.

**Q-BEH-4:** Is a double claim impossible on Galera?

> Three-node MariaDB 11.8 Galera cluster, claimers on all nodes, 1,000,000 jobs, random node kills. Pass: no job has two valid tokens at once, and no job is lost.

**Q-SHR-4:** Can keeping outbox rows until completion stay cheap?

> Run 500 jobs per second for 2 hours with rows kept for 7 days of simulated volume. Then erase the Valkey queue. Pass: relay p95 stays under 1 second, table size is stable, and every unfinished job completes after recovery.

**Q-CON-7:** Does post-commit numbering keep up on both databases?

> Run 1,000 commits per second in one workspace with random transaction delays on PostgreSQL, MariaDB and three-node Galera. Pass: no missing or duplicate event, and 95% numbered within 1 second.

## How the marks are read, fixed before the first run

### The queue under test

It follows the design of BEH-11 and BEH-12 and is not tuned to pass:

- **Lanes:** eight for each workspace. A claimer takes the lane with work that was served longest ago, skips locked ones, and takes up to 20 jobs from it in one transaction. A workspace gets more than 25% of the places only when no other lane has work.
- **Lease:** 60 seconds, by the clock of the database. Each claim has a new token, and finishing needs the current one. A sweep every 5 seconds gives back what ran out.
- **Finished jobs** move to a second table in the transaction that finishes them. The outbox row is marked as completed in it too.
- **One relay.** It takes up to 500 rows in one transaction, in the order of their IDs.
- **Claims and relay go to one server,** also on the cluster (BEH-11, DAT-15). Only Q-BEH-4 claims on all three, because its mark says so.
- **Not in the trial:** the three classes, delays, order keys, unique keys, retries after an error. No mark names them.
- **Handlers** wait a random time of 0 to 20 ms and do nothing. So the trial measures the queue and not the work.
- **Servers:** 4 CPUs and 8 GB for a single server, three times 2.5 CPUs and 8 GB for the cluster. Every commit is flushed to the disk, and on the cluster each node does so too. The programs that make load run beside them on the same computer.

### Q-BEH-3

- **Nine runs:** three databases with three numbers of workspaces, 30 minutes each, after one minute of warm-up.
- **Backlog:** one large workspace has 1,000,000 waiting jobs from the start. New ones are added so that it stays there. Otherwise a fast queue would remove what the mark asks about.
- **Load:** 500 commits a second, each promising one job for a random small workspace, and at least 500 jobs a second for the large one. With one workspace, all of it is for the large one.
- **1,000 per second sustained:** each of the 30 minutes has at least 60,000 finished jobs. One slower minute is a miss.
- **Wait:** from the moment the outbox row is written to the claim, so the relay counts too. p95 over all jobs of small workspaces in the 30 minutes. With one workspace there is no small one, and this part does not apply.
- **Worker kills:** four workers with 8 claimers each. Every 60 seconds a random one is ended in the middle of its work, without a chance to give anything back, and a new one starts. Its jobs stay in the count of the wait.
- **Lane counts:** at the end the load stops, and 75 seconds later every lease has run out. Then the two counts of each lane must equal the jobs that are there. One wrong lane is a miss.

### Q-BEH-4

- **1,000,000 jobs** in 1,000 workspaces, all there at the start. 8 claimers on each node. It ends when no job is left, or after 3 hours, which is a miss.
- **Node kills:** every 60 to 120 seconds a random node gets a hard stop (`SIGKILL`) and starts again after 5 seconds. The next one waits until all three are in step again, because two missing nodes stop a cluster by design. At least 10 kills, otherwise the run is repeated with more jobs.
- **A valid token:** from the moment the database confirmed the claim to the worker until the job was finished with it or the 60 seconds were over. Two such periods of one job that overlap are a miss. They come from what the workers were told, not from the row, because a row can hold only one token.
- **Slow workers:** one claim in 1,000 waits 65 seconds before it finishes. If another worker has the job by then, finishing must be refused.
- **Lost:** a job that is neither finished nor waiting. Counted on each of the three nodes, and all three must agree. A job that is finished twice is counted and reported as well.
- **An answer that never came** is not a claim for the worker. Its jobs wait for the end of the lease.

### Q-SHR-4

- **The queue** is Redis 7 as long as no image of Valkey is on the test computer. The trial uses only lists and simple keys, which both have. The report names the one that ran.
- **Two runs,** on PostgreSQL 16 and MariaDB 11.8, because the mark names no database. Each lasts 2 hours after 5 minutes of warm-up.
- **7 days of simulated volume:** 500 jobs a second for 7 days are 302,400,000 completed rows. They are there from the start, with completion times spread evenly over the last 7 days. What gets older than 7 days is deleted all the time, about 500 rows a second.
- **Relay p95:** from the writing of the outbox row until Valkey has the job. It is calculated for each of the 24 periods of 5 minutes, and "stays" means that none of them reaches 1 second.
- **Table size is stable:** the size of the outbox with its indexes, on the disk, grows from the 30th minute to the end by at most a quarter of what the rows that were added in this time take. A share of the whole table would be no test: the new rows are only about 1% of it, so it would pass even if no space were ever used again. The number of rows is reported beside it.
- **Cleaning on PostgreSQL:** the outbox has its own setting, to clean after 1,000,000 dead rows. The default waits for a fifth of the table, here 60 million, and two hours make about 11 million. So with the default the result is known without a run: no space is used again in that time. The setting belongs to the table and needs no special rights.
- **Erase:** after the 2 hours the workers stop for 60 seconds, so that about 30,000 jobs are in the queue. Then all data in Valkey is deleted. The relay notices that a mark it had left there is gone, and sends every outbox row again that is not completed.
- **Every unfinished job completes:** within 10 minutes each job that was ever confirmed to a client is completed.

### Q-CON-7

- **Three runs** of 10 minutes after one minute of warm-up: PostgreSQL 16, MariaDB 11.8, and the cluster with all writes on one node (DAT-15).
- **Load:** 1,000 transactions a second start at fixed times, in one workspace, each on one of 10,000 records. Each stays open for a random time of 0 to 500 ms, and one in 100 for 2 to 5 seconds. If less than 990 a second are confirmed on average, the load was not reached and the run does not count.
- **Missing or duplicate:** a reader follows the feed by position, as a consumer does, and never looks back. On the cluster it reads from another node. What it saw must be exactly what was confirmed, each event once. A transaction without an answer may be there or not, but not twice.
- **Within 1 second:** from the confirmation of the commit until the transaction that gave the position was confirmed.
- **Reported beside it, not judged:** how often two versions of one record have their positions in the wrong order. The design promises that order.

### What is counted first, on a computer that does other work

Fixed on 2026-12-23, before the first run on a server. Whether something is missing or there twice does not depend on how quiet the computer is. So these parts run first, and the parts with a time later:

- **Smaller servers:** 4 CPUs for a single server, and three times 1.33 CPUs with 5 GB and a buffer of 2 GB for the cluster. A slow server gives more overlaps in time, not fewer.
- **Q-BEH-4** runs whole. Its mark has no time but the 3 hours.
  The first run had 1,000,000 jobs and was over after 15 minutes, with 2 kills: a node needs up to 6 minutes until it is in step again. So it does not count, and the run is repeated with 4,000,000 jobs. Whatever comes out, both are reported.
- **Q-CON-7:** missing and duplicate events, in runs as long as the real ones. One missing or duplicate event is a miss for good. None is a result only if the load was reached. If it was not, the run says nothing yet, and the later one with times decides.
- **Q-BEH-3:** the count of each lane after worker kills, and beside it that no job is lost, finished twice, or wrongly marked in the outbox. One run for each database, with 100 workspaces, the whole backlog, 10 minutes and a kill every 20 seconds. A wrong lane is a miss for good. Correct lanes are a result for these runs, and the nine long ones count them again.
- **Every time in these runs is left out,** also a good one.
- **A fault that is not noticed** in the first run is tried up to five times, and the number is reported.

### Tests of the test

Each fault is built in on purpose and must be noticed. If it is not, that part is "not tested".

| Question | Fault                                                                 | Must show            |
| -------- | --------------------------------------------------------------------- | -------------------- |
| Q-BEH-3  | The sweep gives back jobs without correcting the count of the lane    | Wrong lanes          |
| Q-BEH-3  | One list for all workspaces in the order of arrival, instead of lanes | A wait over 1 second |
| Q-BEH-4  | A claim does not look whether the job is still free                   | Two valid tokens     |
| Q-BEH-4  | One finished job is taken out of the result                           | A lost job           |
| Q-SHR-4  | The outbox row is deleted as soon as Valkey has the job               | Jobs never completed |
| Q-CON-7  | The position is taken inside the transaction, before the commit       | Missing events       |

## Results

### Q-BEH-4: met

MariaDB 11.8.10, three Galera nodes, 1.33 CPUs and 5 GB each, 8 claimers on each node, on a computer that did other work.

| Part of the mark                      | First run, 1,000,000 jobs | Second run, 4,000,000 jobs | Met |
| ------------------------------------- | ------------------------- | -------------------------- | --- |
| No job has two valid tokens at once   | 0                         | 0                          | Yes |
| No job is lost, counted on each node  | 0, 0, 0                   | 0, 0, 0                    | Yes |
| Random node kills, at least 10        | 2: does not count         | 21                         | Yes |
| All done within 3 hours               | 919 seconds               | 2,170 seconds              | Yes |
| Jobs that were finished twice         | 0                         | 0                          |     |
| Jobs that were claimed more than once | 485                       | 4,300                      |     |
| Late workers that were refused        | 345                       | 3,000                      |     |

- **No second claim** was confirmed while a first one was valid. Most second claims followed a worker that was slow on purpose; the others followed a stopped node.
- **After a hard stop** a node was in step again before the next stop, each time in less than 5 minutes in the second run. In the first run it once took longer: the node that gave its data to the stopped one had fallen behind by itself.
- **Collisions:** a transaction of a worker was repeated about 135,000 times for 200,000 confirmed claims of the second run, up to 20 jobs each. Nothing got wrong by it, but it is work that a cluster with claimers on every node costs.
- **Both faults were noticed at the first try:** a claim that does not look whether the job is free gave 598,700 overlapping tokens, and one job taken out of the result was missing on each node.

### Q-CON-7: failed on MariaDB as it was built, with a cause and a change that helps

11 minutes for each run, on a computer that did other work, so only what is counted is a result. "Confirmed" are commits that the client was told about.

| Run                                   | Confirmed | Load reached | No event at the end | Twice | Met |
| ------------------------------------- | --------- | ------------ | ------------------- | ----- | --- |
| PostgreSQL 16                         | 660,012   | Yes          | 0                   | 0     | Yes |
| MariaDB 11.8, as built                | 657,611   | Yes          | 602,015             | 0     | No  |
| MariaDB 11.8, with the change below   | 660,032   | Yes          | 0                   | 0     | Yes |
| Galera as built, only for 70 seconds  | 56,507    | No, 721/s    | 0                   | 0     | Says nothing |

- **What happened:** the relay stood still. Repeated and watched, it had numbered 782 commits after 90 seconds, and more than 80,000 waited. The commits were late and not lost: their rows were still in the outbox.
- **The cause:** the relay marks its rows with `UPDATE outbox ... WHERE id IN (500 IDs)`. While the table is small, MariaDB reads all of it instead of looking the IDs up. It then waits for each row that a transaction has not saved yet, although it is none of the 500. With 1,000 new rows a second at the end of the table, it never arrives there. The plan of a statement does not change while it runs, so it also stays like this when the table has grown.
- **Measured on a table that nobody else uses:** with 500 IDs, it reads all of a table of 600 to 2,000 rows, and looks the IDs up from 5,000 rows on. `SELECT ... FOR UPDATE` does the same.
- **The change:** `UPDATE outbox FORCE INDEX (PRIMARY) ...`. With it, the IDs were looked up at every size.
- **The cluster shows the same sign:** in its short run, the positions came up to 73 seconds late. That fits the same cause, but nobody has looked yet, and the change was not tried there.
- **The load of the computer is not the cause:** the small table gives the same plan without any load.
- **The fault** that was built in was noticed on both at the first try: 64,422 missing events on MariaDB.

**Reported beside it: the order of the versions of one record.** 56 times on PostgreSQL and 108 times on MariaDB, two versions of one record had their positions in the wrong order. The relay sorts each batch by the ID, and the ID was made before the transaction waited for the record. So whoever waited has the older ID and the newer version. S-060 promises the order of the versions.

Tried once more on MariaDB 11.8, for 5 minutes and with the changed relay: the ID was made after the transaction had the lock on the record. Of 297,700 confirmed commits, none was in the wrong order; at the rate of the first run it would have been about 49. No event was missing or there twice. 2,307 further transactions got no connection, because the computer was busy. All IDs came from one computer and so from one clock. With several app servers, the order would also depend on how well their clocks agree, and that was not tried.

### Q-BEH-3: lanes correct on PostgreSQL, the rest not run yet

100 workspaces, a backlog of 1,000,000 jobs, 10 minutes, a kill every 20 seconds. Times of this run are left out.

| Database      | Wrong lanes | Lost | Done twice | Kills | Jobs given back |
| ------------- | ----------- | ---- | ---------- | ----- | --------------- |
| PostgreSQL 16 | 0           | 0    | 0          | 29    | 532             |

- **To look at in the timed runs:** 7 of 301,580 jobs of small workspaces were not claimed when the load stopped, and were counted as waiting. None was lost.
- **The fault was noticed at the first try:** 12 wrong lanes on PostgreSQL, 13 on MariaDB 11.8.
- **Not run yet:** this count on MariaDB 11.8 and 12.3, and the nine runs of 30 minutes.

### Q-SHR-4

Not run yet.

## What was not tested, and why

To be written after the run. Known now: all servers share one computer and one disk, so the network between the nodes is faster than a real one. A hard stop of a process is no power failure.
