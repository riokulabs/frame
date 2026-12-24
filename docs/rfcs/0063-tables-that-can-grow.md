# RFC 63: Tables that can grow

Status: accepted

Stories: none of its own. It keeps the promises of S-016, S-042, S-055 and S-076 when an app has been large for years

Decisions used: DAT-01, DAT-08, DAT-13, DAT-24, BEH-02, OPS-01, OPS-02, TEN-01 (Agreed); CON-09, SHR-04, TEN-08 (Recommended). SHR-06 needs a test and is not used

## What you see of it

As a developer, nothing. No line of your code changes, today or with 500 million changes a year. As the one who runs the app, two settings and a few commands:

```json
{
  "core": {
    "keepHistory": "13 months",
    "keepValues": "3 months"
  }
}
```

```
$ frame servers
web-1   2.4.0   web    10 connections   seen 4 s ago
web-2   2.4.0   web    10 connections   seen 9 s ago
jobs-1  2.3.1   jobs    5 connections   seen 2 s ago
25 connections at most. The database allows 97.

$ frame pause job "invoice.*" --for "2 hours" --why "The mail server is down"
$ frame refuse action invoice.import --for "1 day" --why "It fills the disk"
$ frame suspend company acme --why "Contract ended"
$ frame key new tokens
```

The commands are built with the command line. This page decides the tables below them, because a table with terabytes in it cannot get another key.

## 1. History by month

Each change of a record writes about 1.4 KB of history: who, when, which fields, the old and the new values. 15 changes a second are 520 million rows in 400 days. To remove them one by one is slow, and leaves holes in the files. To throw a whole month away takes a moment.

- **`sys_commit`, `sys_change` and `sys_change_values` are split by month,** by the time of the change. That time, `at`, goes into the primary key of all three, and `sys_change` gets the column. The three rows of one change have the same `at`, so they stand in the same month, and one finds the other without a search.
- **`migrate expand` makes the months,** always 24 ahead. Behind the last one is a part for everything later. So an app that nobody updates for three years still saves.
- **The app empties old months by itself,** each night, one month in one step. On PostgreSQL, its account gets the right to empty the months of these three tables, and still may not change or remove them. On MariaDB, the right to empty a month is the one to remove it, and the table with it. It could delete all rows before that already, so there is not more to lose than the table itself. Nobody has to run a command.
- **A month goes when its last day is old enough.** So values stay between 3 and 4 months, and entries between 13 and 14. These are the 90 and 400 days of today, in months.
- **An entry is there once for each version** because the record is locked while it is saved. The key no longer proves that alone, since it has the time in it. A test does.
- **`sys_record` keeps one row for each record,** so that an ID is never used twice. Before a month is emptied, the rows of those records go that were deleted in it and have nothing left.

What stays in one piece: the trash, long texts (`sys_change_large`), given IDs and repeat keys. They end after days, their rows are few, and small steps are enough.

## 2. Events

- **What code emits stands in the history:** `sys_commit` gets a column `events`. `sys_outbox` goes. So each change writes one row less, and an event is kept as long as the change that it belongs to.
- **`on` needs no table for events.** The jobs that follow are saved with the change.
- **Webhooks and live updates need an ordered list.** Their design brings it, in this shape:

| Table           | Holds                                                                                                         | Rows go                                |
| --------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `sys_feed_open` | Changes that have no position yet. Written with the change, only if the app has something that reads the feed | At once, when they get their position  |
| `sys_feed`      | Company, position, change, time. Split by month                                                               | After 30 days, like a month of history |
| `sys_feed_head` | One row for each company: its last position, and when                                                         | Never                                  |

A company has positions of its own. One count for all would be a row for which all wait, and would tie all companies to one database. A server asks once a second "which companies have moved?" and reads only those to which somebody listens. That is one question for each server, however many companies there are.

## 3. The servers

- **`sys_process` gets** `release`, `form`, `role`, `name`, `connections` and `started_at`. Each process writes its row at the start and every 15 seconds, and asks each time whether its release still fits the database. After 60 seconds without a sign it counts as gone. It stands beside the list of companies.
- **Silent does not mean gone.** After an outage of the database, every row is old and every server lives. So `contract` only trusts what it has watched: if a row is there and silent, it waits for 60 seconds and looks again. A server that stops takes its row away, so this costs time only after a crash. A server that could not write its sign for 60 seconds asks whether its release still fits before it does anything else.
- **The sign has a connection of its own,** the one that asks whether the database lives. Otherwise a server whose connections are all busy would look gone, just when it is needed.
- **It is used for** `frame servers`, for `contract`, which waits until no old release runs, for a warning when all processes together may open more connections than the database allows, and for each one's share of a limit.
- **Nobody is elected.** Where one is enough, such as looking each second for jobs that are due, the process that has run longest does it. For a moment two can think that they are the one. So this holds only for work that may happen twice. All other work takes a job, and a job has a token.
- **Tokens may have several keys.** `sys_token_key` gets an ID, `made_at` and `ends_at` for each. A new key seals from 60 seconds after it was made, when every server has read it. The old one counts until its end, so no customer has to replace a token. A key that leaked opens nothing: with it, a wrong token gets as far as the database, where its hash is missing. The app key gets the same with a setting `core.appKeyBefore`.

## 4. Switches

`sys_switch` has one row for each: what (a job, an action, a company), a name or a pattern such as `invoice.*`, what happens to it, until when, why, who and since when. Each server reads the open ones every 5 seconds. If the database cannot be asked, the last ones count.

| Switch              | What happens                                                                 |
| ------------------- | ---------------------------------------------------------------------------- |
| Pause a job         | It is parked when its turn comes, and goes on when the switch ends           |
| Refuse an action    | 503 with `system.switched_off` and `Retry-After`, before any code of it runs |
| Suspend a company   | The same for everything of it, also signing in. Nothing is removed           |
| Slow a company down | It gets fewer turns. This comes with the design for fair turns               |

Only somebody at the command line can set one, never a request. A row that ended stays for 13 months.

## 5. The time of a change

**All servers use the clock of the database,** without asking for each change. With every sign of life, a process reads the time of the database and notes how far its own counter is from it. The counter is the one that runs on evenly, also when somebody sets the clock of the server. So the servers differ by some milliseconds and no longer by what their clocks do. If counter and clock drift apart by more than a second, as after a pause of the machine, it asks again before the next change.

Two changes of one record can still have times in the other order, if the first waited longer to be saved. The version has always said which was first.

## 6. Where a company is

`sys_directory` gets a column `placement`, the name of an entry in the settings. An empty one means `main`. An entry names a server and the database for shared companies on it:

```json
{ "core": { "placements": { "eu-2": { "host": "db2.example.com", "database": "app" } } } }
```

`isolated` stays: a database of its own, in that placement. Until several servers are built, any entry besides `main` is refused. Only the column, and `placement` when a company is created, come now. The accounts, the list of companies, the servers, the keys and the switches stay in `main`.

## What each choice costs

| Choice                    | Costs                                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Months                    | Reading the history of one record takes 6 to 7 ms and no longer 1 to 2, see below. Saving takes the same time on PostgreSQL, and up to 3 ms more on MariaDB |
| No outbox                 | An event that code emits is kept as long as the history, and no shorter                                                                                     |
| A sign of life            | One small write every 15 seconds for each process: 13 a second with 200                                                                                     |
| Several keys              | A token is compared with 2 or 3 seals. That takes some microseconds                                                                                         |
| Switches                  | One small question every 5 seconds for each process, and up to 5 seconds until one works everywhere                                                         |
| The clock of the database | Nothing for each change. A wrong clock there is wrong for all, but the same for all                                                                         |
| `placement`               | One column. The work comes with the second server                                                                                                           |

## What we measured

3 million changes of one year, with their values, in one piece and by month, with 24 months ahead. While a month went, another connection saved about 50 changes a second. Each was one run, with 2 processors for the database, on a computer that other programs used.

|                                  | PostgreSQL 16, one piece | by month  | MariaDB 11.8, one piece | by month  |
| -------------------------------- | ------------------------ | --------- | ----------------------- | --------- |
| 250,000 changes go               | 28 s                     | **0.1 s** | not done after 160 s    | **0.1 s** |
| The slowest save beside it       | 106 ms                   | **9 ms**  | 884 ms                  | **64 ms** |
| 95 of 100 saves, alone           | 9.6 ms                   | 7.6 ms    | 11.1 ms                 | 14.3 ms   |
| The disk that comes back         | nothing                  | 8 %       | nothing                 | 12 %      |
| History of one record, 95 of 100 | 2.3 ms                   | 6.0 ms    | 1.3 ms                  | 7.2 ms    |

- **Three of our marks were met:** a month goes in under 10 seconds, no save beside it takes over 200 ms, and saving is at most 1.3 times as slow as in one piece. On MariaDB in one piece, the changes had no index by time, as today, so that number is worse than it has to be.
- **One was missed:** the history of a record in under 5 ms. The database looks into each month. We take it, because a person opens that page now and then, and no other request reads it. The numbers above are for a query that leaves out the months ahead. Without that they were 9.5 and 9.9 ms.
- **The rights hold on PostgreSQL:** the account of the app emptied a month, and was refused when it wanted to add a column or remove a month.

**Not tried:** a year of 500 million changes, and a long transaction that is open while a month goes. Slice 2 does both before it is done, with the same two marks.

## What we did not choose

- **Removing old rows in small steps.** RFC 24 tried it with 3 million, and it missed its marks. With 500 million a year, that is 1.4 million rows each night in each of three tables.
- **Months from the ID of the change,** which has the time in it. Then a wrong clock of one server decides in which month a row goes. The column costs 8 bytes.
- **Keeping one company's history longer than that of others.** A month goes for all. A company that needs ten years gets a database of its own.
- **A table of open events for each change, now.** It would be written and emptied for nobody. It is a new table, so it can come at any time. Only `events` in the history cannot come later.
- **The time in the statement that opens the transaction.** The code of an action knows the time before the transaction begins, and each new try has to have the same.

## What this changes

RFC 24 (keys, `events`, the outbox, "not split by month"), RFC 25 rules 44 and 45, RFC 19 rules 37 and 52, RFC 20 (settings), RFC 35 (`placement`), RFC 39 rule 2. Each follows with the slice that builds it.

## Order of building

|     | Slice                                                                                                      | Needs            |
| --- | ---------------------------------------------------------------------------------------------------------- | ---------------- |
| 1   | Keys with `at`, `events` in `sys_commit`, no outbox, months on both databases, `migrate expand` makes them |                  |
| 2   | Emptying a month, and the rows of `sys_record`                                                             | 1, the worker    |
| 3   | `sys_process`, the clock, the warning about connections                                                    | The sign of life |
| 4   | Several keys                                                                                               | 3                |
| 5   | `sys_switch`, and the commands                                                                             | 3                |
| 6   | `placement` in the list of companies                                                                       |                  |

Slices 1, 3, 4 and 6 come before the first release, because they change tables that will hold data. The table of slice 5 is a new one.
