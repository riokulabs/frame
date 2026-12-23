# Spike: where do fields added by another plugin live?

Decision: FND-13 Result: failed Date: 2026-12-23

## Question and pass mark

Q-FND-2. Where do fields added by another plugin live?

> On a 10-million-row table in PostgreSQL 16, MariaDB 11.8 and three-node Galera, add 5 columns under load, then compare 100 added columns with side tables. Pass: writes blocked for less than 1 second, and list p95 at most 10% slower than without added columns. If it fails, use one side table per plugin.

How the mark is read, fixed before the first run:

- **Writes blocked:** the longest time any single write took, from when it was due, while the columns were added. Every try must stay under 1 second.
- **Load:** 200 short write transactions and 50 lists per second. A long open transaction is measured too, and reported apart.
- **List p95:** the same list, returning the same fields, on the table with 100 added columns against the table without. Both with the added columns empty and with every one filled. Both must stay within 10%.
- **The list:** first page of 50 tickets of one team and one status, newest first, all fields of the ticket except the added ones. Workspaces are picked by size, so large ones are read more often. It is measured twice, and both must pass: over all workspaces (the table with filled fields is larger than the memory of the database), and over 20 small and middle workspaces that always fit in memory.

## What was run

- PostgreSQL 16.16 and MariaDB 11.8.10, each in a container. PostgreSQL has 4 GB of shared buffers, MariaDB a buffer pool of 8 GB. The client is Node.js 24.
- 10 million tickets in 1,000 workspaces of very different size. Five plugins with 20 fields each: a number, an option, a yes/no, a time and a text of six words, four times.
- The tables: plain; with 100 empty added columns; with the first 5, 10, 20, 50 and 100 added columns filled; and one side table per plugin, with every row filled. In PostgreSQL the plain table takes 3.1 GB, with 5 filled columns 3.8, 10: 4.6, 20: 6.2, 50: 11 and 100: 19 GB, indexes not counted. The table with 100 empty columns is the one that took the test writes, so it grew to 5.0 GB in PostgreSQL. That may be part of its result.
- Adding: 100 columns in 20 steps of 5, by turns as five statements and as one, under 200 writes and 50 lists per second. A statement waits at most 3 seconds for its lock and then tries again.
- Lists: 4 connections, after a warm-up with 32. The plain table is measured right before each other table, so that both meet the same load of the computer. Two rounds over all workspaces, eight over the small ones.
- **Not quiet:** other work ran on the computer. During the rounds over all workspaces the load was between 13 and 164. The plain table against itself differed by -28 to +56% there, and by 9 and 13% (middle of eight rounds) for the small workspaces. Smaller differences than these show nothing.

## Results

| Part of the mark | PostgreSQL 16 | MariaDB 11.8 | Galera |
| --- | --- | --- | --- |
| Longest write while adding columns, less than 1 s | 0.07 s: met | 0.35 s: met | not run |
| List p95, 100 empty columns, all workspaces, at most +10% | +61 and -30%: no clear answer | +21 and +18%: no clear answer | not run |
| List p95, 100 filled columns, all workspaces, at most +10% | +203 and +420%: **missed** | +325 and +107%: **missed** | not run |
| List p95, 100 empty columns, small workspaces, at most +10% | -8%: met | -6%: met | not run |
| List p95, 100 filled columns, small workspaces, at most +10% | +3%: met | -4%: met | not run |

The two longest writes are the longest of the whole run. No write failed or had to be repeated.

**The test can fail.** A change that rewrites the table made writes wait 113 s in PostgreSQL and 2.7 s in MariaDB.

**A long open transaction stops the writes.** Adding a column waits for it, and all writes and lists wait behind the change. With a read open for 2 s, writes waited 1.8 s on both databases. With one open for 8 s they waited 3.0 s, which is the lock limit, and the change needed two more tries.

### How many filled columns

List p95 against the plain table measured right before, returning only the ticket's own fields:

| Filled columns | PostgreSQL, all workspaces | MariaDB, all workspaces | PostgreSQL, small | MariaDB, small |
| --- | --- | --- | --- | --- |
| 5 | +11, +13% | -23, -19% | -4% | -3% |
| 10 | +84, +203% | +2, -34% | +91% | +44% |
| 20 | +16, +72% | +42, +159% | +6% | +8% |
| 50 | +326, +92% | +106, +12% | +16% | +11% |
| 100 | +203, +420% | +325, +107% | +3% | -4% |

10 columns look worse than 20 in three of the four sets. The cause is not known.

### Added columns against side tables

List p95 against the plain list. "Show" says which added fields the list returns as well.

| What the list shows | PostgreSQL, all | MariaDB, all | PostgreSQL, small | MariaDB, small |
| --- | --- | --- | --- | --- |
| Columns: 1 field of each of 5 plugins | +180, +265% | +106, +391% | +54% | +12% |
| Columns: all 100 fields | +847, +398% | +596, +784% | +625% | +470% |
| Side tables: 1 field of 1 plugin | +79, +175% | -13, +6% | +68% | +51% |
| Side tables: 1 field of each of 2 | +271, +384% | -25, +85% | +70% | +63% |
| Side tables: 1 field of each of 3 | +1652, +597% | +71, +50% | +85% | +98% |
| Side tables: 1 field of each of 5 | +2023, +2471% | +1168, +2161% | +464% | +203% |

An earlier run, with three steady windows per table, showed the same order. For five fields of one plugin over all workspaces, p95 was 7.0 ms with columns and 4.0 ms with a side table in PostgreSQL, and 4.7 against 1.2 ms in MariaDB. For one field of each of five plugins it was 11.5 against 46.4 ms, and 4.1 against 20.0 ms.

## What was not tested, and why

- **Galera:** not run yet.
- Lists that filter or sort by an added field, writes to side tables, and a database with more memory for the same data.

## What this means

- **Adding columns is safe** on both databases, if no transaction stays open for long. The lock limit decides how long writes can stand still: with 3 s it is above the mark, so it would have to be below 1 s.
- **100 filled columns miss the mark on both databases** when the data does not fit in memory. When it does, they cost nothing that this test can see. That fits a cost that comes from larger rows, so fewer of them stay in memory, and not from the number of columns. The test does not separate the two.
- **How many filled columns are fine:** PostgreSQL is just above 10% with 5 columns, in both rounds. MariaDB shows no loss with 5, and no clear loss with 10. From 20 on neither stays within 10%. In small workspaces that fit in memory, 100 are fine. The limits at 5, 10 and 20 rest on two rounds under load.
- **Reading more fields costs more than having them.** In small workspaces, 100 filled columns cost nothing until the list returns them all: then +625 and +470%. A list should name the fields that it needs.
- **The fallback, one side table per plugin, misses the 10% too,** as soon as the list shows a field from one: in small workspaces +68 and +51% with a single plugin. A list that shows no added field reads the plain table and loses nothing.
- **Where side tables lose:** for one plugin they are faster than 100 filled columns over all workspaces, on both databases. With one field of each of five plugins they are far slower, on both and in both sets. In between, PostgreSQL turns at two to three plugins and MariaDB between three and five.
- Options, without a decision: columns with a limit on how many are filled or how large they are; columns for fields that lists show and a side table for the rest; or another mark, for example a limit in milliseconds.

## How to repeat it

1. Fill the plain table and the five side tables from fixed formulas, so that both databases hold the same rows. Copy the table with 100 filled columns to make those with 5, 10, 20 and 50. Update the statistics.
2. Start the writes and lists at a fixed rate, and count the time of each from the moment it was due. Then add the columns. In MariaDB ask for `ALGORITHM=INSTANT`, so that a slower way is refused.
3. A write changes or adds one ticket and adds a commit record, a change and an outbox row, in one transaction.
4. For the lists, pick the workspace by its number of tickets, and team and status at random. Warm each table with 32 connections, then measure with 4, the plain table first each time.
