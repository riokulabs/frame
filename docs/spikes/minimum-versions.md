# Spike: do the measured results hold on the minimum versions?

Decision: DAT-19, DAT-21, DAT-22 Result: failed Date: 2026-12-23

The semantics are identical on all four versions. The mark for speed is missed: 40 of 160,000 first pages took over 10 ms at the client. None did in the database, where the slowest took 4.1 ms. The speed runs were made twice, because other work disturbed the first set. Both sets miss the mark in the same way, and the second one counts.

## Question and pass mark

Q-DAT-10. Do the measured results hold on the final minimum versions?

> Run the same benchmark and semantics scripts on MariaDB 11.8 and 12.3 and PostgreSQL 16 and 18. Pass: identical semantics and no first-page query over 10 ms on the same data.

How the mark is read:

- **The same scripts:** the first scripts were not kept. They are built again from what the decisions say, and run unchanged on all four servers.
- **Identical semantics:** every condition gives the same records on all four servers and in memory, every sorted list has the same order, both forms of a layered read give the same rows, and the write rules (version, `edit_version`, conflict, repeat) end in the same values. One difference is a miss.
- **First page:** no single query over 10 ms, as the client measures it, on 200,000 documents. The first version of this report read the mark as the 95th percentile. The review refused that, and all speed runs were made again.

## What was run

- PostgreSQL 16.16 and 18.6, MariaDB 11.8.10 and 12.3.4: the official images, each in its own container with 2 CPUs and 4 GB, 1 GB of it for the database's cache. One client on Node.js 24, on the same computer (a desktop with 32 threads).
- **Semantics:** 3,000 records with difficult values (accents, case, spaces at the end, emoji, `%`, `_` and `\`, empty text, whole numbers up to 2^53 - 1, times around the change to summer time, decimals, null). 4,000 generated conditions, nested up to four deep, compared with an evaluator in memory. Ten sorted lists, read in pages by cursor. The write rules, with ten connections at once.
- **Speed:** 200,000 documents in 243,828 rows and three layers, and 100,000 records for the access rule. Eight kinds of first page with 25 records, 1,000 queries of each kind after 50 to warm up, one query at a time and one server at a time. Five runs on each server, each run with other values. That makes 160,000 measured queries in a set, and there are two sets.
- **Two clocks:** the client measured each query. Each server logged the time of every query, and the two were joined by their order. The counts agree in all 40 runs. In a few queries on MariaDB the server's time is longer than the client's: 11 in the second set, by 0.13 ms at most, and 243 in the first, by 1.35 ms at most. The server probably still counts after the last bytes are sent; that was not checked.
- **Why there are two sets:** during the first one, two other databases and several full test runs of this repository ran on the same computer, and between them they overlapped every one of the five runs. The load fell from 28 to 8. So all five runs were made again, with the same script, data and mark. It was settled before the start that the second set counts, whatever it says, and that there is no third.
- **The second set:** no other test, build or database ran. This was checked before each run, and the load was written down every 5 seconds: between 3.1 and 6.2, on 32 threads. One process left over from earlier work used one thread all the time, in both sets. The four databases had been started again, so each got one run that does not count, to warm up.

## Results

| Part of the mark                                      | Result                                                                                                                                                        | Met    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Identical semantics                                   | 4,000 of 4,000 conditions and 10 of 10 lists equal to memory. The script's whole output, with the write rules, is the same on all four servers, byte for byte | yes    |
| Both forms of a layered read                          | the same 49,782 rows on all four. In each run, the first pages hold the same rows on all four                                                                 | yes    |
| No first page over 10 ms, at the client               | 40 of 160,000 took longer: 17 on PostgreSQL 16, 21 on PostgreSQL 18, 1 on MariaDB 11.8, 1 on MariaDB 12.3. The slowest took 35.43 ms                          | **no** |
| The same by the servers' own clocks (beside the mark) | none of 160,000. The slowest took 4.09 ms                                                                                                                     |        |

The second set. Each cell: worst 95th percentile of the five runs at the client / slowest query at the client / slowest query in the database, in ms.

| First page                     | PostgreSQL 16       | PostgreSQL 18       | MariaDB 11.8        | MariaDB 12.3        |
| ------------------------------ | ------------------- | ------------------- | ------------------- | ------------------- |
| Published only                 | 0.58 / 31.10 / 0.33 | 0.59 / 35.43 / 0.36 | 0.86 / 17.01 / 0.87 | 0.86 / 11.60 / 0.95 |
| Three layers                   | 0.61 / 8.07 / 0.61  | 0.71 / 8.01 / 0.64  | 1.36 / 2.14 / 1.50  | 0.82 / 1.56 / 1.14  |
| Three layers, newest first     | 0.66 / 6.06 / 0.56  | 0.87 / 6.12 / 0.67  | 0.84 / 3.49 / 1.18  | 1.09 / 3.47 / 1.48  |
| Three layers, one owner rule   | 0.69 / 5.81 / 0.76  | 0.80 / 6.38 / 0.92  | 1.28 / 2.18 / 1.85  | 1.67 / 4.00 / 4.09  |
| Set live                       | 0.61 / 13.68 / 0.61 | 0.65 / 14.50 / 0.59 | 0.75 / 2.29 / 1.66  | 0.73 / 1.33 / 0.99  |
| Page after a cursor            | 0.52 / 8.64 / 0.32  | 0.52 / 8.47 / 0.30  | 0.59 / 1.27 / 0.56  | 0.56 / 1.96 / 1.76  |
| 50 access conditions           | 0.82 / 10.18 / 0.65 | 0.79 / 10.67 / 0.76 | 1.06 / 2.00 / 1.55  | 1.01 / 1.62 / 1.38  |
| 50 access conditions, by title | 0.70 / 9.93 / 0.82  | 0.71 / 10.66 / 0.87 | 1.48 / 3.41 / 2.93  | 1.54 / 2.65 / 2.31  |

**Where the time of the 40 went.** The database needed less than 0.5 ms for each of them. In 21, the client's own garbage collection (Node.js freeing memory) took more than 80% of the time. The other 19 are not explained: 18 of them are "published only", the first kind that a new client process runs.

**The first set, disturbed.** 47 of 160,000 took longer than 10 ms at the client, up to 100.49 ms: 23 on PostgreSQL 16, 23 on PostgreSQL 18, 1 on MariaDB 11.8. None did in the database, where the slowest took 6.47 ms. Garbage collection explains 24 of them, and 21 of the other 23 are "published only". The slow queries per run were 7, 10, 10, 10 and 10, against 5, 6, 13, 9 and 7 in the second set. So a quieter computer made the extremes smaller, and left nearly as many queries over 10 ms.

| First page                     | PostgreSQL 16        | PostgreSQL 18       | MariaDB 11.8        | MariaDB 12.3       |
| ------------------------------ | -------------------- | ------------------- | ------------------- | ------------------ |
| Published only                 | 0.94 / 42.32 / 0.36  | 0.58 / 30.19 / 1.17 | 1.75 / 20.70 / 1.29 | 1.35 / 9.09 / 4.14 |
| Three layers                   | 0.84 / 8.11 / 1.53   | 0.80 / 8.25 / 0.94  | 1.48 / 2.08 / 1.48  | 1.04 / 2.82 / 1.49 |
| Three layers, newest first     | 0.87 / 5.81 / 0.87   | 2.05 / 5.31 / 1.13  | 2.03 / 4.05 / 2.62  | 1.60 / 5.88 / 5.36 |
| Three layers, one owner rule   | 0.79 / 6.04 / 1.00   | 1.76 / 6.98 / 1.44  | 1.81 / 7.78 / 3.25  | 1.87 / 3.33 / 2.93 |
| Set live                       | 0.67 / 14.17 / 0.62  | 1.78 / 11.75 / 1.43 | 1.03 / 4.22 / 3.81  | 1.32 / 2.00 / 1.98 |
| Page after a cursor            | 0.55 / 100.49 / 0.26 | 1.30 / 9.12 / 0.39  | 0.65 / 1.32 / 0.99  | 1.04 / 2.64 / 1.61 |
| 50 access conditions           | 0.82 / 12.54 / 1.06  | 2.21 / 15.36 / 5.53 | 1.36 / 2.69 / 2.24  | 2.90 / 6.90 / 3.63 |
| 50 access conditions, by title | 0.88 / 10.19 / 1.26  | 2.10 / 12.26 / 4.27 | 1.73 / 2.84 / 2.33  | 3.88 / 6.51 / 6.47 |

**The tests can fail.** Without the two indexes for sorting by title, five of the eight kinds took 35 to 387 ms (20 queries each, PostgreSQL 16 and MariaDB 11.8). With a plain `<>` for "is not", 510 of 4,000 conditions differed from memory (PostgreSQL 16 and MariaDB 11.8). With a collation that ignores spaces at the end, 161 differed (MariaDB 12.3).

## What was not tested, and why

- The first test's own scripts and data: they were not kept. Both were built again, with the same number of documents and nearly the same number of rows (the first test had 244,000). So the times cannot be compared one by one with the first test.
- The cause of the 19 unexplained slow queries, and of the 23 in the first set.
- Many clients at once, data larger than the memory, and Galera. The mark does not ask for them.

## What this means

- **Proposal for the minimum versions:** keep PostgreSQL 16 and MariaDB 11.8. The results are the same on all four versions, and no version was slow in the database. Nothing here speaks for a newer minimum. The decision is open until the missed part of the mark is dealt with.
- **For the speed, somebody has to choose:** the mark as it is written cannot tell a slow database from a pause in the client. A mark on the database's own time would be met here. One on the client's time needs a share of queries, such as the 95th percentile (1.67 ms at worst here, 3.88 ms in the first set), or a client that does not pause. This report chooses neither.
- **`edit_version` must be written like this:** `SET edit_version = version + 1, version = version + 1`. On a record at version 9, both are 10 afterwards on all four servers. Two forms that look alike are wrong:

  | Statement                                               | `edit_version` on PostgreSQL 16 | on MariaDB 11.8 |
  | ------------------------------------------------------- | ------------------------------- | --------------- |
  | `SET edit_version = version + 1, version = version + 1` | 10                              | 10              |
  | `SET edit_version = version, version = version + 1`     | 9, wrong                        | 9, wrong        |
  | `SET version = version + 1, edit_version = version + 1` | 10                              | 11, wrong       |

  With 9, somebody who read the record at version 9 could overwrite the edit without a conflict. MariaDB gives 11 because it works from left to right with the new value. The code that writes records needs a test for this on both databases.

- "Is not" needs `IS DISTINCT FROM` on PostgreSQL and `NOT (a <=> b)` on MariaDB. Text needs `COLLATE "C"` and `utf8mb4_nopad_bin`.

## How to repeat it

1. Start the four servers with the limits above. PostgreSQL: `random_page_cost=1.1`. MariaDB: `READ COMMITTED` for each connection.
2. Conditions: one table with a number, a text, the same text folded (no accents, lower case), a yes/no, a time and a decimal, each null in about a fifth to a quarter of the records. Generate conditions from equal, not equal, less, greater, in, is null, starts with and contains, joined by and, or and not. Compare the IDs with the same condition in memory. Read the list sorted by each field except the yes/no, both ways, null lowest, 97 at a time by cursor.
3. Write rules: five connections edit with a check on `edit_version`, while five raise a counter that changes only `version`. A stale write that waited for a lock changes nothing. Of two transactions with opposite lock order, one is told to repeat.
4. Speed: a table with the key (workspace, document, layer). 99.5% of documents are published, about 20% have a draft, 2% have a version in a release, and 2% of rows have no title. Indexes on (workspace, layer, title, document), (workspace, layer, updated, document), (workspace, title, document) and (workspace, updated, document). On PostgreSQL the title is `NULLS FIRST`. A layered read takes a row only if `NOT EXISTS` finds no higher layer. The second form is `ROW_NUMBER()` for each document.
5. Access rule: 50 conditions on team, owner and region, joined by or, over 100,000 records, with indexes on (workspace, updated, id) and (workspace, title, id).
6. Use a new client process for each run, and other values in each run. PostgreSQL: `log_min_duration_statement` at 0, and add up parse, bind and execute. MariaDB: the slow query log with `long_query_time` at 0. Record the client's garbage collection with `PerformanceObserver`.
