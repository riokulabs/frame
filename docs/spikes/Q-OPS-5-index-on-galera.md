# Spike: how large may a table on Galera be for a new index?

Decision: OPS-11     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> At what table size does a Galera index need RSU?

> On three nodes with 4 cores each, build an index with TOI at 100,000, 1 million and 10 million rows under 200 writes per second. Pass: the limit is the largest size with a write pause under 2 seconds and no request error after retries. Use PostgreSQL 16 or MariaDB 11.8 as applicable.

How the mark is read, fixed before the first run:

- **Three nodes** of MariaDB 11.8 with Galera. The mark asks for 4 cores each, 12 in all. The limit for tests here is 8, so each node gets 2.5 and the result can only be "partly tested". A slower node makes the pause longer: a size that passes here should pass with 4 cores, a size that misses may still pass there.
- **The index** covers workspace, status, time and ID, as a list needs. It is built with `ALGORITHM=INPLACE`, three times for each size, and removed in between.
- **200 writes a second,** started at fixed times on node A whether or not the earlier ones are done. Half go to the table that gets the index, half to another one, because the pause is for the whole cluster. Each is a transaction of three statements.
- **Write pause:** the longest time between a planned start of a write and its commit, while the index is built and 5 seconds after. The longest gap between two commits is reported beside it.
- **Error after retries:** a write that failed 4 times: once, and after 3 repeats.
- **The limit** is the largest size at which all three builds met both. If none does, the answer is "below 100,000", and that is a result, not a miss of the experiment.
- **The test itself:** the same 20 seconds without an index build must show no pause over 0.5 seconds. Otherwise the load is too high for this computer, and the numbers say nothing about the index.
