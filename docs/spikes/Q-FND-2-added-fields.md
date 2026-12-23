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

- PostgreSQL 16.16 and MariaDB 11.8.10, each in a container with 4 CPUs and 14 GB of memory. PostgreSQL has 4 GB of shared buffers, MariaDB a buffer pool of 8 GB. The client is Node.js 24, in a container with 2 CPUs and 4 GB.
- 10 million tickets in 1,000 workspaces of very different size. Five plugins with 20 fields each: a number, an option, a yes/no, a time and a text of six words, four times.
- The tables: plain; with 100 empty added columns; with the first 5, 10, 20, 50 and 100 added columns filled; and one side table per plugin, with every row filled. In PostgreSQL the plain table takes 3.1 GB, with 5 filled columns 3.8, 10: 4.6, 20: 6.2, 50: 11 and 100: 19 GB, indexes not counted. The table with 100 empty columns is the one that took the test writes, so it grew to 5.0 GB in PostgreSQL. That may be part of its result.
- Adding: 100 columns in 20 steps of 5, by turns as five statements and as one, under 200 writes and 50 lists per second. A statement waits at most 3 seconds for its lock and then tries again.
- Lists: 4 connections, after a warm-up with 32. The plain table is measured right before each other table, so that both meet the same load of the computer. Two rounds over all workspaces, eight over the small ones.
- **Two runs over all workspaces.** During the first, about 20 test databases and container tests of other work, and full test runs, used the same computer. The load was between 13 and 164, on 32 threads. Its numbers for 5, 10 and 20 columns made no sense together, so the tables that decide were measured again, with the same script and mark. No other test, build or database ran then: this was checked every few seconds. The load was between 2.7 and 12.9, and one leftover process used one thread, in both runs. **The quiet run counts.** The first one stands below, too.
- **What counts as a difference:** in the quiet run, the plain table against itself differed by +6 and -4% on PostgreSQL, and by -9 and +31% on MariaDB, where a list takes less than 1 ms. In the first run it was -28 to +56%. Smaller differences than these show nothing.
- **The small workspaces show only large differences.** They were measured once, in eight rounds at a load between 10 and 36, and on both databases at the same time. The plain table against itself differed by 9 and 13% in the middle of the rounds, but single rounds of the tables with filled columns lie between -62 and +350%. So these numbers cannot decide about 10%.
- **Earlier list runs that do not count:** before the first run, lists were measured with another script, at a load between 12 and 48. It took one table after the other, and the plain one only at the start and the end, so a changing load hit some tables and not others. In a first try the warm-up of 5 seconds was too short as well. With 100 filled columns and all workspaces, p95 was 207% slower on PostgreSQL and 133% on MariaDB there, so it points the same way.

## Results

| Part of the mark                                             | PostgreSQL 16                                  | MariaDB 11.8                                       | Galera  |
| ------------------------------------------------------------ | ---------------------------------------------- | -------------------------------------------------- | ------- |
| Longest write while adding columns, less than 1 s            | 0.07 s: met                                    | 0.35 s: met                                        | not run |
| List p95, 100 empty columns, all workspaces, at most +10%    | +5 and -4%: met                                | +11 and 0%: one round just above, within the noise | not run |
| List p95, 100 filled columns, all workspaces, at most +10%   | +130 and +209%: **missed**                     | +304 and +282%: **missed**                         | not run |
| List p95, 100 empty columns, small workspaces, at most +10%  | -8%: no clear answer                           | -6%: no clear answer                               | not run |
| List p95, 100 filled columns, small workspaces, at most +10% | +3%, rounds from -41 to +207%: no clear answer | -4%, rounds from -62 to +51%: no clear answer      | not run |

The two longest writes are the longest of the whole run. No write failed or had to be repeated.

**The test can fail.** A change that rewrites the table made writes wait 113 s in PostgreSQL and 2.7 s in MariaDB.

**A long open transaction stops the writes.** Adding a column waits for it, and all writes and lists wait behind the change. With a read open for 2 s, writes waited 1.8 s on both databases. With one open for 8 s they waited 3.0 s, which is the lock limit, and the change needed two more tries.

### How many filled columns

List p95 against the plain table measured right before, returning only the ticket's own fields. Two rounds each, over all workspaces, and the middle of eight rounds for the small ones:

| Filled columns | PostgreSQL, quiet | MariaDB, quiet | PostgreSQL, first run | MariaDB, first run | PostgreSQL, small | MariaDB, small |
| -------------- | ----------------- | -------------- | --------------------- | ------------------ | ----------------- | -------------- |
| 5              | +4, -1%           | -1, -18%       | +11, +13%             | -23, -19%          | -4%               | -3%            |
| 10             | -2, +3%           | +31, +7%       | +84, +203%            | +2, -34%           | +91%              | +44%           |
| 20             | -6, -3%           | +1, -5%        | +16, +72%             | +42, +159%         | +6%               | +8%            |
| 50             | +29, +111%        | -8, -4%        | +326, +92%            | +106, +12%         | +16%              | +11%           |
| 100            | +130, +209%       | +304, +282%    | +203, +420%           | +325, +107%        | +3%               | -4%            |

In the quiet run, a list with 100 filled columns took 4.3 and 5.4 ms at p95 on PostgreSQL and 3.4 and 3.1 ms on MariaDB, against 1.8 and 0.8 ms for the plain table.

The small workspaces do not decide here: 10 columns look much worse than 5, 20, 50 and 100 there (+91 and +44%), and the rounds for 10 lie between -28 and +350% on PostgreSQL and between -36 and +174% on MariaDB.

### Added columns against side tables

List p95 against the plain list. "Show" says which added fields the list returns as well. Only two of these lines were measured again in the quiet run. The others come from the first run, so only large differences mean something.

| What the list shows                               | PostgreSQL, all | MariaDB, all  | PostgreSQL, small | MariaDB, small |
| ------------------------------------------------- | --------------- | ------------- | ----------------- | -------------- |
| Side tables, **quiet**: 1 field of 1 plugin       | -4, -13%        | +5, +22%      |                   |                |
| Side tables, **quiet**: 1 field of each of 3      | +92, +55%       | +130, +111%   |                   |                |
| Side tables: 1 field of 1 plugin                  | +79, +175%      | -13, +6%      | +68%              | +51%           |
| Side tables: 1 field of each of 2                 | +271, +384%     | -25, +85%     | +70%              | +63%           |
| Side tables: 1 field of each of 3                 | +1652, +597%    | +71, +50%     | +85%              | +98%           |
| Side tables: 1 field of each of 5                 | +2023, +2471%   | +1168, +2161% | +464%             | +203%          |
| Columns: 1 field of each of 5 plugins, 100 filled | +180, +265%     | +106, +391%   | +54%              | +12%           |
| Columns: all 100 fields                           | +847, +398%     | +596, +784%   | +625%             | +470%          |

## What was not tested, and why

- **Galera:** not run yet.
- Small workspaces on a quiet computer. The mark for them is neither met nor missed.
- Side tables of two and five plugins, and lists that show added columns, on a quiet computer.
- Between 20 and 50 columns on PostgreSQL, and between 50 and 100 on MariaDB.
- Lists that filter or sort by an added field, writes to side tables, and a database with more memory for the same data.

## What this means

- **Adding columns is safe** on both databases, if no transaction stays open for long. The lock limit decides how long writes can stand still: with 3 s it is above the mark, so it would have to be below 1 s.
- **100 filled columns miss the mark on both databases** when the data does not fit in memory. When it does, no large loss shows, but the test is too coarse there to say that it stays within 10%. Empty columns cost nothing visible. That fits a cost that comes from larger rows, so fewer of them stay in memory, and not from the number of columns. The test does not separate the two.
- **How many filled columns are fine,** with data larger than the memory: up to 20 on both databases, with no loss beyond the noise of the quiet run. With 50, PostgreSQL misses the mark (+29 and +111%), and MariaDB shows no loss. With 100 both miss it. So the limit lies between 20 and 50 on PostgreSQL and between 50 and 100 on MariaDB. For small workspaces in memory this is not shown: 10 columns were +91 and +44% there, with rounds that scatter too much to trust. All this holds for these fields and this memory: at 20 columns the PostgreSQL table is twice as large as the plain one, at 50 more than three times.
- **Showing many fields costs more than having them.** In small workspaces, a list that returns all 100 fields was +625 and +470% slower, and in every single round at least 170%. Without returning them, no such loss shows.
- **The fallback, one side table per plugin,** stays near the mark with one plugin in the list over all workspaces, and misses it with three, on both databases. In small workspaces the test cannot decide about one plugin (+68 and +51%, rounds from -20 to +323%). With five the loss is large there too. A list that shows no added field reads the plain table and loses nothing.
- **Where side tables lose against 100 filled columns:** by the quiet run, not yet with three plugins: +92 and +55% against +130 and +209% on PostgreSQL, +130 and +111% against +304 and +282% on MariaDB. With five plugins they are far slower, but that is known only from the first run. Against up to 20 filled columns, side tables of three plugins lose on both.
- Options, without a decision: columns with a limit on how many are filled or how large they are; columns up to that limit and a side table for the rest; or another mark, for example a limit in milliseconds.

## How to repeat it

1. Fill the plain table and the five side tables from fixed formulas, so that both databases hold the same rows. Copy the table with 100 filled columns to make those with 5, 10, 20 and 50. Update the statistics.
2. Start the writes and lists at a fixed rate, and count the time of each from the moment it was due. Then add the columns. In MariaDB ask for `ALGORITHM=INSTANT`, so that a slower way is refused.
3. A write changes or adds one ticket and adds a commit record, a change and an outbox row, in one transaction.
4. For the lists, pick the workspace by its number of tickets, and team and status at random. Warm each table with 32 connections, then measure with 4, the plain table first each time.
