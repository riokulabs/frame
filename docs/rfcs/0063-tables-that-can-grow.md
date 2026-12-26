# RFC 63: Tables that can grow

Status: accepted

Stories: none of its own. It keeps the promises of S-016, S-042, S-055 and S-076 when an app has been large for years

Decisions used: DAT-01, DAT-08, DAT-13, DAT-24, BEH-02, OPS-01, OPS-02, TEN-01 (Agreed); CON-09, SHR-04, TEN-08 (Recommended). SHR-06 needs a test and is not used

## What you see of it

As a developer, nothing. No line of your code changes, today or with 500 million changes a year. As the one who runs the app, two settings and a few commands:

```json
{
  "core": {
    "keepHistory": "400 days",
    "keepValues": "90 days"
  }
}
```

```
$ frame servers
web-1   2.4.0   web    11 connections   seen 4 s ago
web-2   2.4.0   web    11 connections   seen 9 s ago
jobs-1  2.3.1   jobs    6 connections   seen 2 s ago
28 connections at most. The database allows 97.

$ frame pause job "invoice.*" --for "2 hours" --why "The mail server is down"
$ frame refuse action invoice.import --for "1 day" --why "It fills the disk"
$ frame key new tokens
```

The commands are built with the command line. This page decides the tables below them, because a table with terabytes in it cannot get another key.

## 1. History by month

Each change of a record writes about 1.4 KB of history: who, when, which fields, the old and the new values. 15 changes a second are 520 million rows in 400 days. To remove them one by one is slow, and leaves holes in the files. To throw a whole month away takes a moment.

- **`sys_commit`, `sys_change` and `sys_change_values` are split by month,** by the time of the change. A month begins and ends in UTC. That time, `at`, goes into the primary key of all three, and `sys_change` gets the column. The three rows of one change have the same `at`, so they stand in the same month, and one finds the other without a search.
- **Long texts go with the values.** `sys_change_large` is split by month too, with the first day of the month in its key. A change writes a long text into its own month, unless it stands there already. So a month needs nothing from another one, and what `keepValues` says holds for all values.
- **The app makes the months by itself,** always 6 ahead: at the start, and each night. `migrate expand` makes the first ones. So it does not matter how long nobody updates an app. Behind the last month is a part for everything later. If fewer than 3 months are ahead, because making them failed, the log says so each night.
- **If rows stand in the part for later,** they move into their month when it is made, in the same step. That happens only after making months failed for half a year, or if the clock of the database was wrong. It takes as long as writing these rows once more, and changes wait meanwhile.
- **The app empties old months by itself,** each night, the oldest first and one month in one step: first the values and long texts, then the entries, then the commits. Nobody has to run a command. `migrate expand` takes away months that are empty and older than `keepHistory`. One that is not there counts as empty.
- **It may do these two things and nothing more.** `migrate expand` makes two procedures, `sys_add_month` and `sys_empty_month`. They run with the rights of the account for migrations. Each takes one of the four names and a day as a `date`, never a text that goes into a statement, and refuses everything else, also `NULL`. Making a month waits for the table for one second, because every save waits behind it. Then it gives up, and a later try follows. On MariaDB a save can wait for three seconds in one rare case: a long question begins just when the table is about to be divided. The first refuses more than a year ahead or ten years back, the second a month whose last day is less than 30 days ago. The account of the app may call them, and gets no other new right: it cannot empty, change or remove a table. So `database.account_too_strong` ([RFC 20](./0020-an-app-from-its-files.md) rule 47) stays as it is.
- **What is shown ends on the day.** Values are given for 90 days and entries for 400, as DAT-24 says. From then on no reading gives them to anybody. **They leave the disk up to 31 days later,** with their month. Who has to have a value gone at once removes it (RFC 25 rule 36). S-049 has to say this, so that nobody promises a customer more.
- **Both settings take 30 to 3,650 days,** and `keepValues` is never more than `keepHistory`. Anything else is `settings.invalid_value`, and the app does not start.
- **At most one month of each table goes in a night.** So a slip in a setting does not take a year away at once: what is hidden is seen on the same day, and is back when the setting is. If more than one month waits, the log says each night which ones.
- **An entry is there once for each version** because the record is locked while it is saved. The key no longer proves that alone, since it has the time in it. A test does.
- **`sys_record` keeps one row for each record,** so that an ID is never used twice. It gets `ended_at`, the time of the last entry of a record that is deleted. The row goes only when the month of that time is empty, and all before it, and the trash has nothing of the record any more. If a night is cut short, rows stay too long and never too short. Otherwise somebody could use the ID again and read the history of the old record.

What stays in one piece: the trash, given IDs and repeat keys. They end after days, their rows are few, and small steps are enough.

**The trash empties itself each night,** and so do the rows that remember who made a record with an ID of their own: 30 days and one hour after the time in them (RFC 25 rule 44). If that fails for 3 days, the log says `database.old_trash_kept` once a day.

**Old repeat keys go each night.** The app deletes the rows of `sys_request_key` that are older than 25 hours by the clock of the database, at most 1,000 in one transaction, until none is left. With them go the saved answers, which can hold personal data. A key counts for 24 hours (RFC 23 rule 35). The hour more is for a repeat that waits, and for a server whose clock is behind: otherwise the action could run a second time. It leaves the keys of jobs that are still kept: those whose key is the ID of a row in `sys_job`, alone or before a colon (RFC 43 rule 41).

## 2. Events

- **What code emits stands in the history:** `sys_commit` gets a column `events`. `sys_outbox` goes. BEH-02 still holds: whatever has to happen next is saved with the change, as a job or in `sys_feed_open`. So each change writes one row less, and an event is kept as long as the change that it belongs to.
- **`on` needs no table for events.** The jobs that follow are saved with the change.
- **Webhooks need an ordered list.** Their design brings it, in this shape. Live updates do without it: they look at the history ([RFC 68](./0068-live-updates.md)).

| Table           | Holds                                                                                                         | Rows go                                |
| --------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `sys_feed_open` | Changes that have no position yet. Written with the change, only if the app has something that reads the feed | At once, when they get their position  |
| `sys_feed`      | Company, position, change, time. Split by month                                                               | After 30 days, like a month of history |
| `sys_feed_head` | One row for each company: its last position, and when                                                         | Never                                  |

A company has positions of its own. One count for all would be a row for which all wait, and would tie all companies to one database. A server asks once a second "which companies have moved?" and reads only those to which somebody listens. That is one question for each server, however many companies there are.

## 3. The servers

- **`sys_process` gets** `release`, `form`, `role`, `name`, `connections` and `started_at`. Each process writes its row at the start and every 15 seconds, and asks each time whether its release still fits the database. After 60 seconds without a sign it counts as gone. It stands in the database of the records, where the journal of migrations is, also in an app with many companies.
- **Silent does not mean gone.** After an outage of the database, every row is old and every server lives. So `contract` only trusts what it has watched: if a row is there and silent, it waits for 60 seconds and looks again. A server that stops takes its row away, so this costs time only after a crash. A server that could not write its sign for 60 seconds asks whether its release still fits before it does anything else. With one company it also looks whether that is still in the list ([RFC 35](./0035-workspaces.md) rule 9).
- **The sign has a connection of its own,** the one that asks whether the database lives. Otherwise a server whose connections are all busy would look gone, just when it is needed. `connections` counts it too: 11 with the setting 10.
- **It is used for** `frame servers`, for `contract`, which waits until no old release runs, for a warning when all processes together may open more connections than the database allows, and for each one's share of a limit.
- **What the database allows** is the smallest limit that holds for the account of the app: that of the server without the connections that are reserved for others, that of the database, and that of the account. A limit that the account may not read is left out. The warning names both numbers. It comes once, and again when it has become worse.
- **Nobody is elected.** What has to happen once is a job, and a job has a token. Everything else may happen in each process. So each one that runs jobs looks for those that are due, as today (RFC 43 rules 29 and 30), and none is late because another process died.
- **Tokens may have several keys.** `sys_token_key` gets an ID, `made_at` and `ends_at` for each. A new key seals from 60 seconds after it was made, when every server has read it. The very first one, which `migrate expand` makes, seals at once, also if a second one is made within its first minute. No server can know an older one, because none starts without having read it. A key that has ended stays in the table, so no later one counts as the first. The old one ends 373 days later: a token lives for 365 days at most, a secret that was replaced for 7 more, and one day is to spare. So no customer has to replace a token. `--old-ends now` ends the old ones at once, and says before how many tokens stop. For the next 60 seconds nobody can make a new token, and the command says from when on. A key that leaked opens nothing: with it, a wrong token gets as far as the database, where its hash is missing. Only the account for migrations writes keys, and the app reads them.
- **Each server reads the keys with every sign of life.** So `--old-ends now` holds on every server within 15 seconds. On one whose sign of life fails, it holds after 60 at the latest: from then on, it reads the keys before it does anything else, like its release above. The command says both. If the last reading is 60 seconds old or older, there may be a key that this server does not know. Then a seal that fits no key gives `system.busy` and not `auth.required`, because a program could throw away a good token.
- **No token is made with a key that has ended.** Whoever makes a token reads the keys in the same transaction, on every server and each time. The keys stand beside the list of companies. With one company that is the database of the app. With many it is the control database ([RFC 35](./0035-workspaces.md) rule 42), so there they are read right before the transaction that saves the token. If `--old-ends now` comes between the two, this one token does not count, and whoever got it makes another one. `key new tokens` then writes to the control database, and counts the tokens in two steps: it reads the times of the keys, and asks the shared database with them. If no key seals at that moment, as in the minute after `--old-ends now`, the answer is `system.busy`, and no secret is shown.
- **The cookie of a sign-in has a seal with the same keys** ([RFC 64](./0064-fair-turns.md)). It is read with each key that counts. If its seal fits none, the secret in front of it still counts and nobody is signed out: they only wait among those whom the server does not know. **Signing in always works,** also in that minute: a new cookie gets the seal of the key that seals, and if there is none, that of the newest key. Its seal only decides about the place in the line.
- **The app key is not part of this.** How it is replaced, and when the old one ends, is for the design of S-078.

## 4. Switches

`sys_switch` has one row for each: what (a job, an action, a company that is slowed down), a name or a pattern such as `invoice.*`, what happens to it, until when, why, who and since when. Each server reads the open ones every 5 seconds. If the database cannot be asked, the last ones count.

| Switch              | What happens                                                                  |
| ------------------- | ----------------------------------------------------------------------------- |
| Pause a job         | It is parked when its turn comes, and goes on when the switch ends. See below |
| Refuse an action    | 503 with `system.switched_off` and `Retry-After`, before any code of it runs  |
| Slow a company down | It gets fewer turns. This comes with the design for fair turns                |

**No job is lost by a switch.** A job that is paused, or that calls an action which is refused, is `parked` with the ID of the switch. This is no try, and the time of `tryFor` stands still until the switch ends. Rule 38 of RFC 43 takes back only those whose switch has ended, and rule 39 does not count this time. What the job had done before stays done, as with every other try, and its steps are not repeated (RFC 43 rule 17).

**Who may set one:** somebody at the command line, with the account for migrations. The account of the app may read `sys_switch` and nothing more, as `sys_migration`. So no code in the app can set or end a switch. A row that ended stays for 400 days. After that, the next command that sets a switch takes it away.

**What the caller hears:** the code and when to ask again. `why` and `who` are for the operator. They stand in the list of the command and in the log, never in an answer.

**Suspending a company is no switch.** S-040 promises that nothing is changed any more once the operator has the answer, and that a stranger cannot tell the company from one that does not exist. A switch that each server reads every 5 seconds can do neither. The place for it is there already: the state in `sys_workspace`, which each change reads as its first statement ([RFC 35](./0035-workspaces.md) rule 16). The design of S-040 uses that.

## 5. The time of a change

**All servers use the clock of the database,** without asking for each change. With every sign of life, a process reads the time of the database and notes how far its own counter is from it. The counter is the one that runs on evenly, also when somebody sets the clock of the server. So the servers differ by some milliseconds and no longer by what their clocks do. If counter and clock drift apart by more than a second, as after a pause of the machine, it asks again before anybody uses the time. The two are compared at each use, which costs nothing. An answer that took more than half a second does not count, because nobody knows when the time was read. Then the last one goes on.

**At the start and after such a jump, there is no last one that is right.** So the process asks up to three times, one after the other. The first answer within half a second counts at once. If none was that quick, the quickest of the three counts, and the log gets a warning.

**Until then, whoever needs the time waits,** and hears `system.busy` after 2 seconds: a change, a question, a signed message, and code that gets `now`. Not only changes: a rule can let somebody read until 12:00. A server that was paused from 11:50 to 12:50 would think that it is 11:50, and would still show everything.

**This clock holds for all that an app decides or saves by a time:** the times of a change and of a record, `now` in its code, `now()`, `today()` and `startOf` in rules and filters, the 24 hours of a repeat key, the 5 minutes of a signed message, and the time in each new ID (UUID version 7). Lists are sorted by the ID if nobody says otherwise. With an ID of its own clock, a server that is an hour behind would put new records behind older ones.

Commands that write records, such as `member add` and a migration that fills a field, ask the database once and take that time for their IDs too.

**The clock of the server stays** where nothing of this depends on it: for the entries of its log, which one compares with other logs of this machine, for whatever only measures how long something takes, for the hour of the work at night, and for the mark of a known device ([RFC 45](./0045-signing-in-with-a-password.md)). An app without a database has no other clock.

Two changes of one record can still have times in the other order, if the first waited longer to be saved. The version has always said which was first.

## 6. Where a company is

`sys_directory` gets a column `placement`, the name of an entry in the settings. An empty one means `main`. An entry names a server and the database for shared companies on it:

```json
{ "core": { "placements": { "eu-2": { "host": "db2.example.com", "database": "app" } } } }
```

`isolated` stays: a database of its own, in that placement. Until several servers are built, any entry besides `main` is refused. Only the column comes now. A company is refused another placement when it is created, and that is built together with creating one ([RFC 35](./0035-workspaces.md) rule 18). **A row that names a placement is never opened in `main`:** this release cannot reach that company. Otherwise it would find no records there, and save new ones in the wrong place. This is decided where the list of companies is read, so it holds for everybody who asks it:

- **Requests** get `workspace.unavailable`, as for a database that cannot be reached (RFC 35 rule 27), and the report has the reason. Not `workspace.not_found`: the operator would look for a mistake in the name.
- **Jobs and the work of the night** leave the company out. Its jobs stay as they are.
- **A command for this company,** such as `member add`, ends with the same code and writes nothing.
- **A command for all of them,** such as `migrate expand` and `migrate contract`, does the others, and names those that it left out.
- **`database reset`** does nothing at all while there is such a row. Without the list, the records in the other place would belong to nobody.

The accounts, the list of companies, the servers, the keys and the switches stay in `main`.

## What each choice costs

| Choice                    | Costs                                                                                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Months                    | Reading the history of one record takes 6 to 7 ms and no longer 1 to 2, see below. Saving takes the same time on PostgreSQL, and up to 3 ms more on MariaDB                  |
| 90 and 400 days           | What is hidden stays on the disk for up to 31 days more                                                                                                                      |
| Two procedures            | On MariaDB, the account for migrations needs the right to make them (`CREATE ROUTINE`), and the guide has to say so. A long text that changes each month stands once in each |
| No outbox                 | An event that code emits is kept as long as the history, and no shorter                                                                                                      |
| A sign of life            | One small write every 15 seconds for each process: 13 a second with 200                                                                                                      |
| Several keys              | A token is compared with 2 or 3 seals. That takes some microseconds                                                                                                          |
| Switches                  | One small question every 5 seconds for each process, and up to 5 seconds until one works everywhere                                                                          |
| The clock of the database | Nothing for each change. A wrong clock there is wrong for all, but the same for all                                                                                          |
| `placement`               | One column. The work comes with the second server                                                                                                                            |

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
- **The rights hold.** On PostgreSQL 16 and MariaDB 11.8, the account of the app made months and emptied one through the procedures. Rows that stood in the part for later moved into their month. It was refused a young month, `NULL` and a text, and could neither empty, change nor remove a table, nor change a procedure. In small tables, each call took up to 17 ms on PostgreSQL.

**Not tried:** a year of 500 million changes, and a long transaction that is open while a month goes. Slice 2 does both before it is done, with the same two marks.

## What we did not choose

- **Removing old rows in small steps.** RFC 24 tried it with 3 million, and it missed its marks. With 500 million a year, that is 1.4 million rows each night in each of three tables.
- **The right to empty or remove tables, for the app.** It is the shorter way. On MariaDB, an error in the app could then remove the table, and the app cannot make it again.
- **Months for years ahead, from `migrate expand` alone.** An app that nobody updates would come to the end of them. Then the rows of all later months stand in one part that is never emptied.
- **Weeks in place of months.** What is hidden would leave the disk after 7 days and not 31. But 400 days are 58 parts in place of 14, and the history of one record looks into each.
- **Months from the ID of the change,** which has the time in it. Then a wrong clock of one server decides in which month a row goes. The column costs 8 bytes.
- **Keeping one company's history longer than that of others.** A month goes for all. A company that needs ten years gets a database of its own.
- **A table of open events for each change, now.** It would be written and emptied for nobody. It is a new table, so it can come at any time. Only `events` in the history cannot come later.
- **The time in the statement that opens the transaction.** The code of an action knows the time before the transaction begins, and each new try has to have the same.

## What this changes

RFC 24 (keys, `events`, the outbox, "not split by month", rule 50), RFC 25 rules 29, 34, 44 and 45, RFC 19 rules 37, 52 and 53, RFC 20 (settings), RFC 35 (`placement`, and rule 40 for the keys), RFC 39 rule 2, RFC 43 rules 5, 33, 37, 38 and 39. Each follows with the slice that builds it. S-049 and the pages on history and on privacy get the sentence about the 31 days before slice 2.

## Order of building

|     | Slice                                                                                                            | Needs            |
| --- | ---------------------------------------------------------------------------------------------------------------- | ---------------- |
| 1   | Keys with `at`, `events` in `sys_commit`, no outbox, months on both databases, and the procedure that makes them |                  |
| 2   | Emptying a month, the procedure, what is hidden, and the rows of `sys_record`                                    | 1, the worker    |
| 3   | `sys_process`, the clock, also for IDs, the warning about connections                                            | The sign of life |
| 4   | Several keys                                                                                                     | 3                |
| 5   | `sys_switch`, and the commands                                                                                   | 3                |
| 6   | `placement` in the list of companies                                                                             |                  |

Slices 1, 3, 4 and 6 come before the first release, because they change tables that will hold data. The table of slice 5 is a new one.

## Changes

- 2026-12-25, the servers: what counts as a connection, and what the database allows. The time of a change: the first answer, and what else goes by this clock.
- 2026-12-25, the keys: how often they are read, what a server says that does not know the newest, and the cookies. A company in another placement is not opened.
- 2026-12-25, the keys: the first one seals at once, also beside a second one. Otherwise no key could seal if somebody made another one in the first minute of an app. And where they are read for a company with a database of its own.
- 2026-12-25, the keys in an app with many companies: they stand in the control database, not only for a company with a database of its own. `sys_process` stands with the records.
- 2026-12-26, section 1: the trash is emptied by the same work of the night.
- 2026-12-26, by RFC 68, section 2: the ordered list is for webhooks alone.
